"""Disposable PG17 (Unix socket only, no TCP, synthetic rows) for ai_ledger-retention-start.sql.

usage: python3 -B run.py <new empty run directory outside the repository>
Expected dates were worked out by hand from docs/postona/m9/ai-ledger-retention-design.md.
"""
import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[3]
CHECK = REPO / 'docs/postona/m7/readonly-check'
SQL = CHECK / 'stage2-counts/ai_ledger-retention-start.sql'
LEDGER = REPO / 'supabase/migrations/20261010050613_ai_provider_budget_ledger.sql'
BIN = Path('/opt/homebrew/opt/postgresql@17/bin')
ENV = {'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'HOME': '/nonexistent'}
ZERO = dict(attempts=0, open_attempts=0, requests=0, open_requests=0, first_month=0,
            first_due_final=0, first_due_any=0, purge_ready_by=0, by_month={})

# (request, attempt, month, status, finalized (JST) or None, application)
CASES = {
    'no_rows': ([], ZERO),
    'one_month': ([('k1', 1, '2026-10-01', 'settled', '2026-10-12 09:00', 'kabumori'),
                   ('p1', 1, '2026-10-01', 'released', '2026-10-30 23:59', 'postona')],
                  dict(attempts=2, open_attempts=0, requests=2, open_requests=0, first_month=202610,
                       first_due_final=20271201, first_due_any=20271201, purge_ready_by=20270902,
                       by_month={'202610': 2})),
    # one request with attempts in two months: its last attempt decides
    'across_months': ([('k1', 1, '2026-10-01', 'settled', '2026-10-31 23:50', 'kabumori'),
                       ('k1', 2, '2026-11-01', 'settled', '2026-11-01 00:05', 'kabumori')],
                      dict(attempts=2, open_attempts=0, requests=1, open_requests=0, first_month=202610,
                           first_due_final=20280101, first_due_any=20280101, purge_ready_by=20271003,
                           by_month={'202610': 1, '202611': 1})),
    'late_final': ([('k1', 1, '2026-12-01', 'unknown', '2027-01-05 10:00', 'kabumori')],
                   dict(attempts=1, open_attempts=0, requests=1, open_requests=0, first_month=202612,
                        first_due_final=20280205, first_due_any=20280205, purge_ready_by=20271107,
                        by_month={'202612': 1})),
    'month_end': ([('k1', 1, '2026-12-01', 'settled', '2027-01-31 12:00', 'kabumori')],
                  dict(attempts=1, open_attempts=0, requests=1, open_requests=0, first_month=202612,
                       first_due_final=20280229, first_due_any=20280229, purge_ready_by=20271201,
                       by_month={'202612': 1})),
    # 00:30 JST on 1 February is still January in UTC
    'jst_boundary': ([('k1', 1, '2026-12-01', 'settled', '2027-02-01 00:30', 'kabumori')],
                     dict(attempts=1, open_attempts=0, requests=1, open_requests=0, first_month=202612,
                          first_due_final=20280301, first_due_any=20280301, purge_ready_by=20271202,
                          by_month={'202612': 1})),
    # the same boundary without a usage record: only finalized_at carries it
    'jst_released': ([('p1', 1, '2026-12-01', 'released', '2027-02-01 00:30', 'postona')],
                     dict(attempts=1, open_attempts=0, requests=1, open_requests=0, first_month=202612,
                          first_due_final=20280301, first_due_any=20280301, purge_ready_by=20271202,
                          by_month={'202612': 1})),
    'open_rows': ([('k1', 1, '2026-10-01', 'sent', None, 'kabumori'),
                   ('p1', 1, '2026-11-01', 'settled', '2026-11-20 08:00', 'postona'),
                   ('p2', 1, '2026-10-01', 'settled', '2026-10-20 08:00', 'postona'),
                   ('p2', 2, '2026-11-01', 'reserved', None, 'postona')],
                  dict(attempts=4, open_attempts=2, requests=3, open_requests=2, first_month=202610,
                       first_due_final=20280101, first_due_any=20271201, purge_ready_by=20270902,
                       by_month={'202610': 2, '202611': 2})),
}
MUTANTS = {
    'twelve_months': ("interval '13 months'", "interval '12 months'"),
    'utc_month': ("r.finalized_at AT TIME ZONE 'Asia/Tokyo'", "r.finalized_at AT TIME ZONE 'UTC'"),
    'first_attempt': ("max(starts + interval '13 months')", "min(starts + interval '13 months')"),
    'open_counts_as_final': ('min(due) FILTER (WHERE NOT is_open)', 'min(due)'),
    'ignore_late_final': ("greatest(r.billing_month + interval '1 month',", "coalesce(r.billing_month + interval '1 month',"),
}


def main(root):
    root = Path(root).resolve()
    assert not root.is_relative_to(REPO) and not root.exists()
    now = datetime.datetime.now(ZoneInfo('Asia/Tokyo')).strftime('%H%M')
    assert not ('2350' <= now or now <= '0009'), 'not near midnight JST'
    root.mkdir(mode=0o700)
    data, sock = root / 'data', root / 's'
    sock.mkdir(mode=0o700)
    result = {'state': 'FAIL', 'started_at': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'steps': []}

    def note(name, ok, **extra):
        result['steps'].append({'name': name, 'status': 'PASS' if ok else 'FAIL', **extra})

    def psql(*args, user='owner', db='t', text=None, tz='UTC'):
        return subprocess.run([BIN / 'psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-h', sock, '-U', user, '-d', db, *args],
                              env={**ENV, 'PGTZ': tz}, input=text, capture_output=True, text=True, timeout=60)

    def must(run):
        assert run.returncode == 0, run.stderr[-600:]
        return run.stdout

    def checked(output):
        return subprocess.run([sys.executable, '-I', '-B', CHECK / 'check-output'], input=output, capture_output=True, text=True).returncode

    def read(text, **kw):
        out = must(psql('-f', '-', text=text, **kw))
        assert checked(out) == 0, 'check-output refused the result'
        return json.loads(out)

    started = False
    try:
        subprocess.run([BIN / 'initdb', '-D', data, '-U', 'super', '-A', 'trust', '--no-locale', '-E', 'UTF8'],
                       env=ENV, check=True, capture_output=True, timeout=60)
        subprocess.run([BIN / 'pg_ctl', '-D', data, '-l', root / 'server.log', '-w', '-o',
                        f"-c listen_addresses='' -c unix_socket_directories='{sock}' -c fsync=off", 'start'],
                       env=ENV, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
        started = True
        result['listen_addresses'] = must(psql('-c', 'show listen_addresses', user='super', db='postgres')).strip()
        result['server_version'] = must(psql('-c', 'show server_version', user='super', db='postgres')).strip()
        must(psql('-c', 'create role owner login; create role reader login; create role anon; create role authenticated; '
                        'create role service_role', user='super', db='postgres'))
        must(psql('-c', 'create database t owner owner', user='super', db='postgres'))
        sql = SQL.read_text()
        note('table_absent', read(sql) == {'stage': 'counts', 'relation': 'ai_ledger.retention_start', 'status': 'absent'})
        must(psql('-f', LEDGER))
        for name, (rows, want) in CASES.items():
            must(psql('-c', 'begin; alter table ai_ledger.usage_events disable trigger user; alter table ai_ledger.reservations disable trigger user; '
                            'delete from ai_ledger.usage_events; delete from ai_ledger.reservations; '
                            'alter table ai_ledger.usage_events enable trigger user; alter table ai_ledger.reservations enable trigger user; commit'))
            for request, attempt, month, status, final, app in rows:
                sent = 'null' if status in ('reserved', 'released') else f"timestamptz '{month} 12:00+09'"
                done = f"timestamptz '{final}+09'" if final else 'null'
                must(psql('-c', f"""with r as (insert into ai_ledger.reservations(request_id,attempt,provider,model,application,feature,
                  logical_role,subject_kind,billing_month,usage_day,reserved_usd,bucket_ids,status,created_at,expires_at,sent_at,finalized_at)
                  values ('{request}',{attempt},'openai','synthetic','{app}','f','r','system','{month}','{month}',0.01,'{{}}','{status}',
                  '{month} 12:00+09','{month} 12:15+09',{sent},{done}) returning *)
                  insert into ai_ledger.usage_events(reservation_id,request_id,attempt,attempt_id,provider,model,application,feature,
                  logical_role,subject_kind,billing_month,outcome,cost_basis,estimated_cost_usd,reserved_usd,price_catalog_version,created_at)
                  select id,request_id,attempt,attempt_id,provider,model,application,feature,logical_role,subject_kind,billing_month,
                  'unknown','upper_bound',0.01,0.01,'v1',finalized_at from r where status in ('settled','unknown')"""))
            got = [read(sql, tz=tz) for tz in ('UTC', 'Asia/Tokyo', 'America/New_York')]
            note(name, all(g['status'] == 'present' and g['counts'] == want for g in got), counts=got[0].get('counts'))
            for mutant, (old, new) in MUTANTS.items():
                assert sql.count(old) == 1, mutant
                if read(sql.replace(old, new))['counts'] != want:
                    result.setdefault('mutants', {}).setdefault(mutant, []).append(name)
        note('mutants_found', set(result.get('mutants', {})) == set(MUTANTS))
        before = must(psql('-c', 'select count(*) from ai_ledger.reservations'))
        note('no_schema_right', read(sql, user='reader')['status'] == 'unavailable')
        must(psql('-c', 'grant usage on schema ai_ledger to reader; grant select on ai_ledger.reservations,ai_ledger.usage_events to reader'))
        note('row_rules_hide_rows', read(sql, user='reader')['status'] == 'unavailable')
        must(psql('-c', 'alter table ai_ledger.usage_events rename column created_at to other'))
        note('column_changed', read(sql)['status'] == 'unavailable')
        note('nothing_written', must(psql('-c', 'select count(*) from ai_ledger.reservations')) == before)
        good = {'stage': 'counts', 'relation': 'ai_ledger.retention_start', 'status': 'present', 'counts': CASES['one_month'][1]}
        bad = [{'by_month': {'202613': 1}}, {'by_month': {'202610': 'x'}}, {'by_month': {'name': 1}}, {'by_month': 3},
               {'by_month': {'202610': -1}}, {'attempts': {'202610': 1}}, {'first_month': '202610'}, {'extra': 1}]
        note('checker_refuses', checked(json.dumps(good)) == 0 and
             all(checked(json.dumps({**good, 'counts': {**good['counts'], **b}})) == 1 for b in bad))
        result['state'] = 'PASS' if all(s['status'] == 'PASS' for s in result['steps']) else 'FAIL'
    except Exception as error:  # noqa: BLE001 - the run record must say why it stopped
        result['error'] = f'{type(error).__name__}: {error}'[:900]
    finally:
        if started:
            subprocess.run([BIN / 'pg_ctl', '-D', data, '-w', '-m', 'fast', 'stop'], env=ENV, stdout=subprocess.DEVNULL, timeout=60)
        shutil.rmtree(data, ignore_errors=True)
        shutil.rmtree(sock, ignore_errors=True)
        result['cleanup'] = {'data_removed': not data.exists(), 'socket_removed': not sock.exists()}
        result['finished_at'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        (root / 'RESULT.json').write_text(json.dumps(result, indent=1, ensure_ascii=False) + '\n')
    print(result['state'], result.get('error', ''), [s['name'] for s in result['steps'] if s['status'] == 'FAIL'], result.get('mutants'))
    return result['state'] != 'PASS'


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
