"""Run M3b with the pinned W-G4R world, only in a new Unix-socket PG17 cluster."""
import argparse
import datetime
import hashlib
import stat
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
C = REPO / "supabase/candidates/postona_ai_v2"
H = REPO / "tools/postona-pg17"
sys.path.insert(0, str(H))
import run as harness
import world
from run import Run
sys.path.insert(0, str(C / "tests/concurrency"))
# Use the existing synthetic fixture setup, without changing its files.
import fixture
import m2f_fixture as g4
from acl import lit
import uuid

harness.RUNS = Path("/private/tmp/postona-m3b-pg17-runs")
args = SimpleNamespace(expect=None, concurrency=None, prereq_files=[], catalog_audit=None,
    bootstrap_sql=None, prereq_role=None, concurrency_arg=[], mutation_spec=None,
    world_manifest=C / "world/W-G4R.tsv", world_reference=None, world_only=False, cleanup=True)

parser = argparse.ArgumentParser()
parser.add_argument("--mutation", choices=["provider-snapshot", "busy-terminal"])
opts = parser.parse_args()

class Integration(Run):
    def candidate(self):
        original = C / "11_m3b_runtime.sql"
        content = original.read_text()
        self.result["candidate_sha256"] = hashlib.sha256(original.read_bytes()).hexdigest()
        if not opts.mutation:
            self.save()
            return original
        if opts.mutation == "provider-snapshot":
            before = "v_reasons:=v_reasons||jsonb_build_object(v_provider,v_reason);"
            after = "v_reasons:=v_reasons||jsonb_build_object('x',v_reason,'threads',v_reason);"
        else:
            before = """IF v_save->>'code' IN ('CREDENTIAL_BUSY','CREDENTIAL_CHANGED_DURING_SAVE') THEN
          RAISE SQLSTATE 'P2212';"""
            after = """IF v_save->>'code' IN ('CREDENTIAL_BUSY','CREDENTIAL_CHANGED_DURING_SAVE') THEN
          UPDATE postona_ai.generation_claims_v2 SET state='failed',reason_code='CREDENTIAL_BUSY',finished_at=clock_timestamp() WHERE id=p_claim_id;
          RETURN jsonb_build_object('code','CREDENTIAL_BUSY');"""
        assert content.count(before)==1, "mutation anchor must be unique"
        target=self.root / "mutant-11.sql"
        target.write_text(content.replace(before,after))
        self.result["mutation"] = {"name":opts.mutation,"sha256":hashlib.sha256(target.read_bytes()).hexdigest()}
        self.save()
        return target

    def setup(self):
        # All data in this cluster is synthetic. Set explicit separate test LOGINs.
        from session import Session
        with Session(self.socket, harness.PORT, "postgres", self.logs / "setup.log") as db:
            fixture.install_actors(db)
            db.query("CREATE ROLE m3b_refresh LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE; GRANT postona_x_refresh_runner TO m3b_refresh;")
            def seed(label, enable=True):
                user, session = str(uuid.uuid4()), str(uuid.uuid4())
                with Session(self.socket, harness.PORT, fixture.WORLD_OWNER, self.logs / (label+"-owner.log")) as owner:
                    brand, x, threads = g4.seed_identity(owner, user, session)
                with Session(self.socket, harness.PORT, fixture.PERSON, self.logs / (label+"-person.log")) as person:
                    person.query(fixture.claims(user, session))
                    assert person.query("SELECT public.start_x_autopost_service()->>'status';") == "active"
                    with Session(self.socket, harness.PORT, fixture.WORLD_OWNER, self.logs / (label+"-accounts.log")) as owner:
                        generation = g4.seed_providers(owner, user, session, brand, x, threads)
                        assert generation["x_verified"] and generation["threads_verified"]
                    db.query(f"INSERT INTO postona_ai.plans_v2 VALUES ({lit(user)}::uuid,true,true,50);")
                    tm = db.query("SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Tokyo','HH24:MI');")
                    setting = json.dumps({"theme":"synthetic","tone":"plain","frequency":{"perDay":1},"posting_window":{"start":tm,"end":tm}})
                    for provider in ("x","threads"):
                        assert json.loads(person.query(f"SELECT postona_ai.update_settings_with_consent_v2({lit(brand)},{lit(provider)},{lit(setting)}::jsonb,0,repeat('a',64));"))["code"] == "ok"
                        if enable:
                            assert json.loads(person.query(f"SELECT postona_ai.set_enabled_v2({lit(brand)},{lit(provider)},true);"))["code"] == "ok"
                    # Synthetic consent was granted before the scheduled minute.
                    db.query(f"UPDATE postona_ai.consents_v2 SET granted_at=clock_timestamp()-interval '1 day' WHERE user_id={lit(user)}::uuid;")
                return {"user":user,"brand":brand,"session":session,"x":x,"threads":threads}
            primary = seed("primary")
            primary["other"] = seed("other", enable=False)
            primary["parallel"] = seed("parallel", enable=False)
        (self.root / "test-fixture.json").write_text(json.dumps(primary))

    def execute_contract(self):
        self.stage("world", lambda: world.install(self, args.world_manifest))
        self.stage("m2-up", lambda: self.apply("m2-up", sorted(C.glob("0[1-9]_*.sql")), login=world.OWNER))
        self.stage("m3a-up", lambda: self.psql("m3a-up", "-f", C / "10_m3a_service_end.sql", role=world.OWNER))
        self.stage("baseline", lambda: self.snapshot("baseline"))
        self.stage("m3b-up", lambda: self.psql("m3b-up", "-f", self.candidate(), role=world.OWNER))
        self.stage("fixture", self.setup)
        def deno_test():
            fixture_data = json.loads((self.root / "test-fixture.json").read_text())
            socket = str(self.socket / (".s.PGSQL." + harness.PORT))
            cmd = ["/opt/homebrew/bin/deno","run","--cached-only","--no-lock","--no-config","--node-modules-dir=none","--allow-net=unix:"+socket,"--allow-read="+str(self.socket),"--allow-write="+socket,
                   str(HERE / "integration.ts"),str(self.socket),harness.PORT,json.dumps(fixture_data)]
            env = {**harness.ENV, "HOME":str(Path.home()),"DENO_DIR":str(Path.home()/ "Library/Caches/deno")}
            with (self.logs / "integration.log").open("w") as log:
                subprocess.run(cmd, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log, check=True, timeout=120)
        self.stage("integration", deno_test)
        from session import Session
        with Session(self.socket, harness.PORT, "postgres", self.logs / "drop-actors.log") as db:
            fixture.cleanup_actors(db)
            db.query("DROP ROLE m3b_refresh;")
        self.stage("m3b-down", lambda: self.psql("m3b-down", "-f", C/"down/11_m3b_runtime_down.sql", role=world.OWNER))
        self.stage("after-down", lambda: self.snapshot("after-down"))
        self.stage("compare", self.compare)

if __name__ == "__main__":
    jst = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))
    if (jst.hour == 23 and jst.minute >= 50) or (jst.hour == 0 and jst.minute < 10):
        raise SystemExit("Do not start in the JST maintenance window.")
    active = sum(stat.S_ISSOCK(f.stat().st_mode) for p in Path("/private/tmp").glob("pgh-*") for f in p.glob(".s.PGSQL.*") if f.exists())
    if active >= 4:
        raise SystemExit("Four disposable PostgreSQL sockets already active.")
    sys.path.insert(0,str(H / "concurrency"))
    sys.exit(Integration(args,[],[],[],{}).execute())
