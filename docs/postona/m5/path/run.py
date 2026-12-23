"""M5 real full-world candidate path, with only synthetic provider transports."""
import argparse
import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
spec = importlib.util.spec_from_file_location("m4_harness", HERE.parent.parent / "m4/integration/run.py")
m4 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m4)
from acl import lit
from session import Session

CORE = m4.CORE
EXPECT = CORE / "tests/expected-acl-m5-full.json"
LEDGER = {
    "20261010050613_ai_provider_budget_ledger.sql": "680aeb3f2e540b184476b0c1e3534d8586b4857ec29856e40793ed44eff35737",
    "20261017120000_ai_consumer_call_store.sql": "83348599d46324e797032ee77c3ef4b074b61ab7cfc5aae4cf6675b9e8d75072",
    "20261017150000_ai_ledger_user_erasure.sql": "a9ecd9828cf5e8bd8a3863381e29a9de1c0911dab0dd544cd9cd93e3a9c82166",
}
PROBE = HERE / "probe.ts"


class M5Path(m4.M4Integration):
    candidate_count = 14
    fixture_other = False
    fixture_additional = ("stop", "aiLost", "threadsLost")

    def prepare_world_extras(self):
        paths = [REPO / "supabase/migrations" / name for name in LEDGER]
        actual = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}
        assert actual == LEDGER, "pinned common ledger differs"
        self.result["ledger_inputs"] = actual
        self.save()
        self.stage("common-ledger", lambda: self.apply("common-ledger", paths, login=m4.world.OWNER))

    def audit(self, label):
        super().audit(label)
        # Design 35 §3.4: daily can use four claim-bound wrappers, never
        # the common tables/schemas/RPCs or either inner function.
        with Session(self.socket, m4.harness.PORT, "postgres", self.logs / (label + "-ledger.log")) as db:
            denied = db.query("""SELECT count(*) FROM pg_namespace n
                WHERE n.nspname IN ('ai_ledger','ai_calls')
                AND (has_schema_privilege('postona_ai_daily_runner',n.oid,'USAGE')
                  OR has_schema_privilege('postona_ai_daily_runner',n.oid,'CREATE'));""")
            assert denied == "0"
            denied = db.query("""SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname IN ('ai_ledger','ai_calls') AND c.relkind IN ('r','p','v','m','f')
              AND (has_table_privilege('postona_ai_daily_runner',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
                OR has_any_column_privilege('postona_ai_daily_runner',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'));""")
            assert denied == "0"
            denied = db.query("""SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                WHERE ((n.nspname='public' AND (p.proname LIKE 'ai_ledger_%' OR p.proname LIKE 'ai_calls_%'))
                OR n.nspname IN ('ai_ledger','ai_calls'))
                AND has_function_privilege('postona_ai_daily_runner',p.oid,'EXECUTE');""")
            assert denied == "0"
            denied = db.query("""SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                WHERE n.nspname='postona_ai' AND p.proname IN ('generation_ai_ledger_internal_v2','generation_ai_authorize_v2')
                  AND (has_function_privilege('service_role',p.oid,'EXECUTE')
                    OR has_function_privilege('postona_ai_daily_runner',p.oid,'EXECUTE'));""")
            assert denied == "0"
        self.result.setdefault("ledger_acl", {})[label] = "PASS"
        self.save()

    def test_api(self):
        socket = str(self.socket / (".s.PGSQL." + m4.harness.PORT))
        cmd = ["deno", "run", "--cached-only", "--no-config", "--no-lock", "--node-modules-dir=none", "--no-prompt",
               "--allow-net=unix:" + socket, "--allow-read=" + str(self.socket), "--allow-write=" + socket,
               str(PROBE), str(self.socket), m4.harness.PORT, json.dumps(self.fixture_data)]
        env = {**m4.ENV, "PATH": m4.ENV["PATH"] + ":/opt/homebrew/bin", "HOME": os.environ["HOME"]}
        with (self.logs / "m5-path.log").open("w") as out:
            subprocess.run(cmd, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                           check=True, timeout=180)
        assert "M5_PATH_PASS" in (self.logs / "m5-path.log").read_text()
        # The real service end must preserve its result-unknown witness.
        # Attempt the original rollback while it exists: only the specific
        # fail-closed code is accepted. Age exactly this synthetic witness,
        # then use the real production purge RPC, before normal rollback.
        try:
            self.psql("evidence-down-guard", "-f", CORE / "down/10_m3a_service_end_down.sql",
                      role=m4.world.OWNER)
        except Exception:
            assert "POSTONA_UNCONFIRMED_EVIDENCE_PRESENT" in (self.logs / "evidence-down-guard.log").read_text()
        else:
            raise AssertionError("rollback accepted with unexpired evidence")
        with Session(self.socket, m4.harness.PORT, "postgres", self.logs / "evidence-cleanup.log") as admin:
            assert admin.query("SELECT count(*) FROM postona_ai.unconfirmed_posts_v2;") == "1"
            assert admin.query("SET ROLE postona_resv_worker; SELECT postona_ai.unconfirmed_purge_v2(1); RESET ROLE;") == "0"
            subject = lit(self.fixture_data["threadsLost"]["user"]) + "::uuid"
            admin.query(f"""UPDATE postona_ai.unconfirmed_posts_v2
                SET recorded_at=clock_timestamp()-interval '91 days', expires_at=clock_timestamp()-interval '1 day'
                WHERE provider='threads' AND origin='ai'
                AND subject_sha256=public.social_mobile_account_deletion_subject({subject});""")
            assert admin.query("SET ROLE postona_resv_worker; SELECT postona_ai.unconfirmed_purge_v2(1); RESET ROLE;") == "1"
            assert admin.query("SELECT count(*) FROM postona_ai.unconfirmed_posts_v2;") == "0"
        self.result["evidence_down_guard"] = "EXPECTED_REFUSAL_THEN_EXPIRED_FIXTURE_PURGED"
        self.save()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch", required=True, type=Path)
    opts = parser.parse_args()
    scratch = opts.scratch.resolve()
    assert scratch.is_relative_to(Path("/private/tmp")) and scratch != Path("/private/tmp")
    now = datetime.datetime.now(ZoneInfo("Asia/Tokyo"))
    assert 10 <= now.hour * 60 + now.minute < 1430, "JST maintenance window"
    m4.harness.RUNS = scratch / "runs"
    active = sum((p / "data/postmaster.pid").exists() for p in (scratch / "runs").glob("run-*"))
    assert active == 0, "one path cluster at a time"
    args = SimpleNamespace(expect=EXPECT, concurrency=None, prereq_files=[], catalog_audit=CORE/"tests/concurrency/acl.py",
        bootstrap_sql=None, prereq_role=None, concurrency_arg=[], mutation_spec=None, world_manifest=m4.MANIFEST,
        world_reference=None, world_only=False, cleanup=True)
    sys.exit(M5Path(args, [], [], [], {}).execute())
