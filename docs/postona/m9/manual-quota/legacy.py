"""Reproduce the SQL 07 actor in W-IR12, independently from the W-FULL trial."""
import csv
import hashlib
import subprocess
from pathlib import Path

# Only W-IR12 step 33 moved on the integrated branch. Use the already-local
# immutable object whose content matches the ORIGINAL manifest, not a new SHA.
THREADS_REV = "122a9e74faf5562ba03a48385cebbe552ee3ae2c"


def run_original(harness, world, candidate, args):
    manifest = candidate / "world/W-IR12.tsv"

    class Manual07(harness.Run):

        def install(self):
            repo = candidate.parents[2]
            with manifest.open() as stream:
                rows = list(csv.DictReader(stream, delimiter="\t"))
            assert [int(row["step"]) for row in rows] == list(range(1, len(rows) + 1))
            assert [r["source"] for r in rows if r["identity"] == "super"] == ["inline:world/grant-reservation-roles.sql"]
            for row in rows:
                kind, src = row["source"].split(":", 1)
                assert row["identity"] in ("owner", "super")
                if row["step"] == "33":
                    assert src == "supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql"
                    kind, src = "pin", THREADS_REV + ":" + src
                if kind == "pin":
                    rev, src = src.split(":", 1)
                    assert len(rev) == 40 and all(c in "0123456789abcdef" for c in rev)
                    blob = world.git(repo, "rev-parse", rev + ":" + src).decode().strip()
                    data = world.git(repo, "cat-file", "blob", blob)
                    assert hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest() == blob
                    row["blob"] = blob
                else:
                    assert kind in ("repo", "inline")
                    base = repo if kind == "repo" else candidate
                    path = (base / src).resolve(strict=True)
                    assert path.is_relative_to(base) and path.suffix == ".sql"
                    data = path.read_bytes()
                assert hashlib.sha256(data).hexdigest() == row["sha256"], row["step"]
                (self.root / (row["step"] + ".sql")).write_bytes(data)

            self.result["world_steps"] = rows
            self.result["step33_pin"] = THREADS_REV
            self.psql("historical-owner", "-c", f"""
                CREATE ROLE {world.OWNER} LOGIN NOSUPERUSER NOCREATEDB CREATEROLE;
                CREATE ROLE anon NOLOGIN;
                CREATE ROLE authenticated NOLOGIN;
                CREATE ROLE service_role NOLOGIN BYPASSRLS;
                CREATE ROLE authenticator NOLOGIN;
                GRANT anon,authenticated,service_role TO {world.OWNER};
                ALTER DATABASE postgres OWNER TO {world.OWNER};""")
            for row in rows:
                key = row["step"]
                try:
                    self.psql("legacy-" + key, "-f", self.root / (key + ".sql"),
                              role=world.OWNER if row["identity"] == "owner" else "postgres")
                except subprocess.CalledProcessError:
                    if Path(row["source"].split(":")[-1]).name != world.OPTIONAL:
                        raise
                    row["status"] = "REFERENCE_TOLERATED_FAILURE"
                else:
                    row["status"] = "PASS"
                self.save()

        def execute_contract(self):
            self.stage("world", self.install)
            self.stage("baseline", lambda:self.snapshot("baseline"))
            self.stage("01-07", lambda:self.apply("up", self.up, login=world.OWNER))
            self.stage("acl", lambda:self.audit("audit"))
            original = next((candidate / "tests/functional").glob("06_manual_quota.sql"))
            self.result["original_07"] = hashlib.sha256(original.read_bytes()).hexdigest()
            self.stage("original-07", lambda:self.psql("original-07", "-f", original, role=world.OWNER))
            assert "M2E_MANUAL_QUOTA_PASS" in (self.logs / "original-07.log").read_text()
            self.stage("07-01", lambda:self.apply("down", self.down, login=world.OWNER))
            self.snapshot("after-down")
            self.stage("compare", self.compare)
            self.result["baseline_diff_bytes"] = (self.root / "baseline.diff").stat().st_size
            self.save()

    args.world_manifest = manifest
    args.expect = candidate.parents[2] / "docs/postona/m3/deletion/expected-acl-ir12.json"
    up = sorted(candidate.glob("0[1-7]_*.sql"))
    down = sorted((candidate / "down").glob("0[1-7]_*.sql"), reverse=True)
    assert len(up) == len(down) == 7
    return Manual07(args, up, down, [], {}).execute()
