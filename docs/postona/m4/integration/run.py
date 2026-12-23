"""M4 local-only, real SQL + synthetic API/lane integration.

Run from the integrated checkout with --scratch /private/tmp/<unique-dir>.
The pinned H3 prerequisite manifest and reviewed G3 rollout are used
unchanged. No TCP listener, external service, environment secret or managed
database is required.
"""
import argparse
import datetime
import difflib
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
from types import SimpleNamespace
from uuid import uuid4
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[4]
CANDIDATES = REPO / "supabase/candidates"
CORE = CANDIDATES / "postona_ai_v2"
sys.path[:0] = [str(REPO / "tools/postona-pg17"),
               str(CORE / "tests/concurrency"),
               str(REPO / "tools/postona-pg17/concurrency")]
import run as harness
from run import Run, ENV, world
import fixture
import m2f_fixture as g4
from session import Session
from acl import lit

# Only the reviewed W-FULL-M3 manifest contains the real authority
# prerequisites and the G3 install rows in the required order.
MANIFEST = CORE / "world/W-FULL-M3.tsv"
EXPECT = CORE / "tests/expected-acl-m4-integrated.json"
PROBE = REPO / "supabase/functions/_shared/postona_autopilot/m4_integration.ts"


class M4Integration(Run):
    candidate_count = 12
    fixture_other = True
    fixture_additional = ()

    def rollout(self, mode):
        env = {**ENV, "G3RO_PGHOST": str(self.socket), "G3RO_PGPORT": harness.PORT,
               "G3RO_DB": "postgres", "G3RO_OWNER": world.OWNER, "G3RO_DB_ATTESTATION": self.attestation}
        with (self.logs / ("rollout-" + mode + ".log")).open("w") as output:
            subprocess.run(["/bin/bash", str(CANDIDATES / "postona_reservations_rollout/rollout.sh"), mode],
                           env=env, stdout=output, stderr=subprocess.STDOUT, check=True, timeout=150)

    def setup(self):
        # The test actors have only their usual fixture role membership.
        # Seed identity, active service, credential fixture and plan; settings
        # and consent are deliberately created later through the API.
        with Session(self.socket, harness.PORT, "postgres", self.logs / "actors.log") as admin:
            fixture.install_actors(admin)
            def seed(label):
                user, session = str(uuid4()), str(uuid4())
                with Session(self.socket, harness.PORT, world.OWNER, self.logs / (label + "-owner.log")) as owner:
                    brand, x, threads = g4.seed_identity(owner, user, session)
                with Session(self.socket, harness.PORT, fixture.PERSON, self.logs / (label + "-person.log")) as person:
                    person.query(fixture.claims(user, session))
                    # Retain a separate service so the real G5 saga has the
                    # social_only deletion scope used by the H3 tests.
                    assert person.query("SELECT public.start_kabumori_service()->>'status';") == "active"
                    assert person.query("SELECT public.start_x_autopost_service()->>'status';") == "active"
                with Session(self.socket, harness.PORT, world.OWNER, self.logs / (label + "-accounts.log")) as owner:
                    generation = g4.seed_providers(owner, user, session, brand, x, threads)
                    assert generation["x_verified"] and generation["threads_verified"]
                admin.query(f"INSERT INTO postona_ai.plans_v2 VALUES ({lit(user)}::uuid,true,true,50);")
                admin.query(f"UPDATE public.x_account_refresh_state_v2 SET access_expires_at=now()+interval '2 hours' WHERE social_account_id={lit(x)};")
                return {"user": user, "brand": brand, "session": session, "x": x, "threads": threads}
            primary = seed("primary")
            if self.fixture_other:
                primary["other"] = seed("other")
            for label in self.fixture_additional:
                primary[label] = seed(label)
        self.fixture_data = primary

    def test_api(self):
        socket = str(self.socket / (".s.PGSQL." + harness.PORT))
        cmd = ["deno", "run", "--cached-only", "--no-lock", "--no-config", "--node-modules-dir=none",
               "--allow-net=unix:" + socket, "--allow-read=" + str(self.socket), "--allow-write=" + socket,
               str(PROBE), str(self.socket), harness.PORT, json.dumps(self.fixture_data)]
        env = {**ENV, "PATH": ENV["PATH"] + ":/opt/homebrew/bin", "HOME": os.environ["HOME"]}
        with (self.logs / "integration.log").open("w") as output:
            subprocess.run(cmd, env=env, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                           check=True, timeout=240)
        assert "M4_INTEGRATION_PASS" in (self.logs / "integration.log").read_text()

    def prepare_world_extras(self):
        """Optional pinned prerequisites of a later integration."""

    def execute_contract(self):
        _, steps = world.prepare(self, MANIFEST)
        assert len(steps) == 81
        self.attestation = 'g3ro-throwaway-' + uuid4().hex
        self.psql("identity", "-c", f"""
CREATE ROLE {world.OWNER} LOGIN NOSUPERUSER NOCREATEDB CREATEROLE;
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE authenticator NOLOGIN;
GRANT anon, authenticated, service_role TO {world.OWNER};
ALTER DATABASE postgres OWNER TO {world.OWNER};
ALTER DATABASE postgres SET g3ro.throwaway_attestation = '{self.attestation}';
""")
        def stage_world(step):
            self.stage("world-" + step["step"], lambda: self.psql("world-" + step["step"], "-f", step["staged"],
                role=world.OWNER if step["identity"] == "owner" else "postgres"))
            step["status"] = "PASS"
            self.save()
        for step in steps[:60]:
            stage_world(step)
        self.prepare_world_extras()
        self.stage("g3-baseline", lambda: self.snapshot("g3-before"))
        rollout = CANDIDATES / "postona_reservations_rollout/MANIFEST.tsv"
        install = [line.split("\t") for line in rollout.read_text().splitlines() if line.startswith("install\t")]
        assert len(install) == 17
        for step, (_, _, rel, digest) in zip(steps[60:77], install):
            assert step["source"].split(":")[-1].endswith(rel)
            assert hashlib.sha256((CANDIDATES / rel).read_bytes()).hexdigest() == digest
            step["actual_sha256"] = digest
        self.stage("rollout-install", lambda: self.rollout("install"))
        for step in steps[60:77]:
            step["status"] = "PASS_ROLLOUT"
        for step in steps[77:]:
            stage_world(step)
        self.stage("baseline", lambda: self.snapshot("baseline"))
        up = sorted(CORE.glob("[0-9][0-9]_*.sql"))
        down = sorted((CORE / "down").glob("[0-9][0-9]_*.sql"), reverse=True)
        assert len(up) == len(down) == self.candidate_count
        self.result["product_inputs"] = {str(p.relative_to(CORE)): hashlib.sha256(p.read_bytes()).hexdigest() for p in up + down}
        for p in up:
            self.stage("up-" + p.name, lambda p=p: self.psql("up-" + p.name, "-f", p, role=world.OWNER))
        self.stage("acl-before", lambda: self.audit("audit"))
        self.stage("fixture", self.setup)
        self.stage("api-lanes", self.test_api)
        with Session(self.socket, harness.PORT, "postgres", self.logs / "cleanup-actors.log") as admin:
            fixture.cleanup_actors(admin)
        self.stage("acl-after", lambda: self.audit("audit-after-tests"))
        for p in down:
            self.stage("down-" + p.name, lambda p=p: self.psql("down-" + p.name, "-f", p, role=world.OWNER))
        self.snapshot("after-down")
        self.stage("v2-diff", self.compare)
        for name in ("002_x_service_end_saga_stop_rollback.sql", "001_x_publish_entitlement_guard_rollback.sql"):
            p = CANDIDATES / "postona_x_publish_entitlement" / name
            self.stage("down-" + name, lambda p=p: self.psql("down-" + p.name, "-f", p, role=world.OWNER))
        self.stage("g4-reader-down", lambda: self.psql("g4-reader-down", "-f",
            CANDIDATES / "postona_g4_credential_verdict/003_x_send_credential_read_rollback.sql", role=world.OWNER))
        self.psql("restore-role-options", "-c", f"GRANT postona_resv_api,postona_resv_worker TO {world.OWNER} WITH SET FALSE, INHERIT FALSE;")
        self.stage("rollout-down", lambda: self.rollout("rollback"))
        self.snapshot("g3-after")
        changes = []
        for suffix in ("schema.sql", "roles.sql", "databases.txt"):
            a, b = self.root / ("g3-before-" + suffix), self.root / ("g3-after-" + suffix)
            changes.extend(difflib.unified_diff(a.read_text().splitlines(True), b.read_text().splitlines(True)))
        (self.root / "g3-baseline.diff").write_text("".join(changes))
        assert not changes, "G3 rollback differs"


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch", required=True, type=Path)
    opts = parser.parse_args()
    scratch = opts.scratch.resolve()
    assert scratch.is_relative_to(Path("/private/tmp")) and scratch != Path("/private/tmp")
    scratch.mkdir(mode=0o700, parents=True, exist_ok=True)
    harness.RUNS = scratch / "runs"
    now = datetime.datetime.now(ZoneInfo("Asia/Tokyo"))
    assert 10 <= now.hour * 60 + now.minute < 1430, "JST maintenance window"
    active = sum(stat.S_ISSOCK(f.stat().st_mode) for p in Path("/private/tmp").glob("pgh-*")
                 for f in p.glob(".s.PGSQL.*") if f.exists())
    assert active < 4, "four disposable clusters already active"
    args = SimpleNamespace(expect=EXPECT, concurrency=None, prereq_files=[], catalog_audit=CORE/"tests/concurrency/acl.py",
        bootstrap_sql=None, prereq_role=None, concurrency_arg=[], mutation_spec=None, world_manifest=MANIFEST,
        world_reference=None, world_only=False, cleanup=True)
    sys.exit(M4Integration(args, [], [], [], {}).execute())
