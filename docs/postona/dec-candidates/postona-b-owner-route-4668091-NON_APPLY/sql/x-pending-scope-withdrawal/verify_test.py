"""Drive verify.py with fixed review inputs and isolated negative controls."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PLAN = json.loads((HERE / "MANIFEST.NON_APPLY.json").read_bytes())


def check(label, args, decision, reason=None):
    result = subprocess.run(
        [sys.executable, "-B", str(HERE / "verify.py"), *args],
        capture_output=True, text=True, check=False,
    )
    report = json.loads(result.stdout)
    assert report["decision"] == decision, (label, report)
    assert result.returncode == (decision == "REFUSED"), (label, result.returncode)
    assert report["authorizes_execution"] is False and report["execution_stages"] == [], label
    assert report["physical_pg17"] == "NOT_RUN", label
    if reason:
        assert reason in report["reason"], (label, report)
    print(f"{label}: {decision} (exit {result.returncode})")


def main():
    check("fixed reverse pair", [], "HOLD_NON_APPLY")
    check("G3 ahead of G5", ["--order", "pending_g3", "pending_g5"],
          "REFUSED", "withdrawal order differs")
    with tempfile.TemporaryDirectory(prefix="postona-scope-withdrawal-controls-") as tmp:
        scratch = Path(tmp)
        files = ["sql/x-b-issuance-review/MANIFEST.NON_APPLY.json"]
        for stage in PLAN["stages"].values():
            files.extend((stage["forward"]["path"], f"sql/x-pending-scope-withdrawal/{stage['rollback']['path']}"))
        for name in files:
            destination = scratch / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, destination)
        g5 = PLAN["stages"]["pending_g5"]
        forward = scratch / g5["forward"]["path"]
        original_forward = forward.read_bytes()
        options = ["--candidate-root", tmp]
        forward.write_bytes(original_forward.replace(b"RETURN v_scope;", b"RETURN NULL;", 1))
        check("forward body changed", options, "REFUSED", "SHA-256 mismatch")
        forward.write_bytes(original_forward)

        reverse = scratch / "sql/x-pending-scope-withdrawal" / g5["rollback"]["path"]
        original = reverse.read_text()
        signature = g5["qualified_signature"]
        drop = f"DROP FUNCTION {signature} RESTRICT;"
        denied = (
            ("wrong DROP signature", drop, drop.replace("pg_catalog.xid8", "pg_catalog.text"),
             "withdrawal signature"),
            ("direct EXECUTE added", drop, f"GRANT EXECUTE ON FUNCTION {signature} TO PUBLIC;\n{drop}",
             "unexpected outer SQL"),
            ("direct grants overlooked", "a.grantee <> v_owner", "FALSE",
             "direct or effective EXECUTE guard differs"),
            ("inherited EXECUTE overlooked", "pg_catalog.has_function_privilege(r.oid, v_fn, 'EXECUTE')",
             "FALSE", "direct or effective EXECUTE guard differs"),
            ("dependent objects ignored", "d.refobjid = v_fn", "FALSE", "dependency guard differs"),
            ("reader closure omitted", "v_receipt->'readerClosed'", "v_receipt->'otherField'",
             "worker/reader closure"),
            ("unadopted owner populated", "v_owner CONSTANT oid := NULL;", "v_owner CONSTANT oid := 123;",
             "unadopted owner is not closed"),
        )
        for label, before, after, expected in denied:
            assert before in original, label
            reverse.write_text(original.replace(before, after, 1))
            check(label, options, "REFUSED", expected)
    print("10 offline controls passed; live PostgreSQL ACL and PL/pgSQL behavior NOT_RUN")


if __name__ == "__main__":
    main()
