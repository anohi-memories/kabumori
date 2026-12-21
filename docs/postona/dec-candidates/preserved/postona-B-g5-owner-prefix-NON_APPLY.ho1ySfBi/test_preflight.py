from pathlib import Path
import json
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import unittest

import preflight as gate

ROOT = Path(__file__).resolve().parent


class OwnerPrefix(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sources, _ = gate.load()

    def run_gate(self, *args):
        result = subprocess.run([sys.executable, "-B", str(ROOT / "preflight.py"), *args],
                                capture_output=True, text=True, check=False)
        return result.returncode, json.loads(result.stdout)

    def test_fixed_originals_check_and_hold_catalog(self):
        rc, report = self.run_gate()
        self.assertEqual(rc, 2)
        self.assertEqual(report["fixed_writer_prefix_and_signatures"], "PASS")
        self.assertEqual(len(report["verified_source_pins"]), 6)
        self.assertEqual(report["catalog_comparison"], "NOT_RUN")
        self.assertFalse(report["authorizes_execution"])
        self.assertTrue(report["stage12_review_projection_only"]["writer_coverage_unbound"])
        self.assertEqual(report["stage13_required_signature"], gate.X_CONTEXT + "(uuid)")

    def test_projection_rejected_as_stage12_original(self):
        rc, report = self.run_gate("--stage12-raw", str(gate.PROJECTION / gate.STAGE12))
        self.assertEqual(rc, 1)
        self.assertIn("fixed original", report["reason"])
        self.assertEqual(report["catalog_comparison"], "NOT_RUN")

    def test_auth_only_stage12_is_rejected_as_daily_stage12(self):
        archive_path = gate.INBOX / "postona-g5-forward12-cd37565-p2-rereview-NON_APPLY.tar.gz"
        with tarfile.open(archive_path, "r:gz") as archive, TemporaryDirectory() as temp:
            auth = gate.member(archive, "candidate/sql/12-g5-orchestrate.NON_APPLY.sql")
            self.assertEqual(gate.sha(auth), "f251dff0f3b63f2c9272cdb5eb2ddaecf157a7f06bbba62b41ed6bbfb5ead0a4")
            path = Path(temp) / "auth-only.sql"
            path.write_bytes(auth)
            rc, report = self.run_gate("--stage12-raw", str(path))
        self.assertEqual(rc, 1)
        self.assertIn("fixed original", report["reason"])
        self.assertFalse(report["authorizes_execution"])

    def test_g5_receipt_writer_lock_order_is_checked(self):
        altered = dict(self.sources)
        cap = altered["capacity"]
        a = "FOR UPDATE OF s;"
        b = "FOR SHARE OF d;"
        altered["capacity"] = cap.replace(a, "PLACEHOLDER", 1).replace(b, a, 1).replace("PLACEHOLDER", b, 1)
        with self.assertRaisesRegex(ValueError, "capacity issuer and receipt: missing or reordered"):
            gate.verified_prefix(altered)

    def test_owner_separation_lexical_guard_is_checked(self):
        altered = self.sources["stage12_projection"].replace(
            "p.proowner<>(CURRENT_USER::pg_catalog.regrole)::oid",
            "p.proowner=(CURRENT_USER::pg_catalog.regrole)::oid", 1,
        )
        with self.assertRaisesRegex(ValueError, "stage 12 owner split"):
            gate.boundary(altered)

    def test_g3_contract_signature_or_body_drift_rejected(self):
        src = self.sources["stage13"]
        replacements = ((gate.X_CONTEXT + "(uuid)", gate.X_CONTEXT + "(text)"),
                        (gate.CONTEXT_BODY, "0" * 64))
        for before, after in replacements:
            with self.subTest(replaced=before):
                with self.assertRaisesRegex(ValueError, "G3 stage 13 G5 prerequisite"):
                    gate.stage13_dependency(src.replace(before, after, 1))


if __name__ == "__main__":
    unittest.main()
