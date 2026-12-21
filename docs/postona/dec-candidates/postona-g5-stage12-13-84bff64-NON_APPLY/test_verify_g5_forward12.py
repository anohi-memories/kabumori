"""Negative checks against the actual SQL, without installing or invoking it."""
import json
import re
import unittest

from verify_g3_restore_inputs import Refusal
from verify_g5_forward12 import ADAPTER_BODY_SHA256, ROOT, check_adapter, check_statements, verify_bytes


class Forward12ReviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pin = json.loads((ROOT / "G5-FORWARD12-PINS.NON_APPLY.json").read_bytes())["review_sql"]
        cls.raw = (ROOT / cls.pin["path"]).read_bytes()
        cls.sql = cls.raw.decode()

    def test_changed_bytes_reject_even_if_only_comment_changes(self):
        with self.assertRaisesRegex(Refusal, "Git blob or SHA-256 mismatch"):
            verify_bytes(self.raw.replace(b"remains unbound", b"is still unbound", 1), self.pin)

    def test_erasing_hard_refusal_or_committing_is_rejected(self):
        no_hold = re.sub(r"(?s)DO \$non_apply\$.*?^\$non_apply\$;\n", "", self.sql, flags=re.M)
        for sql in (no_hold, self.sql.replace("ROLLBACK;", "COMMIT;")):
            with self.subTest(sql=sql[:110]):
                with self.assertRaisesRegex(Refusal, "hard refusal and the exact outer"):
                    check_statements(sql)

    def test_adapter_rejects_read_before_locks(self):
        lock = re.search(r"(?m)^  IF private\.account_lifecycle_service_state_refusal.*?^  END IF;\n",
                         self.sql, re.S)[0]
        verdict = re.search(r"(?ms)^  RETURN private\.postona_personal_worker_verdict.*?;\n", self.sql)[0]
        stale = self.sql.replace(lock, "", 1).replace(verdict, verdict + lock, 1)
        with self.assertRaisesRegex(Refusal, "obtain G5 locks before the worker verdict"):
            check_adapter(stale)

    def test_missing_verdict_and_added_capacity_access_are_rejected(self):
        variants = (
            self.sql.replace("IS NOT DISTINCT FROM 'active';", "IS DISTINCT FROM 'denied';"),
            self.sql.replace("  RETURN private.postona_personal_worker_verdict(",
                             "  PERFORM private.fake_capacity_writer();\n"
                             "  RETURN private.postona_personal_worker_verdict("),
        )
        for sql in variants:
            with self.subTest(sql_length=len(sql)):
                with self.assertRaisesRegex(Refusal, "refuse other results"):
                    check_adapter(sql)

    def test_elevating_the_adapter_is_rejected(self):
        with self.assertRaisesRegex(Refusal, "existing privileges"):
            check_adapter(self.sql.replace("SECURITY INVOKER", "SECURITY DEFINER"))


    def test_declaration_rejects_stable_wrong_return_type_and_search_path(self):
        for old, new in (
            ("LANGUAGE plpgsql VOLATILE SECURITY INVOKER", "LANGUAGE plpgsql STABLE SECURITY INVOKER"),
            ("RETURNS boolean LANGUAGE plpgsql", "RETURNS integer LANGUAGE plpgsql"),
            ("SECURITY INVOKER SET search_path = ''", "SECURITY INVOKER SET search_path = 'public'"),
        ):
            with self.subTest(new=new):
                self.assertIn(old, self.sql)
                with self.assertRaisesRegex(Refusal, "exact VOLATILE"):
                    check_adapter(self.sql.replace(old, new, 1))

    def test_body_hash_detects_behavior_preserving_text_change(self):
        changed = self.sql.replace("gets a fresh RC snapshot", "obtains a fresh RC snapshot", 1)
        self.assertNotEqual(changed, self.sql)
        with self.assertRaisesRegex(Refusal, "reviewed prosrc"):
            check_adapter(changed)

    def test_postflight_rejects_missing_attributes_or_catalog_body_pin(self):
        for clause in (
            "AND p.provolatile = 'v'",
            "AND p.prorettype = 'boolean'::pg_catalog.regtype::oid",
            """AND p.proconfig = ARRAY['search_path=""']::text[]""",
            f"= '{ADAPTER_BODY_SHA256}'",
            "RAISE EXCEPTION 'POSTONA_X_G5_FORWARD12_ADAPTER_ACL_REFUSED'",
        ):
            with self.subTest(clause=clause):
                head, postflight, end = self.sql.split("$postflight$")
                self.assertIn(clause, postflight)
                modified = "$postflight$".join((head, postflight.replace(clause, "", 1), end))
                with self.assertRaisesRegex(Refusal, "adapter postflight"):
                    check_adapter(modified)
