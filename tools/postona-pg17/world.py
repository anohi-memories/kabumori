"""Reproduce pinned prerequisite worlds in an isolated PG17 run."""
import csv
import hashlib
from pathlib import Path
import re
import subprocess

OWNER = 'kb_postona_rb41_owner'
SCRIPT = 'supabase/candidates/postona_x_reservations/install_rollback_run.sh'
WORLD_DIR = 'supabase/candidates/postona_ai_v2/world'
PIN_BLOBS = {
    '20261010051938_common_account_service_write_guard.sql': 'da587631cfe8872e3ccf6fd521b919a5439c6574',
    'MVP_INSTALL.sql': 'eebaabf2629575901947c0664d6f0002526d3273',
}
OPTIONAL = '20260919120000_social_mobile_x_oauth_onboarding.sql'


def git(repo, *args):
    return subprocess.check_output(['git', '-C', str(repo), *args], stderr=subprocess.PIPE)


def prepare(run, manifest):
    repo = Path(git(manifest.parent,'rev-parse','--show-toplevel').decode().strip())
    if manifest.parent != repo/WORLD_DIR:
        raise ValueError('world manifest must be in the candidate world directory')
    with manifest.open(newline='') as stream:
        reader = csv.DictReader(stream,delimiter='\t')
        if reader.fieldnames != ['step','identity','source','sha256']:
            raise ValueError('invalid world manifest header')
        rows = list(reader)
    if not rows or [r['step'] for r in rows] != [f'{i:02d}' for i in range(1,len(rows)+1)]:
        raise ValueError('world steps must be consecutive')
    allowed_super = {
        'W-IR12.tsv': ['inline:world/grant-reservation-roles.sql'],
        'W-G4.tsv': ['inline:world/g4-extension-fixture.sql',
                     'pin:8ce89d3a25fc5b0705ebfa7ca898cdd9db497036:supabase/candidates/postona_ai_v2/world/grant-reservation-roles.sql'],
        'W-G4-M2g.tsv': ['inline:world/g4-extension-fixture.sql',
                     'pin:8ce89d3a25fc5b0705ebfa7ca898cdd9db497036:supabase/candidates/postona_ai_v2/world/grant-reservation-roles.sql'],
        'W-FULL-M3.tsv': ['inline:world/g4-extension-fixture.sql',
                     'pin:8ce89d3a25fc5b0705ebfa7ca898cdd9db497036:supabase/candidates/postona_ai_v2/world/grant-reservation-roles.sql'],
        'W-FULL.tsv': ['inline:world/g4-extension-fixture.sql',
                     'pin:8ce89d3a25fc5b0705ebfa7ca898cdd9db497036:supabase/candidates/postona_ai_v2/world/grant-reservation-roles.sql'],
        'W-G4R.tsv': ['inline:world/g4-extension-fixture.sql',
                     'pin:8ce89d3a25fc5b0705ebfa7ca898cdd9db497036:supabase/candidates/postona_ai_v2/world/grant-reservation-roles.sql'],
    }
    if manifest.name not in allowed_super or [r['source'] for r in rows if r['identity']=='super'] != allowed_super[manifest.name]:
        raise ValueError('world has unreviewed super steps')
    staged = run.root/'world'
    staged.mkdir()
    inputs = []
    for row in rows:
        kind, path = row['source'].split(':',1)
        if row['identity'] not in ('owner','super'):
            raise ValueError('unknown world identity')
        if kind == 'pin':
            commit, path = path.split(':',1)
            if not re.fullmatch('[a-f0-9]{40}',commit):
                raise ValueError('expected exact pinned commit')
            blob = git(repo,'rev-parse',commit+':'+path).decode().strip()
            content = git(repo,'cat-file','blob',blob)
            actual_blob = hashlib.sha1(b'blob '+str(len(content)).encode()+b'\0'+content).hexdigest()
            if actual_blob != blob or (Path(path).name in PIN_BLOBS and PIN_BLOBS[Path(path).name]!=blob):
                raise ValueError('pinned blob mismatch '+path)
            row['blob'] = blob
        elif kind in ('repo','inline'):
            base = repo if kind=='repo' else manifest.parent.parent
            source = (base/path).resolve(strict=True)
            if not source.is_relative_to(base) or source.suffix != '.sql':
                raise ValueError('world path outside SQL scope')
            content = source.read_bytes()
        else:
            raise ValueError('unknown world source kind')
        if Path(path).suffix!='.sql' or hashlib.sha256(content).hexdigest()!=row['sha256']:
            raise ValueError('world SHA256 mismatch '+path)
        target = staged/(row['step']+'-'+Path(path).name)
        target.write_bytes(content)
        row['staged'] = str(target)
        inputs.append(row)
    run.result['world_steps'] = inputs
    run.save()
    return repo, inputs


def install(run, manifest):
    repo, steps = prepare(run,manifest)
    run.psql('world-identity','-c', f"""
CREATE ROLE {OWNER} LOGIN NOSUPERUSER NOCREATEDB CREATEROLE;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE authenticator NOLOGIN;
GRANT anon, authenticated, service_role TO {OWNER};
ALTER DATABASE postgres OWNER TO {OWNER};
""")
    for step in steps:
        role = OWNER if step['identity']=='owner' else 'postgres'
        try:
            run.psql('world-'+step['step'],'-f',step['staged'],role=role)
        except subprocess.CalledProcessError:
            # The exact original script uses "|| true" on only this one
            # historical file; preserve its partial effects and log the result.
            if step['source'].split(':')[-1].split('/')[-1] != OPTIONAL:
                raise
            step['status']='REFERENCE_TOLERATED_FAILURE'
        else:
            step['status']='PASS'
        run.save()
    output=run.root/'world-catalog.txt'
    run.psql('world-catalog','-qAt','-f',manifest.parent/'catalog.sql',stdout=output)
    fingerprint=output.read_text().strip()
    if not re.fullmatch('[a-f0-9]{32}',fingerprint):
        raise ValueError('unexpected world catalog fingerprint')
    run.result['world_catalog']=fingerprint
    run.result['world_source_head']=git(repo,'rev-parse','HEAD').decode().strip()


def reference(run, script):
    # Run the unchanged original script with xtrace in a separate empty
    # cluster. Its assignment full="$(catalog)" captures install_all exactly.
    from run import ENV
    env = {**ENV,'RESV_PGHOST':str(run.socket),'RESV_PGPORT':'5432','RESV_PGSUPER':'postgres'}
    log = run.logs/'reference.log'
    with log.open('w') as stream:
        subprocess.run(['/bin/bash','-x',str(script)],env=env,stdout=stream,stderr=subprocess.STDOUT,check=True,timeout=300)
    content=log.read_text()
    matches=re.findall(r'^\+ full=([a-f0-9]{32})$',content,re.MULTILINE)
    if len(matches)!=1 or not re.search(r'^G3_RESV_INSTALL_ROLLBACK_PASS$',content,re.MULTILINE):
        raise ValueError('reference install_all catalog or suite PASS missing')
    run.result['world_catalog']=matches[0]
    run.result['reference_script_sha256']=hashlib.sha256(script.read_bytes()).hexdigest()
