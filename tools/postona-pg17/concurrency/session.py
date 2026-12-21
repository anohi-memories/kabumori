"""Deterministic psql sessions for the dedicated disposable Unix socket."""
from pathlib import Path
import queue
import subprocess
import threading
import time
import uuid

PG = '/opt/homebrew/opt/postgresql@17/bin/psql'


class Session:
    def __init__(self, socket, port, role, log):
        socket = Path(socket).resolve(strict=True)
        if socket.parent != Path('/tmp').resolve() or not socket.name.startswith('pgh-'):
            raise ValueError('expected harness-owned isolated socket')
        self.log = open(log, 'w', encoding='utf-8')
        self.stderr = open(str(log)+'.stderr', 'w', encoding='utf-8')
        self.lines = queue.Queue()
        self.pending = None
        self.process = subprocess.Popen([PG, '-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1',
                                         '-h', str(socket), '-p', str(port), '-U', role, '-d', 'postgres'],
                                        env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'PGCONNECT_TIMEOUT': '5'},
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.stderr,
                                        text=True, bufsize=1)
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()
        try:
            self.pid = int(self.query('SELECT pg_backend_pid();'))
            self.query("SET statement_timeout='15s'; SET lock_timeout='12s';")
        except BaseException:
            self.close()
            raise

    def _read(self):
        for line in self.process.stdout:
            self.log.write(line)
            self.log.flush()
            self.lines.put(line.rstrip('\n'))
        self.lines.put(None)

    def send(self, sql):
        if self.pending is not None:
            raise RuntimeError('previous command is pending')
        self.pending = 'POSTONA_' + uuid.uuid4().hex
        self.process.stdin.write(sql.rstrip()+'\n\\echo '+self.pending+'\n')
        self.process.stdin.flush()

    def receive(self, timeout=20, discard=False):
        if self.pending is None:
            raise RuntimeError('no pending command')
        end = time.monotonic()+timeout
        result = []
        while True:
            try:
                line = self.lines.get(timeout=max(0.01, end-time.monotonic()))
            except queue.Empty as exc:
                raise TimeoutError('psql response timeout') from exc
            if line is None:
                raise RuntimeError('psql terminated; see session log')
            if line == self.pending:
                self.pending = None
                return None if discard else '\n'.join(result)
            if not discard:
                result.append(line)

    def query(self, sql):
        self.send(sql)
        return self.receive()

    def commit_without_response(self):
        # Model application-layer loss of the command response. Drain transport
        # framing to avoid a pipe deadlock, expose no COMMIT result to caller.
        self.send('COMMIT;')
        self.receive(discard=True)

    def close(self):
        if self.process.poll() is None:
            self.process.stdin.close()
            try:
                self.process.wait(timeout=16)
            except subprocess.TimeoutExpired:
                self.process.terminate()
                self.process.wait(timeout=5)
        self.reader.join(timeout=2)
        self.log.close()
        self.stderr.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()


def wait_for_lock(observer, waiter, blocker, timeout=8):
    end = time.monotonic()+timeout
    while time.monotonic() < end:
        result = observer.query(f"SELECT EXISTS (SELECT 1 FROM pg_stat_activity a WHERE a.pid={waiter.pid} AND a.wait_event_type='Lock' AND {blocker.pid}=ANY(pg_blocking_pids(a.pid))); ")
        if result == 't':
            return
        time.sleep(.05)
    raise TimeoutError('expected blocking relationship not observed')
