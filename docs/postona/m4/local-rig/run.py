"""H1 authorized loopback rig: M6, real API and synthetic provider transports."""
import argparse
import datetime
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from types import SimpleNamespace
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
spec = importlib.util.spec_from_file_location("m5_path_harness", HERE.parents[1] / "m5/path/run.py")
previous = importlib.util.module_from_spec(spec)
spec.loader.exec_module(previous)
from run import ENV
from acl import lit
from session import Session
from m6_acl import write_expectation, verify_refresh_acl

PORT = 18781


def listeners():
    return subprocess.run(["/usr/sbin/lsof", "-nP", f"-iTCP:{PORT}", "-sTCP:LISTEN"],
                          capture_output=True, text=True).stdout


class LocalRig(previous.M5Path):
    candidate_count = 15
    fixture_other = False
    fixture_additional = ()

    def audit(self, label):
        super().audit(label)
        with Session(self.socket, previous.m4.harness.PORT, "postgres", self.logs / (label + "-m6.log")) as db:
            verify_refresh_acl(db, json.loads(self.args.expect.read_text()))
        self.result.setdefault("m6_acl", {})[label] = "PASS"
        self.save()

    def setup(self):
        super().setup()
        port = previous.m4.harness.PORT
        with Session(self.socket, port, "postgres", self.logs / "rig-refresh-role.log") as admin:
            admin.query("CREATE ROLE h1_m6_refresh LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE; GRANT postona_threads_refresh_runner TO h1_m6_refresh WITH INHERIT FALSE,SET TRUE;")
        account = lit(self.fixture_data["threads"])
        with Session(self.socket, port, previous.m4.world.OWNER, self.logs / "rig-refresh-fixture.log") as owner:
            # A consumed synthetic state and coherent original binding: no actual OAuth exchange.
            owner.query(f"""BEGIN;
              INSERT INTO public.social_account_oauth_states(id,social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at)
                SELECT oauth_state_id,social_account_id,brand_id,md5(oauth_state_id::text)||md5(oauth_state_id::text),bound_by,now()
                FROM postona_threads_binding.bindings WHERE social_account_id={account};
              INSERT INTO postona_threads_binding.state_generations(oauth_state_id,initiated_by,brand_id,social_account_id,lifecycle_version,attested_at)
                SELECT oauth_state_id,bound_by,brand_id,social_account_id,lifecycle_version,now()
                FROM postona_threads_binding.bindings WHERE social_account_id={account};
              UPDATE public.social_accounts SET verified_at=clock_timestamp()-interval '3 days' WHERE id={account};
              UPDATE public.threads_account_credential_custody SET recorded_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()+interval '6 days' WHERE social_account_id={account};
              COMMIT;""")

    def test_api(self):
        assert not listeners(), "local rig port is already in use"
        endpoint = str(self.socket / (".s.PGSQL." + previous.m4.harness.PORT))
        env = {**ENV, "PATH": ENV["PATH"] + ":/opt/homebrew/bin", "HOME": os.environ["HOME"]}
        command = ["deno", "run", "--cached-only", "--no-config", "--no-lock", "--node-modules-dir=none",
                   f"--allow-net=127.0.0.1:{PORT},unix:{endpoint}",
                   "--allow-read=" + str(self.socket), "--allow-write=" + endpoint,
                   str(HERE / "server.ts"), str(self.socket), json.dumps(self.fixture_data)]
        log = self.logs / "rig-http.log"
        with log.open("w") as output:
            process = subprocess.Popen(command, env=env, stdout=output, stderr=subprocess.STDOUT)
            try:
                deadline = time.monotonic() + 30
                while "RIG_READY" not in log.read_text():
                    if process.poll() is not None or time.monotonic() > deadline:
                        raise RuntimeError("rig HTTP not ready")
                    time.sleep(0.2)
                seen = listeners()
                (self.root / "listener-start.txt").write_text(seen)
                lines = [line for line in seen.splitlines()[1:] if line.strip()]
                assert lines and all(f"127.0.0.1:{PORT} (LISTEN)" in line and str(process.pid) in line for line in lines), seen
                print(f"RIG_READY root={self.root} pid={process.pid}", flush=True)
                # The QA app's stop control shuts down the Deno server.
                # The operator may also create this run's stop marker.
                deadline = time.monotonic() + 900
                while process.poll() is None:
                    if (self.root / "stop-server").exists() or time.monotonic() > deadline:
                        process.terminate()
                        break
                    time.sleep(0.5)
                process.wait(timeout=15)
            finally:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=15)
                remaining = listeners()
                (self.root / "listener-after.txt").write_text(remaining)
                assert not remaining, remaining
        # Preserve final DB evidence, then remove only the rig identity's own
        # synthetic reservation rows before the reviewed rollback runs.
        user = lit(self.fixture_data["user"]) + "::uuid"
        self.psql("final-db", "-At", "-c", f"""SELECT jsonb_build_object(
          'settings',(SELECT coalesce(jsonb_agg(jsonb_build_object('provider',provider,'enabled',enabled,'version',settings_version)),'[]') FROM postona_ai.settings_v2 WHERE user_id={user}),
          'x',(SELECT coalesce(jsonb_agg(status),'[]') FROM postona_x_resv.reservations WHERE user_id={user}),
          'threads',(SELECT coalesce(jsonb_agg(status),'[]') FROM postona_threads_resv.reservations WHERE user_id={user}));""",
          stdout=self.root / "final-db.json")
        with Session(self.socket, previous.m4.harness.PORT, "postgres", self.logs / "rig-cleanup.log") as db:
            for schema in ("postona_x_resv", "postona_threads_resv"):
                db.query(f"DELETE FROM {schema}.reservations WHERE user_id={user};")
                db.query(f"DELETE FROM {schema}.audit WHERE user_id={user};")
            db.query(f"DELETE FROM postona_x_resv.approval_candidates WHERE user_id={user};")
            db.query(f"DELETE FROM postona_x_resv.notifications WHERE user_id={user};")
            db.query(f"DELETE FROM postona_x_resv.batches WHERE user_id={user};")
            db.query("DROP ROLE h1_m6_refresh;")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch", required=True, type=Path)
    opts = parser.parse_args()
    scratch = opts.scratch.resolve()
    record_root = Path.home() / "Developer" / "postona-pg17-runs"
    assert ((scratch.is_relative_to(Path("/private/tmp")) and scratch != Path("/private/tmp"))
            or (scratch.is_relative_to(record_root) and scratch != record_root))
    scratch.mkdir(mode=0o700, parents=True, exist_ok=True)
    previous.m4.harness.RUNS = scratch / "runs"
    now = datetime.datetime.now(ZoneInfo("Asia/Tokyo"))
    assert 10 <= now.hour * 60 + now.minute < 1430
    active = sum((p / "data/postmaster.pid").exists() for p in (scratch / "runs").glob("run-*"))
    assert active == 0, "one local rig cluster at a time"
    expect = scratch / "expected-acl-m6-full.json"
    write_expectation(previous.EXPECT, expect)
    args = SimpleNamespace(expect=expect,
        concurrency=None, prereq_files=[], catalog_audit=previous.CORE/"tests/concurrency/acl.py",
        bootstrap_sql=None, prereq_role=None, concurrency_arg=[], mutation_spec=None,
        world_manifest=previous.m4.MANIFEST, world_reference=None, world_only=False, cleanup=True)
    sys.exit(LocalRig(args, [], [], [], {}).execute())
