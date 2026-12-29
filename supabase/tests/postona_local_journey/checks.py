"""Stage A. No machine or database start, no source worktree reads outside H4."""
import ast
import hashlib
import json
from pathlib import Path
import materialize, os
import re
import subprocess
import sys
import tempfile
import unittest
import world as w

M = w.ROOT / 'docs/postona/m7'
ROUTE = M / 'rollout-order.md'


# Collect the SQL at the driver boundary, before replacing imports with offline copies.
# The source graph includes type imports and disabled providers. Only two branches
# in the graph have SQL which is intentionally absent from this disposable DB.
NAME = r'[a-z_][a-z_0-9]*'
X_WORKER = 'supabase/functions/postona-x-reservation-worker/http.ts'
BOUND = 'postona_x_resv.pre_publish_check_bound'
ROUTINE = re.compile(r'\b((?:public|private|ai_ledger|ai_calls|postona_[a-z_0-9]+)\.'+NAME+r')\s*\(',re.I)
RPC_MAP = re.compile(r'\bconst\s+RPC_NAMES\b[^;]*?=\s*\{([^}]+)\}',re.S)
CALL = re.compile(r"""(?:\bawait\s+rpc|this\.#rpc)\(\s*['"]("""+NAME+r""")['"]""")
DDL = re.compile(r'\b(create(?:\s+or\s+replace)?|drop)\s+(?:function|procedure)\s+'
                 r'(?:if\s+(?:not\s+)?exists\s+)?('+NAME+r'(?:\.'+NAME+r')?)\s*\(',re.I)
COMMENT = re.compile(r'(?m)^\s*(?://|--|\*+).*?$|/\*.*?\*/',re.S)


def entry_calls(file,text):
    """Fixed qualified PG statements (including dispatch maps) and PostgREST routes."""
    src=COMMENT.sub(' ',text)
    # The worker is invoked with the dedicated internal header, never a signed scheduler tick.
    if file==X_WORKER:
        start=src.index('async function consumeTickInDatabase(')
        end=src.index('\n}',start)+2
        assert re.search(r'if\s*\(tickNonce !== null\)',src[end:])
        assert src.count('consumeTickInDatabase(')==2
        src=src[:start]+src[end:]
    direct={m[1].lower() for m in ROUTINE.finditer(src)}
    names=set()
    for group in RPC_MAP.findall(src):
        values=re.findall(r""":\s*['"]("""+NAME+r""")['"]""",group)
        if not values:raise ValueError('unresolved RPC map: '+file)
        names.update(values)
    held={'ai_calls_reserve_held','ai_calls_mark_sent_held','ai_calls_release_held'}
    if file.endswith('/threads_provider_cleanup.ts'):
        names.update(re.findall(r"""\bcall\(\s*['"]("""+NAME+r""")['"]""",src))
    if file.endswith('/social-mobile-threads-publish/http.ts'):
        # All six production calls use the same immutable RPC object.
        block=re.search(r'const THREADS_PUBLISH_RPC = Object.freeze\(\{([^}]+)\}\)',src)
        if not block:raise ValueError('missing Threads publish RPC map')
        mapping=dict(re.findall(r'(\w+): "('+NAME+')"',block[1]))
        if len(mapping)!=6 or set(mapping)!=set(re.findall(r'THREADS_PUBLISH_RPC\.(\w+)',src)):
            raise ValueError('incomplete Threads publish RPC map')
        names.update(mapping.values())
    for method in CALL.findall(src):
        # No held call is injected: H4 uses the synthetic generator and PG budget driver.
        if file.endswith('/ledger_guard.ts') and method in held:continue
        names.add(method)
    names.update(re.findall(r'/rest/v1/rpc/('+NAME+r')\b',src))
    if '/rest/v1/rpc/' in src and file!='journey.ts' and not names:
        raise ValueError('unresolved RPC target: '+file)
    return direct|{'public.'+k for k in names}


def inventory(paths,stages):
    created=set()
    for _,sql in stages:
        for match in DDL.finditer(COMMENT.sub(' ',sql)):
            name=match[2].lower()
            if '.' not in name:name='public.'+name
            if match[1].lower()=='drop':created.discard(name)
            else:created.add(name)
    expected=set()
    for name,body in paths:
        expected.update(entry_calls(name,body))
    missing=sorted(expected-created)
    if missing:
        raise ValueError("Missing DB function(s): "+', '.join(missing))
    return sorted(expected)


def match_sql(work,steps):
    edge=(w.HERE/'edge.ts').read_text()
    # Changing the non-ticketed wrapper invalidates this scope decision.
    if 'new Headers({"x-postona-worker-secret":' not in edge or 'consume_worker_tick' in edge:
        raise ValueError('unexpected reservation worker route')
    graph=[(p.relative_to(work).as_posix(),p.read_text()) for p in sorted(work.rglob('*.ts'))]
    calls=inventory(graph,steps)
    if BOUND not in calls or len(calls)<90:
        raise ValueError('incomplete handler graph: '+BOUND)
    return calls


def static(work):
    result = w.verify()
    world = dict(w.step_world())
    assert len(world) == 108
    assert "social_mobile_account_deletion_x_precheck" in world["F3-002"] and "W72" not in world
    assert 'blocked' in world['18'] and 'DELETION_LIFECYCLE_REQUIRED' in world['17']
    assert all('create schema auth;' not in sql.lower() for sql in world.values())
    assert len(w.LOCK["images"]) == 6
    need = w.source('supabase/tests/postona_personal_workspace_local_run.sh').decode()
    assert re.search(r'for image in ([^;]+); do',need)[1].split() == list(w.LOCK['images'].values())
    paths = sorted([*w.HERE.glob("*.py"),*w.HERE.glob('*.ts'),*w.HERE.glob('*.tsx'),w.HERE/'versions.json',w.HERE/'check.sh'])
    for p in paths:
        if p.suffix == '.py':
            ast.parse(p.read_text())
        if p.suffix == '.ts':
            assert 'Deno.connectTls(' not in p.read_text()
    sql = (M/'readonly-check/stage1-catalog.sql').read_text()
    tables = re.findall(r"\('([a-z0-9_]+)'\)",sql.split('target(name) AS (')[1].split('target_rel AS')[0])
    tool = (M/'readonly-check/check-output').read_text()
    assert len(tables) == 10 and all(f'"{t}"' in tool for t in tables)
    gate = w.source('supabase/functions/_shared/postona_autopilot/worker_http.ts').decode()
    for key in ('X_SEND_ENABLED','THREADS_SEND_ENABLED','GENERATION_JOB_ENABLED'):
        assert key+' = false' in gate
    local=(w.HERE/'edge.ts').read_text()
    assert 'realTransport:()=>sns' in local and 'simulated:' not in local
    assert '"send-x":sender(true,false)' in local and '"send-threads":sender(false,true)' in local
    assert 'gates:{viewStop:true,start:true}' in local
    assert 'PUBLISH_IN_FLIGHT' in world['18']
    assert 'lease_token' in world['17']
    assert 'FROM public.social_account_oauth_states' in w.synthetic_x('00000000-0000-4000-8000-000000000001')[1]
    assert result['server']==result['app']==w.REF
    assert '§2' in ROUTE.read_text() and '18:31' in ROUTE.read_text()
    assert 'http://127.0.0.1:55721' in (M/'local-environment.md').read_text()
    assert not any(n.is_symlink() for n in w.HERE.rglob('*'))
    w.entry_sources(work.parent/"original")
    functions = match_sql(work.parent/"original",world.items())
    print("checked entry functions",len(functions),BOUND,flush=True)
    count = w.entry_sources(work)
    resolved=materialize.materialize(work,Path(os.environ["DENO_DIR"]))
    (work/'index.ts').write_text('import "./journey.ts";\n')
    # Contracts are read from the same pinned product tree as the handlers.
    for relative in ('src/features/manual-publish/single-post-contract.ts','src/features/manual-publish/manual-publish-port.ts'):
        target=work/relative
        target.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        target.write_bytes(w.source('apps/social-mobile/'+relative,w.REF))
    for filename in ('manual.ts','bundle_test.ts','offline_test.ts','entry.ts'):
        (work/filename).write_bytes((w.HERE/filename).read_bytes())
    for n in ("h4_api","h4_daily","h4_sender","h4_once"):
        assert n in w.AFTER and n in (w.HERE/'edge.ts').read_text()
    only=w.source('supabase/tests/postona_personal_workspace_local_run.sh').decode()
    assert 'grant' in only and 'start' in only
    return {**result,'dependency_files':count,'readonly_targets':len(tables),'stack_parts':6,'cached_driver_packages':resolved,
            'entry_functions':functions,'static_files':{x.name:hashlib.sha256(x.read_bytes()).hexdigest() for x in paths}}


def verify():
    root = Path(sys.argv[1])
    assert root.parent == Path.home()/'Developer/postona-pg17-runs'
    assert root.name.startswith('h4-local-journey-') and not root.is_symlink()
    result = static(root/'work/offline')
    (root/'static.json').write_text(json.dumps(result,indent=2)+'\n')
    print('fixed versions verified',result['world_steps'],result['dependency_files'])


if __name__ == '__main__':
    verify()
