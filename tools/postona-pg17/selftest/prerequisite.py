#!/usr/bin/env python3
"""Verify alternate bootstrap, non-superuser prerequisites and mutation isolation."""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
HARNESS = HERE.parent


def run(args, expected):
    process = subprocess.run([str(HARNESS/'run.sh'), *map(str,args)], capture_output=True, text=True, timeout=300)
    print(process.stdout, end='', flush=True)
    print(process.stderr, end='', flush=True)
    path = next(Path(line.removeprefix('RESULT: ')) for line in process.stdout.splitlines() if line.startswith('RESULT: '))
    result = json.loads(path.read_text())
    assert result['state'] == expected, result
    assert all(result['cleanup'].values()), result
    assert not Path(result['data_directory']).exists() and not Path(result['socket']).exists()
    return path, result


def main():
    with tempfile.TemporaryDirectory(prefix='pgh-prereq-test-') as tmp:
        root = Path(tmp)
        prereq = root/'prereq'
        prereq.mkdir()
        (prereq/'001.sql').write_text("""
DO $$ BEGIN
  IF current_user <> 'm2_prereq_owner' OR
     (SELECT rolsuper FROM pg_roles WHERE rolname=current_user)
  THEN RAISE EXCEPTION 'wrong prerequisite identity'; END IF;
END $$;
CREATE SCHEMA auth;
CREATE SCHEMA vault;
CREATE TABLE auth.synthetic_fixture(id integer PRIMARY KEY);
""")
        original = HERE/'up'/'001.sql'
        before = original.read_bytes()
        spec = root/'mutation.json'
        spec.write_text(json.dumps({'file':original.name,
            'before': 'REVOKE ALL ON FUNCTION m3.read_value() FROM PUBLIC;',
            'after': 'GRANT EXECUTE ON FUNCTION m3.read_value() TO PUBLIC;'}))
        audit = root/'audit.py'
        audit.write_text("""
import json, subprocess, sys
s,p,l,e = sys.argv[1:]
r = subprocess.run(['/opt/homebrew/opt/postgresql@17/bin/psql','-X','-w','-qAt','-h',s,'-p',p,'-U','postgres','-d','postgres','-c', "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='auth' AND c.relname='synthetic_fixture' AND pg_get_userbyid(c.relowner)='m2_prereq_owner'"],capture_output=True,text=True,check=True,env={'PATH':'/usr/bin:/bin','LC_ALL':'C'})
print(json.dumps({'ok': r.stdout.strip()=='1'}))
""")
        common = [HERE/'up','--down',HERE/'down','--tests',HERE/'tests',
                  '--bootstrap-sql',HARNESS/'roles-only-bootstrap.sql',
                  '--prereq-dir',prereq,'--prereq-role','m2_prereq_owner','--cleanup']
        path, result = run(common+['--catalog-audit',audit], 'PASS')
        assert (path.parent/'baseline.diff').read_bytes() == b''
        assert 'synthetic_fixture' in (path.parent/'baseline-schema.sql').read_text()
        assert result['inputs']['prereq_role']=='m2_prereq_owner'
        print(f'PREREQ SELFTEST PASS {path}')
        # Test the mutation staging path using the original M3 full audit.
        path, result = run(common+['--mutation-spec',spec], 'FAIL')
        assert [s['name'] for s in result['stages'] if s['status']=='FAIL'] == ['audit']
        assert not json.loads((path.parent/'audit.json').read_text())['ok']
        assert original.read_bytes()==before
        assert result['mutation']['original_sha256']==hashlib.sha256(before).hexdigest()
        assert result['mutation']['mutated_sha256']!=result['mutation']['original_sha256']
        print(f'MUTATION SELFTEST EXPECTED FAIL {path}')


if __name__=='__main__':
    main()
