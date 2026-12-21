#!/usr/bin/env python3
"""Run the normal and four deliberately broken synthetic fixture cases."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
HARNESS = HERE.parent


def run_case(name, up, down, stage=None, reason=None):
    args = [str(HARNESS/'run.sh'), str(up), '--down', str(down), '--tests', str(HERE/'tests'), '--cleanup']
    if name == 'normal':
        args += ['--concurrency', str(HARNESS/'concurrency'/'selftest.py')]
    process = subprocess.run(args, capture_output=True, text=True, timeout=300)
    print(process.stdout, end='', flush=True)
    print(process.stderr, end='', flush=True)
    path = next((line.removeprefix('RESULT: ') for line in process.stdout.splitlines() if line.startswith('RESULT: ')), None)
    if not path:
        raise RuntimeError(f'{name}: missing RESULT.json')
    result = json.loads(Path(path).read_text())
    assert all(result['cleanup'].values()), result['cleanup']
    assert not Path(result['data_directory']).exists()
    assert not Path(result['socket']).exists()
    if stage is None:
        assert process.returncode == 0 and result['state'] == 'PASS', result
        assert (Path(path).parent/'baseline.diff').read_bytes() == b''
    else:
        assert process.returncode == 1 and result['state'] == 'FAIL', result
        failed = [s['name'] for s in result['stages'] if s['status'] == 'FAIL']
        assert failed == [stage], (name, failed)
        if stage == 'audit':
            audit = json.loads((Path(path).parent/'audit.json').read_text())
            assert audit['ok'] is False
            assert reason in json.dumps(audit), audit
        else:
            assert reason in (Path(path).parent/'baseline.diff').read_text()
    print(f'EXPECTED RESULT {name}: {result["state"]}, cleanup confirmed, {path}', flush=True)
    return {'case': name, 'state': result['state'], 'failed_stage': stage, 'result': path}


def main():
    results = [run_case('normal', HERE/'up', HERE/'down')]
    with tempfile.TemporaryDirectory(prefix='m3-selftest-input-') as tmp:
        for name, reason in [('search_path', 'SECURITY DEFINER search_path'),
                             ('owner_membership', 'runtime member of owner'),
                             ('extra_grant', '["m3_other", "function", "m3.read_value()", "EXECUTE"]')]:
            up = Path(tmp)/name
            shutil.copytree(HERE/'up', up)
            shutil.copy2(HERE/'negative'/name/'002.sql', up/'002.sql')
            results.append(run_case(name, up, HERE/'down', 'audit', reason))
    results.append(run_case('down_missing_table', HERE/'up', HERE/'negative'/'down_missing_table', 'diff', 'm3.receipts'))
    print(json.dumps(results, indent=2))
    print('SELFTEST PASS (normal PASS; four expected failures; all clusters destroyed)')


if __name__ == '__main__':
    sys.exit(main())
