import json, sys, subprocess, hashlib
from pathlib import Path
from types import SimpleNamespace
root=Path('/private/tmp/h4-m2g-real')
repo=Path('/Users/yuya/Developer/postona-m2g-impl')
h3=Path('/Users/yuya/Developer/postona-m2-tests')
mode=sys.argv[1]
sys.path.insert(0,'/private/tmp/h4-m2g-impl-probe/harness/tools/postona-pg17')
import run as harness
from run import Run
harness.RUNS=root/'runs'
candidate=repo/'supabase/candidates/postona_ai_v2'
manifest=h3/'supabase/candidates/postona_ai_v2/world/W-IR12.tsv'
# Compare manifest to Git object before reading this pre-existing test checkout.
assert subprocess.check_output(['git','-C',str(h3),'show','HEAD:supabase/candidates/postona_ai_v2/world/W-IR12.tsv'])==manifest.read_bytes()
expected=json.loads((repo/'docs/postona/m2f/expected-acl-ir12.json').read_text())
expected['functions']['x_access_gate_v2']={'args':'text','owner':'kb_postona_rb41_owner','execute':['postona_ai_g3_owner','postona_ai_g5_owner'],'volatility':'v','returns':'text'}
exp=root/'expected-ir12.json'
exp.write_text(json.dumps(expected,indent=2)+'\n')
args=SimpleNamespace(expect=exp,concurrency=None,prereq_files=[],catalog_audit=h3/'supabase/candidates/postona_ai_v2/tests/concurrency/acl.py',bootstrap_sql=None,prereq_role=None,concurrency_arg=[],mutation_spec=None,world_manifest=manifest,world_reference=None,world_only=False,cleanup=True)
up=sorted(candidate.glob('0[1-7]_*.sql'))
down=sorted((candidate/'down').glob('0[1-7]_*.sql'),reverse=True)
if mode=='functional': tests=sorted((candidate/'tests/functional').glob('*.sql'))
else:
    wrappers=root/'regressions'/mode
    wrappers.mkdir(parents=True,exist_ok=True)
    reference=Path('/Users/yuya/Developer/postona-pg17-runs/m2e-regressions-inv5e2ye')/mode
    for p in reference.glob('*.sql'):
        content=p.read_text().replace('/Users/yuya/Developer/postona-m2-core/',str(repo)+'/')
        (wrappers/p.name).write_text(content)
    tests=sorted(wrappers.glob('*.sql'))
assert len(up)==len(down)==7 and tests
r=Run(args,up,down,tests,{})
r.result['suite']='W-IR12:'+mode
r.save()
sys.exit(r.execute())
