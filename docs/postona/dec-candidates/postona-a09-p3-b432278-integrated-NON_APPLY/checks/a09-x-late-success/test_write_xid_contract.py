"""Check the insert-only journal change against the 5969295 baseline, without a database."""
import argparse
import hashlib
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

BASE_SHA256 = "47887a9f7d9a81bf4355540a808c485d80594b516991c46e0531218ff03b0abf"
DDL = Path(__file__).resolve().parent / "sql/03-g3-journal.NON_APPLY.sql"
INSERT_BRANCH = """  IF TG_OP = 'INSERT' THEN
    IF NEW.write_xid IS DISTINCT FROM pg_catalog.pg_current_xact_id() THEN
      RAISE EXCEPTION 'POSTONA_A09_X_LATE_WRITE_XID_MISMATCH' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
"""
INSERT_TRIGGER = """CREATE TRIGGER a09_x_late_result_write_xid_v1
  BEFORE INSERT ON postona_x_resv.a09_x_late_result_journal_v1
  FOR EACH ROW EXECUTE FUNCTION private.postona_x_daily_reconcile_append_only_v1();
ALTER TABLE postona_x_resv.a09_x_late_result_journal_v1
  ENABLE ALWAYS TRIGGER a09_x_late_result_write_xid_v1;
"""
BRANCH_ANCHOR = "AS $append$\nBEGIN\n"
TRIGGER_ANCHOR = "  FOR EACH STATEMENT EXECUTE FUNCTION private.postona_x_daily_reconcile_append_only_v1();\n"
OMITTED = object()
TOP_XID = 9007199254741010
ORIGINAL_XIDS = {9007199254741001, 9007199254741003, 9007199254741004}


def fixture_insert(provided=OMITTED, top_xid=TOP_XID):
    """Model the default, NULL-safe comparison and existing source-XID constraint."""
    value = top_xid if provided is OMITTED else provided
    return top_xid if value == top_xid and value not in ORIGINAL_XIDS else None


class WriteXidContractTests(unittest.TestCase):
    def test_fixed_ddl_has_only_the_new_insert_branch_and_trigger(self):
        raw = self.baseline.read_bytes()
        self.assertEqual(hashlib.sha256(raw).hexdigest(), BASE_SHA256)
        base = raw.decode()
        self.assertEqual(base.count(BRANCH_ANCHOR), 1)
        self.assertEqual(base.count(TRIGGER_ANCHOR), 1)
        expected = base.replace(BRANCH_ANCHOR, BRANCH_ANCHOR + INSERT_BRANCH, 1).replace(
            TRIGGER_ANCHOR, TRIGGER_ANCHOR + INSERT_TRIGGER, 1,
        )
        self.assertEqual(self.candidate.read_text(), expected)

    def test_matching_explicit_or_defaulted_xid_is_kept(self):
        self.assertEqual(fixture_insert(TOP_XID), TOP_XID)
        self.assertEqual(fixture_insert(), TOP_XID)

    def test_null_caller_xid_is_rejected(self):
        self.assertIsNone(fixture_insert(None))

    def test_other_xids_including_fixture_subtransaction_are_rejected(self):
        for supplied in (TOP_XID - 1, TOP_XID + 1, *sorted(ORIGINAL_XIDS)):
            with self.subTest(supplied=supplied):
                self.assertIsNone(fixture_insert(supplied))

    def test_matching_xid_does_not_replace_existing_origin_constraint(self):
        older_xid = min(ORIGINAL_XIDS)
        self.assertIsNone(fixture_insert(older_xid, top_xid=older_xid))

    def test_prior_write_xid_is_not_usable_for_a_new_write(self):
        previous = fixture_insert(TOP_XID)
        self.assertEqual(previous, TOP_XID)
        self.assertIsNone(fixture_insert(previous, top_xid=TOP_XID + 1))


def check_outer_sql(candidate, ecpg):
    sql = re.sub(r"(?m)^--[^\n]*", "", candidate.read_text())
    pattern = r"(?:DO|CREATE FUNCTION) [\s\S]*?\nEND \$\w+\$;|[^;]+;"
    statements = [s.strip() for s in re.findall(pattern, sql)]
    expected = ["begin", "do", "create", "create", "revoke", "create", "revoke", "create",
                "create", "alter", "create", "revoke", "rollback"]
    with tempfile.TemporaryDirectory(prefix="postona-xid-ecpg-") as scratch:
        src = Path(scratch) / "journal.pgc"
        out = Path(scratch) / "journal.c"
        src.write_text("void verify(void) {\n" + "\n".join("EXEC SQL " + s for s in statements) + "\n}\n")
        subprocess.run([ecpg, "-o", str(out), str(src)], check=True)
        commands = re.findall(r'\bECPG(?:do|trans)\([^\n]*?"([a-z_ ]+)', out.read_text())
        if [cmd.split()[0] for cmd in commands] != expected:
            raise ValueError("unexpected outer ecpg statement sequence")
    print("ecpg outer syntax only: 13 statements, including INSERT trigger and ENABLE ALWAYS")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, default=DDL)
    parser.add_argument("--ecpg")
    args, unittest_args = parser.parse_known_args()
    WriteXidContractTests.baseline, WriteXidContractTests.candidate = args.baseline, args.candidate
    tests = unittest.main(argv=[sys.argv[0], *unittest_args], exit=False)
    if not tests.result.wasSuccessful():
        sys.exit(1)
    if args.ecpg:
        check_outer_sql(args.candidate, args.ecpg)
