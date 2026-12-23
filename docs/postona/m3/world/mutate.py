"""Instantiate exactly one reviewed negative mutation in a private test copy."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil

p=argparse.ArgumentParser()
p.add_argument('source',type=Path)
p.add_argument('target',type=Path)
p.add_argument('mutation')
p.add_argument('--manifest',type=Path,required=True)
a=p.parse_args()
spec=json.loads(a.manifest.read_text())[a.mutation]
if 'before' not in spec:
    raise SystemExit('mutation awaits approved concrete implementation context')
assert not a.target.exists() and a.target.is_relative_to(Path('/tmp')) or not a.target.exists() and a.target.is_relative_to(Path('/private/tmp'))
shutil.copytree(a.source,a.target)
f=a.target/spec['file']
original=f.read_bytes()
before=spec['before'].encode();after=spec['after'].encode()
assert original.count(before)==1 and before!=after,'single exact mutation required'
mutated=original.replace(before,after,1)
f.write_bytes(mutated)
record={'mutation':a.mutation,'file':spec['file'],'original_sha256':hashlib.sha256(original).hexdigest(),'mutated_sha256':hashlib.sha256(mutated).hexdigest(),'case':spec['case'],'expected':spec['expected']}
(a.target/'MUTATION.json').write_text(json.dumps(record,indent=2)+'\n')
print(json.dumps(record))
