"""Materialise the pinned synthetic chain from local objects only. No DB connection."""
from functools import lru_cache
import hashlib
import json
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
LOCK = json.loads((HERE / "versions.json").read_text())
REF = LOCK["candidate"]
AI = "supabase/candidates/postona_ai_v2/"
OWNER = "kb_postona_rb41_owner"


def require(ok, check):
    if not ok:
        raise ValueError(check)


def git(*args):
    return subprocess.check_output(["git", "--no-lazy-fetch", "-C", ROOT, *args],
                                   stderr=subprocess.DEVNULL)


@lru_cache(maxsize=512)
def source(path, ref=REF):
    require(re.fullmatch("[a-f0-9]{40}", ref), "revision")
    require(path.startswith(("apps/social-mobile/", "supabase/")) and
            not any(p.startswith(".") for p in path.split("/")), "path")
    return git("show", ref + ":" + path)


ROLLOUT = "supabase/candidates/postona_reservations_rollout/MANIFEST.tsv"
X_ORDER = ["x014","x015","x017","x018"]


def x_chain(audit=None):
    """Pin both the declared installation order and each file in the fixed object tree."""
    manifest=source(ROLLOUT)
    require(hashlib.sha256(manifest).hexdigest()==LOCK['x_manifest'],'reservation manifest drift')
    entries=[line.split('\t') for line in manifest.decode().splitlines() if line.startswith('install\tx')]
    at=next(i for i,row in enumerate(entries) if row[1]==X_ORDER[0])
    window=entries[at:at+len(X_ORDER)]
    require([row[1] for row in window]==X_ORDER and
            sum(row[1] in X_ORDER for row in entries)==len(X_ORDER),'reservation install order')
    for _,tag,relative,checksum in window:
        require(re.fullmatch(r"postona_x_reservations/"+tag[1:]+r"_[a-z0-9_]+\.sql",relative) and
                'rollback' not in relative and 'scheduler' not in relative,'unexpected reservation SQL')
        raw=source('supabase/candidates/'+relative)
        require(hashlib.sha256(raw).hexdigest()==checksum==LOCK['x_install'][tag],tag+' manifest hash')
        yield tag,raw if tag==X_ORDER[0] else candidate_sql("supabase/candidates/"+relative,raw,audit)


THREADS_007="supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql"
THREADS_007_SHA="bcbfe29027537dcc718de008e99c5b2dfe881ea255143d94714548f482d290ca"


def candidate_sql(path, data, audit):
    # Compare raw sources before the documented local Auth/Vault fixture adaptations.
    candidate=source(path,REF)
    require(candidate==data, "SQL_DRIFT: "+path)
    digest=hashlib.sha256(data).hexdigest()
    if path==THREADS_007:
        require(digest==THREADS_007_SHA, "THREADS_007_HASH: "+path)
    if audit is not None:
        audit[path]=digest
    return data


def step_world(audit=None):
    """W-G4R owner order. Keep real Auth, Storage and Vault from local Supabase."""
    lines = source(AI + "world/W-G4R.tsv").decode().splitlines()
    assert len(lines) == 73
    for index, line in enumerate(lines[1:], 1):
        step, actor, ref, digest = line.split("\t")
        require(index == int(step), "order")
        if ref.startswith("pin:"):
            sha, name = ref[4:].split(":", 1)
            data = source(name, sha)
        else:
            require(ref.startswith("inline:world/"), "inline")
            name = AI + ref.split(":")[1]
            data = source(name)
        require(hashlib.sha256(data).hexdigest() == digest, "manifest: "+name)
        # Auth sessions and identities are managed by GoTrue. Guard fixture W27
        # would install extensions already verified by the managed-schema check.
        if index in {9, 10, 27, 34}:
            continue
        # Only H4's disposable install overrides W59. Check the original manifest first.
        if index==59:
            require(name==THREADS_007, "W59_FILE: "+name)
            data=source(name,REF)
        # W72 is a placeholder replaced below by the four service-end sources.
        # Check the placeholder too, but list only actually installed sources.
        body = candidate_sql(name,data,None if index==72 else audit).decode()
        if index == 20:
            # Design 94 §2: directly after the multi-provider precondition, before connection binding.
            path='supabase/candidates/postona_account_identity_guard/001_account_identity_guard.sql'
            guard=candidate_sql(path,source(path),audit)
            require(hashlib.sha256(guard).hexdigest() == LOCK['guard'], "identity guard drift")
            yield 'identity-guard',guard.decode()
        if index == 1:
            body = without_lines(body, 12, 39)
        elif index == 8:
            body = without_lines(body, 15, 38)
        elif index == 28:
            # This fixture targets a plaintext stand-in and instruments writes
            # with mock triggers. Keep only the synthetic seed, using the real
            # disposable Vault API. Runtime owns auth.sessions and Vault.
            seed=re.findall(r"(?i)insert into vault\.secrets \(name, secret\)\s+values \(('[-a-zA-Z0-9_.]+'), ('[^']+')\);",body)
            require(len(seed)==1 and "alter table vault.secrets" in body,"W28 fixture shape")
            name,value=seed[0]
            body="set timezone = 'UTC';\nSELECT vault.create_secret("+value+","+name+");\n"
        if index == 20:
            # 20260919 declares auth stand-ins already present in the PG image.
            body = "\n".join(l for l in body.splitlines() if not l.lower().startswith("create schema if not exists auth;"))+"\n"
        if index == 57:
            require(OWNER in body,"role grant")
            body = body.replace(OWNER, "postgres")
        if index==72:
            # The worker-only world substitutes an ACL excerpt. The withdrawal
            # path needs the real Stage 3B and F3 entry points (rollout 31,79,80).
            require("create table public.x_account_publish_authority" in body, "W72 shape")
            base="supabase/candidates/postona_x_publish_entitlement/"
            saga_ref="ac9e33aa19a8c055edf83119cf731541160b6ce6"
            for label,path in (
                ("F3-local",base+"test_stand_ins.sql"),
                ("Stage3B","supabase/migrations/20261006160200_x_account_publish_authority.sql"),
                ("F3-001",base+"001_x_publish_entitlement_guard.sql"),
                ("F3-002",base+"002_x_service_end_saga_stop.sql")):
                yield label,candidate_sql(path,source(path,saga_ref),audit).decode()
            continue
        yield f"W{step}", body
        if index==68:
            rows=list(x_chain(audit))
            require(data==rows[0][1] and name.endswith('/'+rows[0][0][1:]+'_postona_x_resv_g4_verdict.sql'),'W68 and x014 disagree')
            for key,content in rows[1:]:
                yield key,content.decode()

        if index==35:
            # W-G4R installs MVP only. The local workspace runner's W0
            # and grants must follow it before exercising the enrollment RPCs.
            folder="supabase/candidates/postona_personal_mvp_auth/"
            require(body==source(folder+"MVP_INSTALL.sql").decode(),"W35 drift")
            for add in ('W0_INSTALL','R1_EXECUTE_GRANT','W0_EXECUTE_GRANT'):
                path=folder+"MVP_"+add+".sql"
                yield add,candidate_sql(path,source(path),audit).decode()

    for name in ("20261010050613_ai_provider_budget_ledger", "20261017120000_ai_consumer_call_store",
                 "20261017150000_ai_ledger_user_erasure"):
        path="supabase/migrations/" + name + ".sql"
        yield name[:14], candidate_sql(path,source(path),audit).decode()
    for i in range(1, 28):
        # Ordering and atomicity are those of the fixed candidate, including 19 through 27.
        files = git("ls-tree", "--name-only", REF + ":" + AI.rstrip("/")).decode().splitlines()
        name, = [x for x in files if re.fullmatch(f"{i:02d}_[a-z0-9_]+.sql", x)]
        data = candidate_sql(AI + name,source(AI + name),audit)
        if 19 <= i <= 27:
            require(hashlib.sha256(data).hexdigest() == LOCK[f'sql{i}'], 'candidate SQL drift')
        yield name[:2], data.decode()


def without_lines(sql, start, end):
    lines = sql.splitlines(keepends=True)
    return "".join(lines[:start-1] + lines[end:])


def entry_sources(path):
    """Copy only relative runtime imports. No .env, credentials, tests or live entry points."""
    seen = set()
    todo = [(HERE / "edge.ts", Path("journey.ts"))]
    while todo:
        src, rel = todo.pop()
        if rel in seen:
            continue
        seen.add(rel)
        if src:
            body = src.read_text()
        else:
            require(str(rel).startswith("supabase/functions/") and rel.suffix == ".ts", "imports")
            body = source(str(rel)).decode()
        out = path / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(body)
        specifiers = re.findall(r"""(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.[^'"]+\.ts)["']""", body)
        for item in specifiers:
            sub = ((path / rel).parent / item).resolve().relative_to(path.resolve())
            todo.append((HERE/sub if str(sub)=="fake.ts" else None, sub))
    return len(seen)


def verify():
    require(git("rev-parse", REF+"^{commit}").decode().strip() == REF, "pin")
    release = git("rev-parse", REF+"^{tree}").decode().strip()
    inventory = {}
    steps = list(step_world(inventory))
    require(len(inventory)==len(steps) and THREADS_007 in inventory, "SQL_INVENTORY")
    require(len(steps)==108 and release==LOCK["tree"], "world size")
    require(steps[-11][0]=="17" and "DELETION_LIFECYCLE_REQUIRED" in steps[-11][1], "legacy guard")
    require("'blocked', 'code', 'PUBLISH_IN_FLIGHT'" in steps[-10][1], "fixed 18")
    require("POSTONA_AUTOPILOT_APP_ENABLED = false" in source(
        "apps/social-mobile/src/features/autopilot/app-entry.ts").decode(), "production gate")
    require([key for key,_ in steps[-11:]]==['17','18','19','20','21','22','23','24','25','26','27'],'candidate nine sequence')
    require('common_account_ai_ledger_erase' in steps[-9][1] and
            'x_credential_for_manual_scheduled_v2' in steps[-8][1], 'M8')
    require('threads_manual_credential_v2' in steps[-5][1] and
            'lock_cleanup_owner_v2' in steps[-4][1], 'M10')
    require('due_provider_runs_v2' in steps[-3][1] and
            'threads_send_unresolved_v26' in steps[-2][1], 'M10 provider filter and custody')
    require('postona_meta.retry_pending(' in steps[-1][1] and
            'postona_meta.pending_summary(' in steps[-1][1], 'M11 completion')
    names=[key for key,_ in steps]
    pos=names.index('W68')
    require(names[pos:pos+5]==['W68',*X_ORDER[1:],'W69'] and 'x016' not in names,
            'X reservation order mismatch')
    require('consume_worker_tick(' not in ''.join(sql.lower() for _,sql in steps),'016 disabled')
    after_multi=next(i for i,(label,_) in enumerate(steps) if label=='W19')
    require([k for k,_ in steps[after_multi:after_multi+3]]==['W19','identity-guard','W20'], 'identity order')
    require('x_manual_quota_release_v2' in steps[-7][1] and
            'budget_policies_note_word' in steps[-6][1], 'M9')
    # Verify the two added entry points are disabled by default at the fixed revision.
    for endpoint, flag in (
        ('postona-x-single-post', 'POSTONA_X_SINGLE_POST_ENABLED'),
        ('postona-x-reservation-worker', 'POSTONA_RESERVATION_WORKER_ENABLED')):
        handler = source('supabase/functions/'+endpoint+'/http.ts').decode()
        require(flag in handler and 'enabled: true' not in source(
            'supabase/functions/'+endpoint+'/index.ts').decode(), 'release drift')
    # No image inspection or provider connections here.
    return {"sql_sources":inventory,"server":REF, "tree":release, "app":REF, "world_steps":len(steps),
            "world_sha256": hashlib.sha256("".join(sql for _,sql in steps).encode()).hexdigest()}


# The image is new and carries no product rows. psql's default connection is
# the PG container's own Unix socket. Reject unexpected schemas before W01.
BEFORE = """
DO $$ BEGIN
 IF current_database()<>'postgres' OR current_setting('server_version_num')::int/10000<>17
    OR to_regclass('auth.users') IS NULL OR to_regclass('auth.sessions') IS NULL
    OR to_regclass('vault.secrets') IS NULL OR to_regclass('storage.objects') IS NULL
    OR to_regclass('public.brands') IS NOT NULL OR EXISTS (SELECT 1 FROM auth.users)
    OR EXISTS (SELECT 1 FROM vault.secrets) OR to_regnamespace('postona_ai') IS NOT NULL
    OR (SELECT rolsuper FROM pg_roles WHERE rolname='postgres')
 THEN RAISE EXCEPTION 'ISOLATION_OR_MANAGED_SCHEMA'; END IF;
END $$;
"""
AFTER = """
CREATE ROLE h4_api LOGIN NOINHERIT;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA auth TO authenticated, service_role;

CREATE ROLE h4_daily LOGIN NOINHERIT;
CREATE ROLE h4_sender LOGIN NOINHERIT;
GRANT authenticated TO h4_api;
CREATE ROLE h4_once LOGIN NOINHERIT;
GRANT postona_resv_api TO h4_once;
GRANT postona_ai_daily_runner TO h4_daily;
GRANT postona_resv_worker TO h4_sender;
INSERT INTO ai_ledger.budget_policies(policy_key,scope_provider,scope_application,
 scope_feature,scope_logical_role,scope_subject_kind,per_user,period,max_estimated_usd,max_usd_per_call,max_calls)
 SELECT 'postona.autopilot.'||scope||'.day','openai','postona','autopilot_generation',
 'postona.autopilot.generate','user',scope='user','day',100,1,100
 FROM (VALUES ('user'),('all')) p(scope) ON CONFLICT DO NOTHING;
NOTIFY pgrst, 'reload schema';
"""


def synthetic_x(user,label="a"):
    """W-G4R M2f credential stand-in keyed to the actual GoTrue person, never to a product connection."""
    import uuid
    require(label in ("a","b","c","d","e","f"),"TRIAL_LABEL")
    user = str(uuid.UUID(user))
    brand = 'u_' + hashlib.md5(user.encode()).hexdigest()[:24]
    x = 'sa_' + hashlib.md5((brand + ':x').encode()).hexdigest()[:24]
    marker = hashlib.sha256((x+'-state').encode()).hexdigest()
    # Use Vault's local create API, not the stand-in plaintext columns. A
    # unique trial principal is seeded per case. There is no remote OAuth exchange.
    return brand, f"""
BEGIN;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id='{user}' AND email='walker-{label}@example.invalid')
 OR NOT EXISTS (SELECT 1 FROM public.brand_memberships WHERE brand_id='{brand}' AND user_id='{user}' AND role='owner')
 THEN RAISE EXCEPTION 'TRIAL_WORKSPACE_ONLY'; END IF; END $$;
UPDATE public.brands SET code_profile_key='social_mobile_user_v1' WHERE id='{brand}';
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,publish_enabled,
 connection_status,verified_at,vault_access_token_secret_id,vault_refresh_token_secret_id)
SELECT '{x}',b.id,'x','5410000000000000{ord(label)-97}1',true,'identity_verified',now(),
 vault.create_secret('synthetic-access-H4-test-only','{x}_access_token'),vault.create_secret('synthetic-refresh-H4-test-only','{x}_refresh_token')
FROM public.brands b JOIN public.brand_memberships bm ON bm.brand_id=b.id
WHERE b.id='{brand}' AND bm.user_id='{user}' AND bm.role='owner'
ON CONFLICT(id) DO UPDATE SET platform_user_id=excluded.platform_user_id,connection_status='identity_verified',
 publish_enabled=true,verified_at=now(),last_connection_error_code=NULL,
 vault_access_token_secret_id=excluded.vault_access_token_secret_id,
 vault_refresh_token_secret_id=excluded.vault_refresh_token_secret_id;
INSERT INTO public.social_account_oauth_states(social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at)
 VALUES('{x}','{brand}','{marker}','{user}',now());
INSERT INTO postona_g4_x_oauth.connections(social_account_id,connection_epoch) VALUES('{x}',2);
INSERT INTO postona_g4_x_oauth.state_bindings(oauth_state_id,initiated_by,brand_id,social_account_id,owner_epoch,connection_epoch)
 SELECT s.id,'{user}','{brand}','{x}',c.lifecycle_version,1 FROM public.social_account_oauth_states s,
 public.common_accounts c WHERE c.user_id='{user}' AND s.social_account_id='{x}' AND s.state_hash='{marker}';
INSERT INTO public.x_account_refresh_state_v2(social_account_id,generation,last_refreshed_at,access_expires_at)
 VALUES('{x}',7,now(),now()+interval '1 hour') ON CONFLICT(social_account_id)
 DO UPDATE SET generation=7,last_refreshed_at=excluded.last_refreshed_at,access_expires_at=excluded.access_expires_at;
-- The non-X provider guard requires the actual table owner, even for
-- synthetic inserts. Preserve the pinned trigger and the caller's ACL.
SET LOCAL ROLE postgres;
INSERT INTO public.social_accounts(id,brand_id,platform,platform_user_id,publish_enabled,connection_status,verified_at,vault_access_token_secret_id)
 VALUES ('th_'||replace('{user}','-',''),'{brand}','threads','5410000000000000{ord(label)-97}2',false,'identity_verified',now(),
 vault.create_secret('synthetic-threads-H4-test-only','th_'||replace('{user}','-','')||'_access_token'));
RESET ROLE;
INSERT INTO postona_threads_binding.bindings(social_account_id,brand_id,threads_user_id,bound_by,oauth_state_id,connect_proof,lifecycle_version)
 SELECT a.id,a.brand_id,a.platform_user_id,'{user}'::uuid,gen_random_uuid(),gen_random_uuid(),c.lifecycle_version
 FROM public.social_accounts a,public.common_accounts c WHERE a.id='th_'||replace('{user}','-','') AND c.user_id='{user}'::uuid;
INSERT INTO public.threads_account_credential_custody(social_account_id,vault_secret_id,expires_at,recorded_by)
 SELECT id,vault_access_token_secret_id,now()+interval '1 day','{user}'::uuid
 FROM public.social_accounts WHERE id='th_'||replace('{user}','-','');
INSERT INTO postona_ai.plans_v2(user_id,x_allowed,threads_allowed,daily_generation_quota)
 VALUES('{user}',true,true,1);
DO $$ BEGIN IF postona_x_resv.g4_x_account_verified('{user}','{x}') IS NOT TRUE
 THEN RAISE EXCEPTION 'SYNTHETIC_CONNECT_FAILED'; END IF; END $$;
COMMIT;
"""
