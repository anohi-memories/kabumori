#!/usr/bin/env python3
"""Synthetic lock and xid test, using three physical connections."""
import argparse
import json
from pathlib import Path
from session import Session, wait_for_lock


def require(got, expected):
    if got != expected:
        raise AssertionError(f'expected {expected!r}; got {got!r}')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('socket')
    parser.add_argument('port')
    parser.add_argument('logs', type=Path)
    args = parser.parse_args()
    def connection(role, name):
        return Session(args.socket, args.port, role, args.logs/(name+'.log'))
    with connection('postgres', 'observer') as o, connection('m3_worker', 'a') as a, connection('m3_other', 'b') as b:
        require(len({o.pid, a.pid, b.pid}), 3)
        require(a.query('SELECT session_user;'), 'm3_worker')
        require(b.query('SELECT session_user;'), 'm3_other')
        a.query('BEGIN; UPDATE m3.items SET value=1 WHERE id=1;')
        xid = a.query('SELECT pg_current_xact_id();')
        require(xid.isdecimal(), True)
        require(o.query(f"SELECT pg_xact_status('{xid}'::xid8);"), 'in progress')
        require(b.query('SELECT value FROM m3.items WHERE id=1;'), '0')
        b.send('BEGIN; UPDATE m3.items SET value=2 WHERE id=1 RETURNING value;')
        wait_for_lock(o, b, a)
        # Preserve the xid before the simulated loss. Recovery uses another login.
        (args.logs/'recovery.json').write_text(json.dumps({'run_id': 'synthetic-run-1', 'xid': xid})+'\n')
        a.commit_without_response()
        require(b.receive(), '2')
        require(b.query(f"SELECT pg_xact_status('{xid}'::xid8);"), 'committed')
        require(o.query(f"SELECT pg_xact_status('{xid}'::xid8);"), 'committed')
        require(b.query('SELECT value FROM m3.items WHERE id=1;'), '2')
        require(o.query('SELECT value FROM m3.items WHERE id=1;'), '1')
        xid_b = b.query('SELECT pg_current_xact_id();')
        require(xid_b.isdecimal(), True)
        require(o.query(f"SELECT pg_xact_status('{xid_b}'::xid8);"), 'in progress')
        b.query('ROLLBACK;')
        require(o.query(f"SELECT pg_xact_status('{xid_b}'::xid8);"), 'aborted')
        require(o.query('SELECT value FROM m3.items WHERE id=1;'), '1')
    print('PASS: distinct sessions, lock wait/release, visibility, simulated response loss, committed/aborted/in progress')


if __name__ == '__main__':
    main()
