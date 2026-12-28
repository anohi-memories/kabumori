"""H1 regression harness. Sequential, throwaway local worlds only."""
import datetime
import subprocess
import time
import importlib.util
import json
import os
from pathlib import Path
import stat
import sys
from types import SimpleNamespace
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent))
from legacy import run_original
from contract import extend_acl

HERE = Path(__file__).resolve().parent
repo = HERE.parents[3]
m8 = HERE.parents[1] / "m8/x-manual"
spec = importlib.util.spec_from_file_location("m8", m8 / "verify.py")
m = importlib.util.module_from_spec(spec)
sys.modules['m8'] = m
spec.loader.exec_module(m)
core = m.previous.CORE
harness = m.previous.m4.harness
world = m.previous.m4.world
port = m.PORT
assert sys.flags.isolated and __debug__


import hashlib
import re
from subprocess import CalledProcessError
from m8 import Session, lit
from slots import init_slots

owner = world.OWNER
PORT = port


def run_args(expect):
    return SimpleNamespace(
        expect=expect, concurrency=None, prereq_files=[],
        catalog_audit=core / "tests/concurrency/acl.py",
        bootstrap_sql=None, prereq_role=None, concurrency_arg=[], mutation_spec=None,
        world_manifest=m.previous.m4.MANIFEST, world_reference=None, world_only=False, cleanup=True)


def start_world(folder):
    # Wait for spare capacity. Never kill an unrelated process or adopt an old socket.
    deadline = time.monotonic() + 600
    while True:
        now = datetime.datetime.now(ZoneInfo("Asia/Tokyo"))
        assert 10 <= now.hour * 60 + now.minute < 1430, "maintenance window"
        sockets = Path(os.path.realpath("/tmp")).glob("pgh-*/.s.PGSQL.5432")
        if sum(stat.S_ISSOCK(p.stat().st_mode) for p in sockets if p.exists()) < 2:
            break
        if time.monotonic() > deadline:
            raise TimeoutError("Other local slots are busy")
        time.sleep(4)
    folder.mkdir(mode=0o700)
    harness.RUNS = folder / "runs"


class Slots(m.Manual):
    fixture_additional = m.Manual.fixture_additional + ("h1", "adapt")
    probe_actors = m.Manual.probe_actors + ("h1", "adapt")
    probe_file = HERE / "probe.ts"

    def setup(self):
        # Historic worlds run the old proofs once at their actual SQL boundaries.
        m.base.LocalRig.setup(self)

    def psql(self, name, *args, **kw):
        if name.startswith("up-13_"):
            self.stage("reader-original-on-12", self.at_twelve)
        if name.startswith("up-20_"):
            self.install_controls()
        if name.startswith("up-21_"):
            self.stage("pinned-four", self.bad_dependencies)
        return super().psql(name, *args, **kw)

    def bad_dependencies(self):
        original = (core / '21_m9_manual_quota_release.sql').read_text()
        for i, h in enumerate(re.findall(r"'([0-9a-f]{32})'", original)):
            assert original.count(h) == 1
            key = 'wrong-predecessor-' + str(i)
            sql = self.root / (key + '.sql')
            sql.write_text(original.replace(h, '0'*32).split('END $$;', 1)[0] + "END $$;\nROLLBACK;")
            try:
                super().psql(key, '-f', sql, role=owner)
                raise AssertionError('guard-not-enforced')
            except CalledProcessError:
                assert 'M9_PREDECESSOR_MISMATCH' in (self.logs / (key + '.log')).read_text()
            self.result.setdefault("pins", {})[key] = 'REJECTED'
        assert len(self.result['pins']) == 4
        self.save()

    def at_twelve(self):
        reader = repo / 'docs/postona/m4/readers'
        path = self.root / "12-original.sql"
        path.write_text((reader / 'fixture.sql').read_text() + '\n' + (reader / 'functional.sql').read_text())
        self.psql('12-original', '-f', path, role='postgres')
        state = "PASS"
        self.result.setdefault('prior_on_original', {})['12'] = state
        self.save()

    def audit(self, label):
        super().audit(label)
        with Session(self.socket, port, 'postgres', self.logs / (label + '-m9.log')) as db:
            assert db.query("""SELECT count(*) FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
            WHERE tgrelid='postona_x_resv.reservations'::regclass AND tgname='postona_ai_v2_manual_quota_release'
            AND tgenabled='O' AND tgtype=17 AND NOT tgisinternal AND tgfoid='postona_ai.x_manual_quota_release_v2()'::regprocedure
            AND tgattr::text=(select attnum::text from pg_attribute where attrelid=tgrelid and attname='status')
            AND NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','postona_resv_api','postona_resv_worker')
                AND has_function_privilege(r.oid,p.oid,'execute'));""") == '1'
            self.result.setdefault("m9_acl", {})[label] = 'PASS'
            self.save()

    def db(self, label, role='postgres'):
        return Session(self.socket, port, role, self.logs / (label + '.log'))

    def regressions_at_head(self):
        # pg_temp helpers and psql variables are local to each file's connection.
        reader = repo / "docs/postona/m4/readers"
        tests = [
            ("07-current", [HERE / "sql/07-current.sql"]),
            ("12-current", [reader / "fixture.sql", HERE / "sql/12-current.sql"]),
            ("17-service", [repo / "docs/postona/m7/service-end-probe.sql"]),
            ("18-lifecycle", [repo / "docs/postona/m7/legacy-deletion-guard-probe.sql"]),
        ]
        person = self.fixture_data["adapt"]
        for name, files in tests:
            path = self.root / (name + ".sql")
            path.write_text("\n".join(p.read_text() for p in files))
            assert "ROLLBACK;" in path.read_text()
            options = []
            if name == "07-current":
                for var, key in [("actor", "user"), ("sid", "session"), ("workspace", "brand"), ("account", "x")]:
                    options.extend(["-v", var + "=" + person[key]])
            self.psql(name, *options, "-f", path, role="postgres")
            self.result.setdefault("regressions", {})[name] = "PASS"
            self.save()

    def reader_race(self):
        # Run the existing writer/readers under the same one-second statement budget.
        path = repo / 'docs/postona/m4/readers/concurrency.py'
        try:
            self.command('reader-race', [sys.executable, '-B', '-I', path, self.socket, port, self.logs], timeout=110)
            state = 'PASS'
        except CalledProcessError:
            state = 'FAIL'
        self.result['reader_race'] = state
        assert state == 'PASS'
        # Only remove the standalone SQL12 actor's synthetic drafts in this test
        # cluster. Otherwise the G3 rollback guard (correctly) requires a row count.
        with self.db("reader-teardown") as db:
            rid = lit(re.search("^u='([^']+)'", path.read_text(), re.M)[1]) + '::uuid'
            assert db.query(f"SELECT count(*) FROM postona_ai.unconfirmed_posts_v2;") == "0"
            for schema in ['postona_x_resv', 'postona_threads_resv']:
                db.query(f"DELETE FROM {schema}.reservations WHERE user_id={rid};")
                db.query(f"DELETE FROM {schema}.audit WHERE user_id={rid};")
            db.query(f"DELETE FROM postona_x_resv.batches WHERE user_id={rid};")
        self.save()

    def test_api(self):
        self.stage("sql-regressions", self.regressions_at_head)
        self.stage("slots", lambda:init_slots(self))
        super().test_api()
        self.stage("reader-race", self.reader_race)


def run_full(folder, through):
    start_world(folder)
    # Make a private input set for this version. Use the original checked-in worlds
    # and data fixtures; never rename active candidates in the working checkout.
    chain = folder / "chain"
    (chain / "down").mkdir(parents=True)
    for number in range(1, through + 1):
        for lane in ("", "down"):
            path,  = (core / lane).glob(f"{number:02d}_*.sql")
            (chain / lane / path.name).write_bytes(path.read_bytes())
    m.previous.m4.CORE = chain
    expected = folder / "expected.json"
    m.write_expectation(m.previous.EXPECT, expected)
    if through == 20:
        cls = m.Manual
    else:
        cls = Slots
        extend_acl(expected)
    cls.candidate_count = through
    return cls(run_args(expected), [], [], [], {}).execute()

def main():
    if len(sys.argv) != 2:
        raise SystemExit("invoke through offline.sh")
    scratch = Path(sys.argv[1]).resolve()
    assert scratch.is_relative_to(Path.home() / "Developer" / "postona-pg17-runs")
    assert scratch != Path.home() / "Developer" / "postona-pg17-runs"
    scratch.mkdir(mode=0o700, parents=True)
    assert (Path(os.environ["H1_LOCAL_PG"]) / "pg/package.json").is_file()
    # Type checking also runs behind the OS network filter.
    subprocess.run(["deno", "check", "--cached-only", "--no-config", "--no-lock",
                    "--node-modules-dir=none", HERE / "probe.ts", m8 / "probe.ts"], check=True)
    index = {}
    for n in [7, 20, 21]:
        lane = f"sql{n:02d}"
        folder = scratch / lane
        if n == 7:
            start_world(folder)
            rc = run_original(harness, world, core, run_args(None))
        else:
            rc = run_full(folder, n)
        result,  = (folder / "runs").glob("run-*/RESULT.json")
        data = json.loads(result.read_text())
        index[lane] = dict(path=str(result.relative_to(scratch)),
                         sha256=hashlib.sha256(result.read_bytes()).hexdigest(),
                         state=data["state"])
        (scratch / "summary.json").write_text(json.dumps(index, indent=2) + "\n")
        if rc or data["state"] != "PASS" or not all(data["cleanup"].values()):
            raise SystemExit(f"{lane}: failed. See the local RESULT")
        if n != 7:
            assert data["quota_contract"] == str(n)
            expected_check = "missing-slot-deltas-1-1" if n == 20 else "missing-slot-deltas-0-0"
            assert sum(item.endswith(expected_check) for item in data["manual"]["checks"]) == 1
        if n == 21:
            assert all(v == "PASS" for v in data["regressions"].values())
            assert len(data["pins"]) == 4 and len(data["B8"]) == 5
            assert data["prior_on_original"]["12"] == data["reader_race"] == "PASS"
            assert len(data["B2"]) == 22 and data["manual"]["external"] == 0
            assert [5, 4, 5] in data["ui_12"].values()
            assert all(data[tag] == "PASS" for tag in ("B5", "B7-ai", "B7-threads"))
            assert (result.parent / "baseline.diff").stat().st_size == 0
            assert (result.parent / "g3-baseline.diff").stat().st_size == 0
    print("H1_ALL_PASS", scratch.name)


if __name__ == "__main__":
    main()
