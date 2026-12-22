#!/usr/bin/env python3
"""Local, disposable PostgreSQL 17 harness. Only run trusted synthetic SQL."""
import argparse
import datetime
import difflib
import json
import hashlib
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import traceback


HERE = Path(__file__).resolve().parent
# run.sh invokes Python in isolated mode, which excludes the script directory.
# Add only this trusted directory for the adjacent harness module.
sys.path.insert(0,str(HERE))
import world
PG = Path('/opt/homebrew/opt/postgresql@17/bin')
RUNS = Path.home() / 'Developer' / 'postona-pg17-runs'
PORT = '5432'  # Isolated by the unique socket directory; no TCP listener.
FIXTURE = 'SYNTHETIC_SUPABASE_STUBS; NOT_REAL_GOTRUE_OR_VAULT'
ENV = {'PATH': str(PG) + ':/usr/bin:/bin', 'LC_ALL': 'C', 'TZ': 'UTC', 'PGCONNECT_TIMEOUT': '5', 'PYTHONDONTWRITEBYTECODE': '1'}


def utcnow():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def validate_dirs(path):
    directory = Path(path).resolve(strict=True)
    if not directory.is_dir():
        raise ValueError(f'not a directory: {directory}')
    if directory.name == 'migrations' and directory.parent.name == 'supabase':
        raise ValueError('the full supabase/migrations directory is outside this harness scope')
    return directory


def sql_files(directory, reverse=False):
    files = sorted(directory.glob('*.sql'), reverse=reverse)
    if not files:
        raise ValueError(f'no SQL files: {directory}')
    for file in files:
        if not file.is_file() or file.is_symlink():
            raise ValueError(f'expected regular SQL file: {file}')
    return files


def read_expectations(path):
    doc = json.loads(path.read_text())
    if not isinstance(doc, dict) or set(doc) != {'runtime_roles', 'owner_roles', 'grants'}:
        raise ValueError('expectations must contain runtime_roles, owner_roles, grants')
    for key in ('runtime_roles', 'owner_roles'):
        if not isinstance(doc[key], list) or not all(isinstance(v, str) and v for v in doc[key]):
            raise ValueError(f'invalid role list: {key}')
        if len(set(doc[key])) != len(doc[key]) or 'postgres' in doc[key]:
            raise ValueError(f'duplicate role or setup superuser in {key}')
    if not isinstance(doc['grants'], list):
        raise ValueError('grants must be an array')
    seen = set()
    for entry in doc['grants']:
        if not isinstance(entry, list) or len(entry) != 4 or not all(isinstance(x, str) and x for x in entry):
            raise ValueError('grant must be [role, kind, object, privilege]')
        role, kind, _, privilege = entry
        options = {'table': {'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'}, 'function': {'EXECUTE'}}
        if kind not in options or privilege.removesuffix(' WITH GRANT OPTION') not in options[kind] or role == 'postgres':
            raise ValueError(f'invalid grant: {entry}')
        if tuple(entry) in seen:
            raise ValueError(f'duplicate grant: {entry}')
        seen.add(tuple(entry))
    return doc


class Run:
    def __init__(self, args, up, down, tests, expectations):
        RUNS.mkdir(mode=0o700, parents=True, exist_ok=True)
        if RUNS.is_symlink() or RUNS.resolve() != RUNS:
            raise ValueError('runs directory must not be a symlink')
        self.root = Path(tempfile.mkdtemp(prefix='run-', dir=RUNS))
        self.data = self.root / 'data'
        self.socket = Path(tempfile.mkdtemp(prefix='pgh-', dir='/tmp')).resolve()
        self.logs = self.root / 'logs'
        self.logs.mkdir()
        self.args = args
        self.up, self.down, self.tests = up, down, tests
        self.expectations = expectations
        self.pid = None
        self.result = {'run_id': self.root.name, 'state': 'RUNNING', 'started_at': utcnow(),
                       'fixture': FIXTURE, 'data_directory': str(self.data), 'socket': str(self.socket),
                       'tcp_listen_addresses': '', 'port': PORT, 'stages': [],
                       'cleanup': {'stopped': False, 'data_removed': False, 'socket_removed': False},
                       'inputs': {'up': [str(x) for x in up], 'down': [str(x) for x in down],
                                  'tests': [str(x) for x in tests], 'expectations': str(args.expect),
                                  'concurrency': str(args.concurrency) if args.concurrency else None}}
        self.result['inputs']['prereq'] = [str(x) for x in args.prereq_files]
        self.result['inputs']['catalog_audit'] = str(args.catalog_audit) if args.catalog_audit else None
        self.result['inputs']['bootstrap'] = str(args.bootstrap_sql)
        self.result['inputs']['prereq_role'] = args.prereq_role
        self.result['inputs']['concurrency_args'] = args.concurrency_arg
        self.result['inputs']['mutation_spec'] = str(args.mutation_spec) if args.mutation_spec else None
        self.result['inputs']['world_manifest'] = str(args.world_manifest) if args.world_manifest else None
        self.result['inputs']['world_reference'] = str(args.world_reference) if args.world_reference else None
        self.result['inputs']['world_only'] = args.world_only
        self.save()
        print(f'RESULT: {self.root / "RESULT.json"}', flush=True)

    def save(self):
        tmp = self.root / 'RESULT.tmp'
        tmp.write_text(json.dumps(self.result, ensure_ascii=False, indent=2) + '\n')
        tmp.replace(self.root / 'RESULT.json')

    def stage(self, name, action):
        record = {'name': name, 'status': 'RUNNING', 'started_at': utcnow()}
        self.result['stages'].append(record)
        self.save()
        try:
            action()
        except BaseException as exc:
            record.update(status='FAIL', error=str(exc))
            raise
        else:
            record['status'] = 'PASS'
        finally:
            record['finished_at'] = utcnow()
            self.save()
            print(f'{name}: {record["status"]}', flush=True)

    def skip(self, name, reason):
        self.result['stages'].append({'name': name, 'status': 'SKIPPED', 'reason': reason})
        self.save()
        print(f'{name}: SKIPPED ({reason})', flush=True)

    def command(self, name, arguments, stdout=None, timeout=180):
        log = self.logs / (name + '.log')
        with log.open('w') as err:
            if stdout:
                with stdout.open('w') as out:
                    subprocess.run([str(x) for x in arguments], env=ENV, stdin=subprocess.DEVNULL,
                                   stdout=out, stderr=err, check=True, timeout=timeout)
            else:
                subprocess.run([str(x) for x in arguments], env=ENV, stdin=subprocess.DEVNULL,
                               stdout=err, stderr=subprocess.STDOUT, check=True, timeout=timeout)

    def connection(self,role='postgres'):
        return ['-h', str(self.socket), '-p', PORT, '-U', role, '-d', 'postgres']

    def psql(self, name, *args, stdout=None, role='postgres'):
        self.command(name, [PG / 'psql', '-X', '-w', '-v', 'ON_ERROR_STOP=1', *self.connection(role), *args], stdout)

    def init(self):
        self.command('initdb', [PG/'initdb', '-D', self.data, '-U', 'postgres', '-A', 'trust', '--no-locale', '--encoding=UTF8'])
        opts = f"-h '' -k {self.socket} -p {PORT} -c lc_messages=C -c unix_socket_permissions=0700 -c logging_collector=off"
        self.command('start', [PG/'pg_ctl', '-D', self.data, '-l', self.logs/'server.log', '-o', opts, '-w', 'start'])
        self.pid = int((self.data/'postmaster.pid').read_text().splitlines()[0])
        self.result['postmaster_pid'] = self.pid
        self.psql('isolation', '-At', '-c', "SELECT current_setting('server_version_num'), current_setting('listen_addresses'), current_setting('data_directory'), current_setting('unix_socket_directories'), inet_server_addr() IS NULL", stdout=self.logs/'isolation.txt')
        version, listen, data, socket, unix = (self.logs/'isolation.txt').read_text().strip().split('|')
        if not 170000 <= int(version) < 180000 or listen or Path(data).resolve() != self.data.resolve() or Path(socket).resolve() != self.socket or unix != 't':
            raise RuntimeError('cluster isolation or PG17 version check failed')
        self.result['server_version_num'] = int(version)

    def snapshot(self, label):
        # Fixed restrict key is synthetic and used solely for comparable dump text.
        self.command(label+'-schema', [PG/'pg_dump', '-w', *self.connection(), '--schema-only', '--create', '--restrict-key=PostonaM3Dump'], self.root/(label+'-schema.sql'))
        self.command(label+'-roles', [PG/'pg_dumpall', '-w', '-h', str(self.socket), '-p', PORT, '-U', 'postgres', '-l', 'postgres', '--roles-only', '--no-role-passwords', '--restrict-key=PostonaM3Dump'], self.root/(label+'-roles.sql'))
        self.psql(label+'-databases', '-At', '-c', 'SELECT datname FROM pg_database ORDER BY datname', stdout=self.root/(label+'-databases.txt'))

    def apply(self, label, files, role=None, login='postgres'):
        setup = []
        if role:
            self.psql('prereq-role', '-At', '-c',
                      f"SELECT count(*) FROM pg_roles WHERE rolname='{role}' AND NOT rolcanlogin AND NOT rolsuper",
                      stdout=self.logs/'prereq-role.txt')
            if (self.logs/'prereq-role.txt').read_text().strip() != '1':
                raise ValueError('prerequisite role must be NOLOGIN and NOSUPERUSER')
            setup = ['-c', f'SET ROLE "{role}";']
        for n, file in enumerate(files, 1):
            self.psql(f'{label}-{n:03d}', *setup, '-f', str(file),role=login)

    def mutate(self):
        spec = json.loads(self.args.mutation_spec.read_text())
        matching = [p for p in self.up if p.name == spec['file']]
        if len(matching) != 1:
            raise ValueError('mutation must identify exactly one up file')
        path = matching[0]
        original = path.read_bytes()
        before, after = spec['before'].encode(), spec['after'].encode()
        if not before or before == after or original.count(before) != 1:
            raise ValueError('mutation context must occur exactly once and change the input')
        mutated = original.replace(before, after, 1)
        directory = self.root/'mutation'
        directory.mkdir()
        target = directory/path.name
        target.write_bytes(mutated)
        self.up = [target if p == path else p for p in self.up]
        self.result['mutation'] = {'source': str(path), 'mutated': str(target),
                                   'original_sha256': hashlib.sha256(original).hexdigest(),
                                   'mutated_sha256': hashlib.sha256(mutated).hexdigest()}

    def audit(self, label):
        if self.args.catalog_audit:
            self.command(label, [sys.executable, self.args.catalog_audit, self.socket, PORT,
                                 self.logs, self.args.expect], stdout=self.root/(label+'.json'))
            data = json.loads((self.root/(label+'.json')).read_text())
            if data.get('ok') is not True:
                raise RuntimeError(f'catalog audit failed: {label}.json')
            return
        output = self.root/(label+'.json')
        self.psql(label, '-qAt', '-v', 'expectations='+json.dumps(self.expectations), '-f', str(HERE/'audit.sql'), stdout=output)
        data = json.loads(output.read_text())
        if data.get('ok') is not True:
            raise RuntimeError(f'catalog audit failed: {output}')

    def compare(self):
        changes = []
        for suffix in ('schema.sql', 'roles.sql', 'databases.txt'):
            before = self.root/('baseline-'+suffix)
            after = self.root/('after-down-'+suffix)
            changes.extend(difflib.unified_diff(before.read_text().splitlines(True), after.read_text().splitlines(True),
                                                fromfile=before.name, tofile=after.name))
        (self.root/'baseline.diff').write_text(''.join(changes))
        if changes:
            raise RuntimeError('baseline differs; see baseline.diff')

    def stop(self):
        if not self.data.exists():
            self.result['cleanup']['stopped'] = True
            return
        # pg_ctl uses our own freshly created data directory exclusively.
        if (self.data/'postmaster.pid').exists():
            self.command('stop', [PG/'pg_ctl', '-D', self.data, '-m', 'fast', '-w', 'stop'])
        status = subprocess.run([str(PG/'pg_ctl'), '-D', str(self.data), 'status'], env=ENV, capture_output=True, text=True, timeout=15)
        (self.logs/'stopped.log').write_text(status.stdout+status.stderr)
        # initdb itself may fail before a valid PG_VERSION exists. A successful
        # start is always tracked via postmaster.pid and the recorded PID.
        empty_partial_init = self.pid is None and not (self.data/'PG_VERSION').exists()
        if (status.returncode != 3 and not empty_partial_init) or (self.data/'postmaster.pid').exists():
            raise RuntimeError('could not confirm cluster stopped')
        if self.pid is not None:
            try:
                os.kill(self.pid, 0)
            except ProcessLookupError:
                pass
            else:
                raise RuntimeError('original postmaster PID still exists')
        self.result['cleanup']['stopped'] = True

    def destroy(self):
        if not self.result['cleanup']['stopped']:
            raise RuntimeError('refusing cleanup before confirmed stop')
        if self.data.parent != self.root or self.root.parent != RUNS or self.data.is_symlink():
            raise RuntimeError('invalid owned data path')
        if self.data.exists():
            shutil.rmtree(self.data)
        self.result['cleanup']['data_removed'] = not self.data.exists()
        # pg_ctl must remove its own socket and lock file; never unlink a live socket.
        if self.socket.exists():
            self.socket.rmdir()
        self.result['cleanup']['socket_removed'] = not self.socket.exists()

    def execute(self):
        success = False
        try:
            self.stage('init', self.init)
            if self.args.world_reference:
                self.stage('reference',lambda: world.reference(self,self.args.world_reference))
            else:
                self.execute_contract()
            success = True
        except BaseException as exc:
            self.result['error'] = str(exc)
            (self.logs/'failure.log').write_text(traceback.format_exc())
        finally:
            try:
                self.stage('stop', self.stop)
                if self.args.cleanup:
                    self.stage('destroy', self.destroy)
            except BaseException as exc:
                self.result['cleanup_error'] = str(exc)
                success = False
            self.result['state'] = 'PASS' if success else 'FAIL'
            self.result['finished_at'] = utcnow()
            self.save()
            print(f'{self.result["state"]}: {self.root / "RESULT.json"}', flush=True)
        return 0 if success else 1

    def execute_contract(self):
        login = 'postgres'
        if self.args.world_manifest:
            self.stage('world',lambda: world.install(self,self.args.world_manifest))
            login = world.OWNER
        else:
            self.stage('bootstrap', lambda: self.psql('bootstrap', '-f', str(self.args.bootstrap_sql)))
            if self.args.prereq_files:
                self.stage('prereq', lambda: self.apply('prereq', self.args.prereq_files, self.args.prereq_role))
        self.stage('baseline', lambda: self.snapshot('baseline'))
        if self.args.mutation_spec:
            self.stage('mutation', self.mutate)
        self.stage('up', lambda: self.apply('up', self.up,login=login))
        if self.args.world_only:
            self.skip('audit','world-only comparison')
            self.skip('tests','world-only comparison')
            if self.args.concurrency:
                self.stage('world_fixture_test',lambda: self.command('world-fixture-test',
                    [sys.executable,self.args.concurrency,self.socket,PORT,self.logs,*self.args.concurrency_arg],timeout=180))
        else:
            self.stage('audit', lambda: self.audit('audit'))
            if self.tests:
                self.stage('tests', lambda: self.apply('test', self.tests,login=login))
            else:
                self.skip('tests', 'no --tests directory')
            if self.args.concurrency:
                self.stage('concurrency', lambda: self.command('concurrency', [sys.executable, self.args.concurrency, self.socket, PORT, self.logs, *self.args.concurrency_arg], timeout=1800))
            self.stage('audit_after_tests', lambda: self.audit('audit-after-tests'))
            if not self.down:
                raise RuntimeError('down directory missing: full rollback verification requires --down')
        self.stage('down', lambda: self.apply('down', self.down,login=login))
        self.stage('after_down', lambda: self.snapshot('after-down'))
        self.stage('diff', self.compare)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('migrations_dir',nargs='?')
    parser.add_argument('--world-manifest',type=Path)
    parser.add_argument('--world-only',action='store_true')
    parser.add_argument('--world-reference',type=Path,help='run the original IR12 suite in its own empty cluster for catalog comparison')
    parser.add_argument('--down')
    parser.add_argument('--tests')
    parser.add_argument('--expect', type=Path, help='JSON expectation (default tests/expected.json or migrations_dir/expected.json)')
    parser.add_argument('--prereq-dir', help='ordered trusted prerequisite SQL, applied before baseline (not part of down)')
    parser.add_argument('--prereq-file', type=Path, action='append', default=[], help='explicit prerequisite SQL in argument order, repeatable')
    parser.add_argument('--bootstrap-sql', type=Path, default=HERE/'bootstrap.sql', help='trusted synthetic bootstrap alternative')
    parser.add_argument('--prereq-role', help='existing synthetic NOLOGIN NOSUPERUSER role used for all prerequisite files')
    parser.add_argument('--catalog-audit', type=Path, help='trusted scoped audit receiving socket, port, logs, expectations; stdout JSON must have ok=true')
    parser.add_argument('--concurrency', type=Path, help='trusted Python concurrency test accepting socket port logs arguments')
    parser.add_argument('--concurrency-arg', action='append', default=[], help='additional argument for concurrency test (repeatable)')
    parser.add_argument('--mutation-spec', type=Path, help='JSON file with file, before and after; mutate one up file only inside the owned run directory')
    parser.add_argument('--cleanup', action='store_true', help='destroy the owned cluster after confirmed stop (including failures); logs are retained')
    args = parser.parse_args()
    try:
        for binary in ('initdb','pg_ctl','psql','pg_dump','pg_dumpall'):
            if not (PG/binary).is_file():
                raise ValueError(f'installed PG17 required: {PG/binary}')
        if args.world_manifest:
            args.world_manifest = args.world_manifest.resolve(strict=True)
        if args.world_reference:
            args.world_reference = args.world_reference.resolve(strict=True)
            if not str(args.world_reference).endswith('/'+world.SCRIPT):
                raise ValueError('expected original IR12 script')
        if args.world_only or args.world_reference:
            if (args.world_only and not args.world_manifest) or (args.world_reference and (args.world_manifest or args.world_only)):
                raise ValueError('choose world-only manifest or original reference')
            if any((args.migrations_dir,args.down,args.tests,args.expect,args.prereq_dir,args.prereq_file,args.prereq_role,args.catalog_audit,args.mutation_spec)):
                raise ValueError('world-only/reference cannot include v2 SQL or tests')
            if args.world_reference and (args.concurrency or args.concurrency_arg):
                raise ValueError('reference cannot include fixture tests')
            if args.concurrency:
                args.concurrency=args.concurrency.resolve(strict=True)
            if not args.cleanup:
                raise ValueError('world-only/reference requires --cleanup')
            args.prereq_files=[]
            return Run(args,[],[],[],{}).execute()
        if args.world_manifest and (args.prereq_dir or args.prereq_file or args.prereq_role or args.bootstrap_sql != HERE/'bootstrap.sql'):
            raise ValueError('world manifest replaces bootstrap/prereq')
        up = validate_dirs(args.migrations_dir)
        implicit_down = up.parent/'down'
        down = validate_dirs(args.down) if args.down else (validate_dirs(implicit_down) if implicit_down.is_dir() and implicit_down != up else None)
        tests = validate_dirs(args.tests) if args.tests else None
        if args.concurrency:
            args.concurrency = args.concurrency.resolve(strict=True)
            if not args.concurrency.is_file():
                raise ValueError('concurrency script must be a file')
        args.expect = (args.expect or (tests or up)/'expected.json').resolve(strict=True)
        if args.prereq_dir and args.prereq_file:
            raise ValueError('choose a prerequisite directory or explicit ordered files')
        args.prereq_files = sql_files(validate_dirs(args.prereq_dir)) if args.prereq_dir else [
            p.resolve(strict=True) for p in args.prereq_file]
        if any(not p.is_file() or p.suffix != '.sql' for p in args.prereq_files):
            raise ValueError('prerequisite must be a SQL file')
        args.bootstrap_sql = args.bootstrap_sql.resolve(strict=True)
        if not args.bootstrap_sql.is_file():
            raise ValueError('bootstrap must be a file')
        if args.prereq_role and (not args.prereq_files or not re.fullmatch(r'[a-z_][a-z0-9_]{0,62}', args.prereq_role)):
            raise ValueError('prereq role requires prerequisite SQL and a simple role identifier')
        if args.mutation_spec:
            args.mutation_spec = args.mutation_spec.resolve(strict=True)
            if not args.mutation_spec.is_file():
                raise ValueError('mutation spec must be a file')
        if args.catalog_audit:
            args.catalog_audit = args.catalog_audit.resolve(strict=True)
            if not args.catalog_audit.is_file():
                raise ValueError('catalog audit must be a file')
        return Run(args, sql_files(up), sql_files(down, reverse=True) if down else [],
                   sql_files(tests) if tests else [], {} if args.catalog_audit else read_expectations(args.expect)).execute()
    except Exception as exc:
        print(f'ERROR: {exc}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    def interrupted(signum, _frame):
        raise KeyboardInterrupt(f'interrupted by signal {signum}')

    signal.signal(signal.SIGTERM, interrupted)
    sys.exit(main())
