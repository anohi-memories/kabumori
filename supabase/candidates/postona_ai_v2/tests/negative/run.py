#!/usr/bin/env python3
"""Execute one exact-context SQL mutant against a passing positive control."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
TESTS = HERE.parent
HARNESS = HERE.parents[4]/'tools/postona-pg17/run.sh'
MANIFEST = json.loads((HERE/'manifest.json').read_text())


def run(command):
    result = subprocess.run(command, capture_output=True, text=True, timeout=2400)
    print(result.stdout, end='', flush=True)
    print(result.stderr, end='', flush=True)
    path = next((Path(line.removeprefix('RESULT: ')) for line in result.stdout.splitlines()
                 if line.startswith('RESULT: ')), None)
    if path is None:
        raise RuntimeError('harness did not create RESULT.json')
    data = json.loads(path.read_text())
    if not all(data['cleanup'].values()):
        raise RuntimeError('disposable cluster not confirmed destroyed')
    return path, data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mutant', choices=[k for k,v in MANIFEST.items() if v['stage']!='client_recovery'])
    parser.add_argument('--up', required=True,type=Path)
    parser.add_argument('--down', required=True,type=Path)
    parser.add_argument('--world-manifest', required=True,type=Path)
    parser.add_argument('--m2e',action='store_true')
    parser.add_argument('--m2f',choices=['ir12','g4'],help='M2f world and ACL contract')
    parser.add_argument('--m2g',choices=['ir12','g4','g4r'],help='M2g world and ACL contract')
    parser.add_argument('--spec',required=True,type=Path,help='Exact file, before, after, and expected_error for this mutant')
    args=parser.parse_args()
    mutant=MANIFEST[args.mutant]
    if mutant['stage']=='retired':
        print(json.dumps({'mutant':'N7','status':'NOT_RUN','reason':'v2.3 removed the L2 proof contract; N10 replaces it. C12 waits for M2e.'}))
        return 0
    if mutant.get('requires_m2g') and args.m2g!='g4r':
        parser.error('M2g mutation requires W-G4R')
    if mutant.get('requires_m2f') and args.m2f!='g4' and args.m2g!='g4':
        print(json.dumps({'mutant':args.mutant,'status':'NOT_RUN','reason':'M2f W-G4 candidate required'}))
        return 0
    if args.m2f=='ir12' or args.m2g=='ir12':
        args.m2e=True
    if mutant.get('requires_m2e') and not args.m2e:
        print(json.dumps({'mutant':args.mutant,'status':'NOT_RUN','reason':'M2e candidate required'}))
        return 0
    spec=json.loads(args.spec.read_text())
    # An explicit witness distinguishes a contract assertion from failure to
    # bootstrap, compile, connect, or configure the fixture.
    if not isinstance(spec.get('expected_error'),str) or not spec['expected_error']:
        parser.error('provide the independent expected assertion witness')
    if args.m2g and args.m2f:
        parser.error('choose one contract version')
    if args.m2g:
        wanted={'ir12':'W-IR12.tsv','g4':'W-G4-M2g.tsv','g4r':'W-G4R.tsv'}[args.m2g]
        if args.world_manifest.name!=wanted:
            parser.error('M2g contract requires matching world manifest')
    if args.m2f:
        wanted='W-G4.tsv' if args.m2f=='g4' else 'W-IR12.tsv'
        if args.world_manifest.name!=wanted:
            parser.error('M2f contract requires matching world manifest')
    if args.m2g=='ir12':
        expectation=TESTS/'expected-acl-m3ac-ir12.json'
    else:
        expectation=TESTS/('expected-acl-m2g-'+args.m2g+'.json' if args.m2g else 'expected-acl-m2f-'+args.m2f+'.json' if args.m2f else 'expected-acl-m2e.json' if args.m2e else 'expected-acl.json')
    command=[str(HARNESS),str(args.up),'--down',str(args.down),'--world-manifest',str(args.world_manifest),
             '--expect',str(expectation),'--catalog-audit',str(TESTS/'concurrency/acl.py'),'--cleanup']
    if mutant['stage']=='concurrency':
        driver={'ir12':'run.py','g4':'m2f_cases.py','g4r':'m2g_cases.py'}[args.m2g] if args.m2g else 'm2f_cases.py' if args.m2f=='g4' else 'run.py'
        command+=['--concurrency',str(TESTS/'concurrency'/driver),
                  '--concurrency-arg=--cases',f'--concurrency-arg={mutant["case"]}']
        if args.m2g:
            command+=['--concurrency-arg=--expect-contract',f'--concurrency-arg={expectation}']
        if args.m2f=='ir12' or args.m2g=='ir12':
            command+=['--concurrency-arg=--m2f']
        elif args.m2e and not args.m2f:
            command+=['--concurrency-arg=--m2e']
    positive_path,positive=run(command)
    if positive['state']!='PASS':
        raise RuntimeError(f'positive control failed: {positive_path}')
    if mutant['stage']=='concurrency':
        entries=json.loads((positive_path.parent/'logs/M2-CONCURRENCY.json').read_text())
        if not any(e['case']==mutant['case'] and e['status']=='PASS' for e in entries):
            raise RuntimeError(f'positive control lacks full case PASS: {positive_path}')
    path,result=run(command+['--mutation-spec',str(args.spec.resolve())])
    failed=[s['name'] for s in result['stages'] if s['status']=='FAIL']
    evidence=''
    if failed==['audit']:
        evidence=json.dumps(json.loads((path.parent/'audit.json').read_text())['errors'])
    if failed==['concurrency']:
        file=path.parent/'logs/M2-CONCURRENCY.json'
        if file.exists():
            entry=next((x for x in json.loads(file.read_text()) if x['case']==mutant['case'] and x['status']=='FAIL'),{})
            evidence=entry.get('error','') if entry.get('error_type')=='AssertionError' else ''
        # C10 lock-cycle failures have SQLSTATE 40P01 or explicit deadlock evidence.
        if args.mutant=='N19':
            # Direct G5 SELECT may fail before a useful RPC code. Only the
            # exact forbidden table access is a valid negative witness.
            evidence+='\n'+'\n'.join(p.read_text() for p in (path.parent/'logs').glob('m2-*.stderr'))
        if args.mutant=='N2':
            evidence+='\n'+'\n'.join(p.read_text() for p in (path.parent/'logs').glob('m2-*.stderr'))
    detected=result['state']=='FAIL' and failed==[mutant['stage']] and spec['expected_error'] in evidence
    report={'mutant':args.mutant,'change':mutant['change'],'case':mutant['case'],
            'positive':str(positive_path),'result':str(path),'mutation':result.get('mutation'),
            'failed_stages':failed,'detected':detected,'witness':spec['expected_error'] if detected else None}
    (path.parent/'NEGATIVE.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))
    return 0 if detected else 1


if __name__=='__main__':
    sys.exit(main())
