"""SQL20, offline W-FULL (PG17, no network or provider)."""
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo
import datetime
import hashlib
import importlib.util
import json
import argparse
import os
import subprocess
import sys

HERE = Path(__file__).resolve().parent
BASE = HERE.parents[1] / "m4/local-rig"
sys.path.insert(0, str(BASE))
spec = importlib.util.spec_from_file_location("local_rig", BASE / "run.py")
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
previous = base.previous
Session, lit = base.Session, base.lit
PORT = previous.m4.harness.PORT
def write_expectation(src, dst):
    c = base.write_expectation(src, dst)
    c['functions']['unconfirmed_manual_keep_v2'] = {
        'args':'','returns':'trigger','owner':c['world_owner'],'execute':[],
        'volatility':'v','lock_timeout_required':True,
    }
    g4='postona_ai_g4_owner'
    for lane,role in [('now','api'),('scheduled','worker')]:
        c['functions']['x_credential_for_manual_'+lane+'_v2']={
            'args':'uuid, uuid','owner':g4,'execute':['postona_resv_'+role],
            'returns':'TABLE(code text, access_token text, credential_generation text)',
            'volatility':'v','lock_timeout_required':True,
        }
    for sig in ['caller()','single_post_fence(uuid,text)','row_publishable(postona_x_resv.reservations)']:
        c['existing_execute_additions'].append({'signature':'postona_x_resv.'+sig,'execute':[g4]})
    dst.write_text(json.dumps(c,indent=2)+'\n')
verify_refresh_acl=base.verify_refresh_acl

class Manual(base.LocalRig):
    # 01-18, optional 19, 20, optional 21. Each file must have its matching down.
    candidate_count = len(list(previous.CORE.glob("[0-9][0-9]_*.sql")))
    probe_file = HERE / "probe.ts"
    probe_actors = ("only","busy","lost","other","legacy","ai","g0","g1","g2")
    fixture_other = True
    fixture_additional = ("only","busy","lost","legacy","ai","g0","g1","g2")
    def setup(self):
        self.regressions("after-20")
        super().setup()

    def regressions(self,phase):
        from subprocess import CalledProcessError
        for sql in sorted((previous.CORE / "tests/functional").glob("*.sql")):
            label=phase+"-"+sql.stem
            try:
                self.psql(label,"-f",sql,role=previous.m4.world.OWNER)
                outcome="PASS"
            except CalledProcessError:
                outcome="FAIL"
            self.result.setdefault("functional",{}).setdefault(phase,{})[sql.name]=outcome
            if outcome=="FAIL":
                # Never copy failing rows or statements into the result.
                error=(self.logs/(label+".log")).read_text().split("ERROR:  ",1)[1].splitlines()[0]
                self.result.setdefault("failure_fingerprints",{}).setdefault(phase,{})[sql.name]=hashlib.sha256(error.encode()).hexdigest()
            self.save()
        if phase=="after-20":
            drift=self.result.get("failure_fingerprints",{})
            assert drift.get("before-20")==drift.get("after-20")
            assert self.result["functional"]["before-20"]==self.result["functional"]["after-20"]

    def psql(self, name, *args, **options):
        if name=="up-20_m8_x_manual_credential.sql":
            self.regressions("before-20")
            self.install_controls()
        return super().psql(name,*args,**options)

    def install_controls(self):
        # Negative controls. Only a transaction-local copy of the install guard runs.
        from subprocess import CalledProcessError
        core=previous.CORE
        guard=(core/"20_m8_x_manual_credential.sql").read_text().split("END $$;",1)[0]+"END $$;\nROLLBACK;"
        assert guard.startswith("-- M8") and "M8_PERSONAL_REQUIRED" in guard
        owner=previous.m4.world.OWNER
        for label,sig in [
            ("reader","postona_ai.send_credential_read_v2(uuid,text,text)"),
            ("precheck","public.postona_x_refresh_precheck_v1(text)"),
        ]:
            change=f"""DO $mut$ BEGIN
              EXECUTE replace(pg_get_functiondef('{sig}'::regprocedure),'AS $function$', 'AS $function$ /* synthetic drift */');
            END $mut$;"""
            name="guard-"+label
            staged=self.root/(name+".sql")
            staged.write_text(guard.replace("DO $$",change+"\nDO $$",1))
            try:
                self.psql(name,"-f",staged,role=owner)
            except CalledProcessError:
                assert "M8_DEPENDENCY_MISMATCH" in (self.logs/(name+".log")).read_text()
            else:
                raise AssertionError(name)
            self.result.setdefault("mutations",{})[name]="REJECTED"

    def audit(self, label):
        super().audit(label)
        with Session(self.socket, previous.m4.harness.PORT, "postgres", self.logs / (label + "-m6.log")) as db:
            verify_refresh_acl(db, json.loads(self.args.expect.read_text()))
            contract=json.loads(self.args.expect.read_text())
            for signature,expected in [
              ('postona_ai.unconfirmed_manual_keep_v2()', []),
              ('postona_ai.service_end_remains_v2(uuid)', []),
              ('public.postona_ai_service_end_erase(uuid)', ['service_role']),
              ('public.cleanup_threads_provider_footprint(uuid)', ['service_role']),
              ('public.postona_ai_unconfirmed_threads_v2(uuid)', ['service_role']),
              ('public.threads_provider_connection_state(uuid)', ['service_role']),
            ]:
                permissions=json.loads(db.query(f"""SELECT jsonb_build_object(
                   'owner',pg_get_userbyid(p.proowner),'definer',p.prosecdef,'config',p.proconfig,
                   'grants',(SELECT coalesce(jsonb_agg(pg_get_userbyid(a.grantee) ORDER BY a.grantee),'[]')
                     FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
                     WHERE a.grantee<>p.proowner),
                   'grantable',EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
                     WHERE a.grantee<>p.proowner AND (a.is_grantable OR a.grantee=0)),
                   'unexpected',EXISTS(SELECT FROM pg_roles r
                     WHERE r.rolname IN ('anon','authenticated','authenticator') AND has_function_privilege(r.oid,p.oid,'EXECUTE'))
                   ) FROM pg_proc p WHERE p.oid='{signature}'::regprocedure;"""))
                assert permissions['owner']==contract['world_owner'] and permissions['definer'],(signature,permissions)
                assert 'search_path=""' in permissions['config'] and permissions['grants']==expected,(signature,permissions)
                assert not permissions['grantable'] and not permissions['unexpected'],(signature,permissions)
            assert db.query("""SELECT count(*) FROM pg_trigger WHERE tgrelid='public.threads_manual_publish_attempts'::regclass
                  AND tgfoid='postona_ai.unconfirmed_manual_keep_v2()'::regprocedure
                  AND tgname='postona_ai_v2_unconfirmed_manual_keep' AND tgenabled='O' AND tgtype=11;""")=='1'
            self.result.setdefault('m7_acl',{})[label]={'functions':self.candidate_count+75,'tables':13,'service_end_permissions':6,'manual_trigger':'PASS'}
        self.result.setdefault("m6_acl", {})[label] = "PASS"
        self.save()
    def install_level(self):
        has_release = any(name.startswith("21_") for name in self.result["product_inputs"])
        with Session(self.socket, PORT, "postgres", self.logs / "manual-contract.log") as db:
            installed = db.query("""SELECT count(*) FROM pg_trigger WHERE
                tgrelid='postona_x_resv.reservations'::regclass
                AND tgname='postona_ai_v2_manual_quota_release' AND tgenabled='O';""")
        assert installed == str(int(has_release)), "requested chain != installed release trigger"
        self.result["quota_contract"] = "21" if has_release else "20"
        return self.result["quota_contract"]

    def test_api(self):
        # Driver is an already installed, reviewed local-only node-pg directory.
        # Only the bus address and module location are in argv. The fixture goes over stdin.
        pg = Path(os.environ["H1_LOCAL_PG"]).resolve(strict=True)
        assert (pg / "pg/package.json").is_file()
        endpoint=str(self.socket / (".s.PGSQL."+PORT))
        env={**base.ENV, "HOME":str(Path.home()),"DENO_DIR":str(Path.home()/"Developer/postona-deno-cache"),
             "DENO_NO_UPDATE_CHECK":"1","PATH":base.ENV["PATH"]+":/opt/homebrew/bin"}
        tests=["deno","run","--cached-only","--no-config","--no-lock","--node-modules-dir=none","--no-prompt",
               "--allow-env","--allow-net=unix:"+endpoint,"--allow-read="+str(self.socket)+","+str(pg.parent),
               "--allow-write="+endpoint, str(self.probe_file),str(self.socket),str(pg/"pg"),self.install_level()]
        # Load only the old PL/pgSQL definitions; no provider or real state.
        import re
        sqlroot=HERE.parents[3]/'supabase'
        old = [next((sqlroot/'migrations').glob('20260919120000_social_mobile_x_oauth_onboarding.sql')),
               next((sqlroot/'candidates/postona_g4_x_oauth_personal_epoch').glob('005_x_connect_lifecycle_t13.sql')),
               next((sqlroot/'candidates/postona_x_oauth_t13_guard').glob('001_x_oauth_t13_guard.sql'))]
        profiles=[]
        for idx,p in enumerate(old):
            match=re.search(r'create (?:or replace )?function public\.complete_social_mobile_x_oauth_connection\(.*?\$\$.*?\$\$;',p.read_text(),re.S|re.I)
            assert match
            if idx==1:
                # The personal and epoch 005 completion bodies are identical. The epoch resolver is different.
                eq=next(p.parent.glob("001_x_oauth_personal_epoch.sql"))
                match=re.search(r'create (?:or replace )?function postona_g4_x_oauth\.require_owner_epoch\(.*?\$\$.*?\$\$;',eq.read_text(),re.S|re.I)
                assert match
            profiles.append(re.sub('^create function','create or replace function',match[0],flags=re.I))
        self.fixture_data["profiles"]=profiles
        report=self.root/"probe.json"
        with report.open("w") as out, (self.logs/"probe.err").open("w") as err:
            code=subprocess.run(tests,input=json.dumps(self.fixture_data),text=True,stdout=out,stderr=err,env=env,timeout=180)
        if code.returncode:
            raise RuntimeError("synthetic assertions failed, see redacted probe")
        result=json.loads(report.read_text())
        assert result["status"]=="PASS" and result["external"]==0
        self.result["manual"]=result
        self.save()

        people = [self.fixture_data, *(self.fixture_data[k] for k in self.probe_actors)]
        ids = ",".join(lit(person["user"]) + "::uuid" for person in people)
        with Session(self.socket, previous.m4.harness.PORT, "postgres", self.logs / "rig-cleanup.log") as db:
            for schema in ("postona_x_resv", "postona_threads_resv"):
                db.query(f"DELETE FROM {schema}.reservations WHERE user_id IN ({ids});")
                db.query(f"DELETE FROM {schema}.audit WHERE user_id IN ({ids});")
            db.query(f"DELETE FROM postona_x_resv.approval_candidates WHERE user_id IN ({ids});")
            db.query(f"DELETE FROM postona_x_resv.notifications WHERE user_id IN ({ids});")
            db.query(f"DELETE FROM postona_x_resv.batches WHERE user_id IN ({ids});")
            # Exercise the existing purge with the synthetic evidence clock past retention.
            db.query("UPDATE postona_ai.unconfirmed_posts_v2 SET expires_at=clock_timestamp()-interval '1s';")
            db.query("SELECT postona_ai.unconfirmed_purge_v2(1000);")
            db.query("DROP ROLE h1_m6_refresh;")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch", required=True, type=Path)
    opts = parser.parse_args()
    scratch = opts.scratch.resolve()
    record_root = Path.home() / "Developer" / "postona-pg17-runs"
    assert scratch.is_relative_to(record_root) and scratch != record_root
    scratch.mkdir(mode=0o700, parents=True, exist_ok=True)
    previous.m4.harness.RUNS = scratch / "runs"
    now = datetime.datetime.now(ZoneInfo("Asia/Tokyo"))
    assert 10 <= now.hour * 60 + now.minute < 1430
    active = sum((p / "data/postmaster.pid").exists() for p in (scratch / "runs").glob("run-*"))
    assert active == 0, "one local rig cluster at a time"
    import stat
    assert sum(stat.S_ISSOCK(sock.stat().st_mode) for sock in Path("/private/tmp").glob("pgh-*/.s.PGSQL.5432")) < 2
    expect = scratch / "expected-acl-m8-full.json"
    write_expectation(previous.EXPECT, expect)
    if (previous.CORE / "21_m9_manual_quota_release.sql").exists():
        sys.path.insert(0, str(HERE.parents[1] / "m9/manual-quota"))
        from contract import extend_acl
        extend_acl(expect)
    args = SimpleNamespace(expect=expect,
        concurrency=None, prereq_files=[], catalog_audit=previous.CORE/"tests/concurrency/acl.py",
        bootstrap_sql=None, prereq_role=None, concurrency_arg=[], mutation_spec=None,
        world_manifest=previous.m4.MANIFEST, world_reference=None, world_only=False, cleanup=True)
    sys.exit(Manual(args, [], [], [], {}).execute())
