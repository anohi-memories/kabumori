#!/bin/sh
# Run at repository root on the isolated Mac with the pinned local caches.
set -eu
umask 077
r="$HOME/Developer/postona-pg17-runs/$1"
test -n "$1"
case "$1" in .|..|*[!A-Za-z0-9_-]*) exit 2;; esac
test ! -e "$r"
test ! -L "$r"
mkdir "$r"
export DENO_DIR="$HOME/Developer/postona-deno-cache"
export DENO_NO_UPDATE_CHECK=1 DENO_NO_PROMPT=1
sh=docs/postona/m9/manual-quota/offline.sh
python3 -B -I - "$r" "$sh" <<'PY'
import json,sys,subprocess,concurrent.futures,pathlib,re,os,hashlib
r=pathlib.Path(sys.argv[1])/'server02'
r.mkdir()
runner=pathlib.Path(sys.argv[2]).resolve()
jobs=[[167,"_shared/ai_gateway _shared/ai_provider"],[229,"_shared/postona_autopilot"],[605,"_shared/social _shared/postona_reservations _shared/postona_autopilot_api _shared/postona_threads_connect account-delete social-mobile-account-delete"],[9,"supabase/tests/common_account_phase7_notices_test.ts"]]
allowed=('HOME','PATH','TMPDIR','DENO_DIR','DENO_NO_UPDATE_CHECK','LANG','LC_ALL','TZ','USER')
env={k:os.environ[k] for k in allowed if k in os.environ}
def run(job):
 n,args=job
 path=pathlib.Path.cwd() if n==9 else pathlib.Path.cwd()/'supabase/functions'
 cmd=['/opt/homebrew/bin/deno','test','--cached-only','--no-lock','--no-config','--no-check','--node-modules-dir=none','--allow-read','--allow-env','--allow-run']+(['-A'] if n==9 else [])+args.split()
 if n==9:cmd=[a for a in cmd if not a.startswith('--allow-')]
 with (r/(str(n)+'.log')).open('xb') as dest:
  p=subprocess.run([runner,*cmd],cwd=path,env=env,stdout=dest,stderr=subprocess.STDOUT,stdin=subprocess.DEVNULL)
 data=(r/(str(n)+'.log')).read_bytes()
 counts=re.findall(r'(\d+) passed \| (\d+) failed',re.sub(r'\x1b\[[0-9;]*m','',data.decode(errors='replace')))
 return dict(expected=n,code=p.returncode,counts=list(map(int,counts[-1])) if counts else None,log_sha256=hashlib.sha256(data).hexdigest(),paths=args)
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
 rows=list(pool.map(run,jobs))
passed=all(row['code']==0 and row['counts']==[row['expected'],0] for row in rows)
with (r/'RESULT.json').open('x') as out:json.dump(dict(status='PASS' if passed else 'FAIL',suites=rows),out,indent=2)
for row in rows:print(row['expected'],row['code'],row['counts'])
sys.exit(not passed)
PY
"$sh" python3 -IB - "$r" "$DENO_DIR" <<'PY'
from pathlib import Path
import sys,subprocess,os,re,json,hashlib
out=Path(sys.argv[1])/'ui01'
out.mkdir()
api,wire,enrol=[Path(v).resolve() for v in ["supabase/functions/_shared/postona_autopilot_api/api_test.ts","apps/social-mobile/src/features/autopilot/wire.ts","apps/social-mobile/src/domain/service-enrollment.ts"]]
assert api.is_file() and wire.is_file() and enrol.is_file()
offline='/opt/homebrew/bin/deno'
text=api.read_text(encoding='utf-8').split("Deno.test(",1)[0]
for suffix in re.findall(r'from "([.][^"]+)"',text):
    text=text.replace('"'+suffix+'"','"'+(api.parent/suffix).resolve().as_uri()+'"')
text+=f"""
import {{knownRefusals,reasons}} from '{wire.as_uri()}';
import {{parseServiceAnswer}} from '{enrol.as_uri()}';
Deno.test("H1 first release maps responses through real API and UI decoders",async()=>{{
  const code='SERVICE_NOT_ACTIVE';
  for (const op of [ownerRequests[2],ownerRequests[3],ownerRequests[6]]) {{
    const h=harness({{raw:{{code}},gates:{{viewStop:true,start:true}}}});
    assert.deepEqual(await h.send(op),{{status:403,body:{{ok:false,code}}}});
  }}
  assert.equal(knownRefusals.has(code),true);
  assert.ok(reasons.get(code));
  assert.deepEqual(parseServiceAnswer('x_autopost',{{status:'blocked',reason:'SERVICE_NOT_READY'}}),{{kind:'blocked',reason:'SERVICE_NOT_READY'}});
}});
"""
f=out/'integration_test.ts'
f.write_text(text)
env={k:os.environ[k] for k in ['PATH','HOME','DENO_DIR','DENO_NO_UPDATE_CHECK','TMPDIR'] if k in os.environ}
p=subprocess.run([offline,'test','--cached-only','--no-config','--no-lock','--no-check','--node-modules-dir=none','--allow-read','--deny-net','--no-prompt',str(f)],env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
raw=re.sub(r'\x1b\[[0-9;]*m','',p.stdout.decode(errors='replace'))
(out/'check.log').write_text(raw)
print(raw[-110:])
result='PASS' if not p.returncode and '1 passed | 0 failed' in raw else 'FAIL'
(out/'RESULT.json').write_text(json.dumps(dict(status=result,wire='API + mobile',suites=1)))
sys.exit(result!='PASS')
PY
"$sh" python3 -BI - "$r" <<'PY'
import io,hashlib,base64,json,pathlib,sys,tarfile,subprocess,os
p=pathlib.Path(sys.argv[1])/'order01';p.mkdir()
ix=pathlib.Path('apps/social-mobile/package-lock.json')
ts=json.loads(ix.read_bytes())['packages']['node_modules/typescript']
h=base64.b64decode(ts['integrity'].split('-')[1]).hex()
path=pathlib.Path.home()/'.npm/_cacache/content-v2/sha512'/h[:2]/h[2:4]/h[4:]
assert path.is_file() and hashlib.sha512(path.read_bytes()).hexdigest()==h
with tarfile.open(fileobj=io.BytesIO(path.read_bytes()),mode='r:gz') as archive:
 lib=archive.extractfile('package/lib/typescript.js').read()
(p/'typescript.cjs').write_bytes(lib)
data={}
for tool in ['docs/postona/m7/check-rollout-order.cjs','docs/postona/m10/check-release-switches.cjs']:
 f=pathlib.Path(tool)
 s=f.read_text(encoding='utf-8')
 match="require(path.resolve('apps/social-mobile/node_modules/typescript'))"
 assert s.count(match)==1
 cmd=s.replace(match,'require('+json.dumps(str(p/'typescript.cjs'))+')')
 output=subprocess.run(['node','-'],input=cmd.encode(),stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env={k:os.environ[k] for k in ['PATH','HOME']})
 (p/(f.stem+'.log')).write_bytes(output.stdout)
 data[f.stem]=dict(result=output.returncode,sha=hashlib.sha256(f.read_bytes()).hexdigest(),tail=output.stdout.decode().splitlines()[-3:] if output.returncode==0 else [])
 print(f.stem,output.returncode,str(data[f.stem]['tail'])[:160])
ok=all(t['result']==0 for t in data.values())
(p/'RESULT.json').write_text(json.dumps(dict(status='PASS' if ok else 'FAIL',checks=data,typescript=ts['version'],integrity=ts['integrity'],offline=True),indent=2))
sys.exit(not ok)
PY
