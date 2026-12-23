"""H1's authorized loopback rig, using the reviewed disposable M4 harness."""
import argparse
import datetime
import importlib.util
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import time
from types import SimpleNamespace
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
spec = importlib.util.spec_from_file_location("m4_harness", HERE.parent / "integration/run.py")
previous = importlib.util.module_from_spec(spec)
spec.loader.exec_module(previous)
from run import ENV
from acl import lit
from session import Session

PORT = 18781


def listeners():
    return subprocess.run(["/usr/sbin/lsof", "-nP", f"-iTCP:{PORT}", "-sTCP:LISTEN"],
                          capture_output=True, text=True).stdout


class LocalRig(previous.M4Integration):
    candidate_count = 13
    fixture_other = False

    def audit(self, label):
        try:
            super().audit(label)
        except Exception:
            # Keep the strict reviewed H3 contract. The fixed H2 source is
            # known to lack lock_timeout=3s on due_runs_v2 (design 35 §2.3).
            report = json.loads((self.root / (label + ".json")).read_text())
            assert report["errors"] == ["due_runs_v2: security mode/search_path/lock_timeout"], report["errors"]
            assert not report["unresolved"]
            self.result.setdefault("strict_acl_failures", {})[label] = report["errors"]
            self.save()
            print(f"STRICT_ACL_FAIL {label}: {report['errors']}", flush=True)

    def execute_contract(self):
        super().execute_contract()
        # Complete the local UI exercise and rollback even when the one known
        # fixed-head mismatch occurs, but do not certify the strict ACL.
        if self.result.get("strict_acl_failures"):
            raise RuntimeError("Strict ACL contract failed; see strict_acl_failures")

    def test_api(self):
        assert not listeners(), "local rig port is already in use"
        endpoint = str(self.socket / (".s.PGSQL." + previous.harness.PORT))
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
        with Session(self.socket, previous.harness.PORT, "postgres", self.logs / "rig-cleanup.log") as db:
            for schema in ("postona_x_resv", "postona_threads_resv"):
                db.query(f"DELETE FROM {schema}.reservations WHERE user_id={user};")
                db.query(f"DELETE FROM {schema}.audit WHERE user_id={user};")
            db.query(f"DELETE FROM postona_x_resv.approval_candidates WHERE user_id={user};")
            db.query(f"DELETE FROM postona_x_resv.notifications WHERE user_id={user};")
            db.query(f"DELETE FROM postona_x_resv.batches WHERE user_id={user};")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch", required=True, type=Path)
    opts = parser.parse_args()
    scratch = opts.scratch.resolve()
    assert scratch.is_relative_to(Path("/private/tmp")) and scratch != Path("/private/tmp")
    scratch.mkdir(mode=0o700, parents=True, exist_ok=True)
    previous.harness.RUNS = scratch / "runs"
    now = datetime.datetime.now(ZoneInfo("Asia/Tokyo"))
    assert 10 <= now.hour * 60 + now.minute < 1430
    active = sum(stat.S_ISSOCK(f.stat().st_mode) for p in Path("/private/tmp").glob("pgh-*")
                 for f in p.glob(".s.PGSQL.*") if f.exists())
    assert active < 2, "two active disposable clusters"
    args = SimpleNamespace(expect=previous.CORE / "tests/expected-acl-m5-integrated.json",
        concurrency=None, prereq_files=[], catalog_audit=previous.CORE/"tests/concurrency/acl.py",
        bootstrap_sql=None, prereq_role=None, concurrency_arg=[], mutation_spec=None,
        world_manifest=previous.MANIFEST, world_reference=None, world_only=False, cleanup=True)
    sys.exit(LocalRig(args, [], [], [], {}).execute())
