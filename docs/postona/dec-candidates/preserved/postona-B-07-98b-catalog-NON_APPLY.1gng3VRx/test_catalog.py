"""Exercise the offline CLI against synthetic B catalog observations."""
from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from check_catalog import AUTH, DAILY, G3, G3_RESULT, MODE, PHASES, SOURCE_IDS, sha256

ROOT = Path(__file__).resolve().parent
ADAPTER = "private.postona_x_daily_g5_lifecycle_v1"
G5_ROLE = "fixture_g5_owner"
G3_ROLE = "fixture_g3_owner"
AUDITOR = "fixture_auditor"
B_ID = sha256(b"synthetic isolated B fixture")
ROLES = ["PUBLIC", "anon", "authenticated", "service_role", "authenticator",
         G3_ROLE, G5_ROLE, AUDITOR, "fixture_claim_login"]


def owner(oid, name):
    return dict(oid=oid, name=name, can_login=False, superuser=False, bypass_rls=False, create_role=False)


def fn(name, args, result, volatility, definer, config, defaults, body, lane, execute=()):
    role, oid = (G3_ROLE, 5001) if lane == "g3" else (G5_ROLE, 5002)
    acl = [dict(grantor=role, grantee=r, privilege="EXECUTE", grantable=False)
           for r in (role, *execute)]
    return dict(signature=f"{name}({args})", owner_oid=oid, result=result,
                arguments_sha256=sha256(f"synthetic argument observation {name}".encode()),
                returns_set=name == G3, language="plpgsql", volatility=volatility,
                security_definer=definer, config=config, defaults=defaults, prosrc_sha256=body,
                acl=acl, effective_execute={r: r in (role, *execute) for r in ROLES},
                dependencies=[dict(direction="requires", object="fixture dependency on " + name,
                                   dependency_type="normal")])


def baseline():
    funcs = {name: [fn(name, *spec, lane="g5")] for name, spec in AUTH.items()}
    funcs[G3] = [fn(G3, "uuid", G3_RESULT, "v", False, ['search_path=""'], None,
                   sha256(b"synthetic claim body checkpoint"), "g3", ("fixture_claim_login",))]
    funcs[DAILY] = []
    return dict(kind=MODE, source_pins=SOURCE_IDS, B_identity=B_ID, observer=AUDITOR,
                catalog=dict(owners={"g3": owner(5001, G3_ROLE), "g5": owner(5002, G5_ROLE)},
                             audited_roles=ROLES, functions=funcs))


def observation(plan, pin, phase, snapshot):
    return dict(kind=MODE, baseline_sha256=pin, phase=phase, B_identity=B_ID,
                observer=AUDITOR, snapshot_id=snapshot, catalog=deepcopy(plan["catalog"]))


def write_json(path, obj):
    data = (json.dumps(obj, sort_keys=True, indent=2) + "\n").encode()
    path.write_bytes(data)
    return sha256(data)


def fixtures(directory):
    plan = baseline()
    pin = write_json(directory / "baseline.json", plan)
    before = observation(plan, pin, PHASES[0], "fixture_snapshot_1")
    after = observation(plan, pin, PHASES[1], "fixture_snapshot_2")
    after["catalog"]["audited_roles"].reverse()
    after["catalog"]["functions"][G3][0]["acl"].reverse()
    write_json(directory / "before.json", before)
    write_json(directory / "after.json", after)
    return pin, before, after


class CatalogCLI(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.pin, self.before, self.after = fixtures(self.root)

    def run_cli(self, expected_code):
        result = subprocess.run(
            [sys.executable, "-B", str(ROOT / "check_catalog.py"),
             "--baseline", str(self.root / "baseline.json"), "--baseline-sha256", self.pin,
             "--before", str(self.root / "before.json"), "--after", str(self.root / "after.json")],
            text=True, capture_output=True, check=False,
        )
        self.assertEqual(result.returncode, expected_code, result.stdout + result.stderr)
        output = json.loads(result.stdout)
        self.assertFalse(output["authorizes_execution"])
        self.assertEqual(output["execution_stages"], [])
        self.assertEqual(output["decision"], "HOLD_NON_APPLY")
        self.assertEqual(output["physical_pg17"], "NOT_RUN")
        return output

    def reject_after(self, message):
        write_json(self.root / "after.json", self.after)
        self.assertIn(message, self.run_cli(1)["reason"])

    def test_same_fixed_catalog_across_checkpoints(self):
        self.assertEqual(self.run_cli(0)["comparison"], "SYNTHETIC_CATALOG_MATCH")

    def test_wrong_signature_or_extra_overload(self):
        with self.subTest("signature"):
            row = self.after["catalog"]["functions"][G3][0]
            row["signature"] = G3 + "(text)"
            self.reject_after("complete signature differs")
        with self.subTest("overload"):
            self.after["catalog"]["functions"][G3].append(deepcopy(row))
            self.reject_after("unexpected overload")

    def test_owner_change_and_login_capability(self):
        g5 = self.after["catalog"]["owners"]["g5"]
        g5["oid"] += 1
        self.reject_after("owner differs")
        g5["can_login"] = True
        self.reject_after("NOLOGIN")

    def test_dependency_missing_or_changed(self):
        row = self.after["catalog"]["functions"][G3][0]
        row["dependencies"][0]["direction"] = "required_by"
        self.reject_after("differs from fixed baseline")
        del row["dependencies"]
        self.reject_after("incomplete or unexpected fields")

    def test_direct_and_effective_acl_drift(self):
        row = self.after["catalog"]["functions"][G3][0]
        row["acl"][0]["grantable"] = True
        self.reject_after("differs from fixed baseline")
        row["acl"][0]["grantable"] = False
        row["effective_execute"]["authenticated"] = True
        self.reject_after("differs from fixed baseline")

    def test_absent_catalog_observation_or_auth_only_substitution(self):
        functions = self.after["catalog"]["functions"]
        functions.pop(DAILY)
        self.reject_after("complete observation required")
        functions[DAILY] = deepcopy(functions[ADAPTER])
        self.reject_after("complete signature differs")

    def test_phase_cluster_and_snapshot_binding(self):
        for field, bad in (("phase", PHASES[0]), ("B_identity", sha256(b"A fixture")),
                           ("observer", "fixture_claim_login"),
                           ("snapshot_id", self.before["snapshot_id"])):
            with self.subTest(field=field):
                original = self.after[field]
                self.after[field] = bad
                self.reject_after("snapshot" if field == "snapshot_id" else "phase, baseline, B identity or observer")
                self.after[field] = original

    def test_identical_drift_in_both_snapshots_and_unpinned_baseline(self):
        for file, snapshot in (("before.json", self.before), ("after.json", self.after)):
            snapshot["catalog"]["functions"][G3][0]["prosrc_sha256"] = sha256(b"same drift")
            write_json(self.root / file, snapshot)
        self.assertIn("before_forward07", self.run_cli(1)["reason"])
        write_json(self.root / "baseline.json", dict(baseline(), catalog=self.before["catalog"]))
        self.assertIn("fixed baseline profile digest differs", self.run_cli(1)["reason"])


if __name__ == "__main__":
    unittest.main()
