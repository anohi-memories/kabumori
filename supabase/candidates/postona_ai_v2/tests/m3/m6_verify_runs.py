"""Read H3-owned local RESULT/OBSERVATIONS files and verify the original 71 cases."""
import argparse
import json
from pathlib import Path
from m6_threads_contract import CASES, verify

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--observations',type=Path,action='append',default=[])
    p.add_argument('--catalog-result',type=Path,required=True)
    p.add_argument('--x-result',type=Path,required=True)
    p.add_argument('--x-changed-files',type=int,required=True)
    p.add_argument('--output',type=Path,required=True)
    args=p.parse_args()
    actual={}
    errors={}
    # A subsequent isolated rerun of a specific vector can replace only
    # that vector's observations. Original raw run remains in evidence.
    for path in args.observations:
        for name,result in json.loads(path.read_text()).items():
            if 'actual' in result:
                actual[name]=result['actual']
                errors.pop(name,None)
            else:
                actual.pop(name,None)
                errors[name]=result
    db=json.loads(args.catalog_result.read_text())
    actual.update(db['m6_catalog_observations'])
    x=json.loads(args.x_result.read_text())
    actual['x_regression']={'failed':sum(v['state']!='PASS' for v in x.values()),
                            'changed_x_test_files':args.x_changed_files}
    if len(x)!=34:
        errors['x_regression']={'expected_unchanged_cases':34,'observed':len(x)}
    failures=verify(actual)
    report={'state':'PASS' if not (errors or failures) else 'FAIL',
            'case_count':len(CASES),'observed':len(actual),
            'fixture_errors':errors,'differences':failures,'observations':actual}
    args.output.write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps({key:report[key] for key in ('state','case_count','observed','fixture_errors','differences')}))
    return int(report['state']!='PASS')

if __name__=='__main__':
    raise SystemExit(main())
