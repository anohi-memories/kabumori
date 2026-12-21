"""Offline controls for the stage 12:13 source-verification entry."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from verify_g3_restore_inputs import CALLEE, G5, Refusal, fixed_definition, plan_inputs, require
from verify_x_generation_context_contract import ARGUMENT, recover_review_sources
from x_generation_transaction_evidence import G3_WRITE, check_transaction_branches


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive-dir", required=True, type=Path)
    parser.add_argument("--b-overlay", required=True, type=Path)
    args = parser.parse_args()
    cli = [sys.executable, "-B", str(Path(__file__).with_name("verify_x_generation_context_contract.py")),
           "--archive-dir", str(args.archive_dir), "--b-overlay", str(args.b_overlay)]
    verified = subprocess.run(cli, capture_output=True, text=True, check=True)
    report = json.loads(verified.stdout)
    require(report["decision"] == "HOLD_NON_APPLY" and report["authorizes_execution"] is False
            and report["g5_expected_raw"]["verified"] is False
            and report["transaction_evidence"]["review_baseline"]["raw_pair_verified"] is False
            and report["physical_pg17"] == "NOT_RUN", "verified sources must keep real execution on HOLD")
    print("fixed sources and both branch traces: exit=0, HOLD_NON_APPLY")

    _, stages, _ = plan_inputs(args.b_overlay)
    review, = recover_review_sources(args.archive_dir, ((stages[G5]["review_source"], True),))
    with tempfile.TemporaryDirectory(prefix="postona-x-context-controls-") as directory:
        projection = Path(directory) / "12-projection.sql"
        projection.write_bytes(review.encode())
        missing = Path(directory) / "missing.sql"
        for path, diagnostic in ((projection, "source SHA-256/Git blob mismatch"), (missing, "No such file")):
            refusal = subprocess.run(cli + ["--raw-forward-12", str(path)],
                                     capture_output=True, text=True, check=False)
            require(refusal.returncode == 1 and diagnostic in refusal.stderr and not refusal.stdout,
                    "missing or projected raw input must fail at the CLI")
            print(f"{path.name}: exit=1, {diagnostic}")

    _, projected = fixed_definition(review, CALLEE, ARGUMENT, "DEFINER")
    call = f"v_result := {G3_WRITE}(s.schedule_binding_id);"
    for label, before, after, diagnostic in (
        ("same/unknown receipt transaction", "r.issuer_xid=v_xid OR a.approval_xid=v_xid", "false",
         "missing or out of order"),
        ("existing rerouted to capacity issuer", "RETURN v_result;",
         "PERFORM private.postona_ai_mock_capacity_claim_v1(s.schedule_binding_id); RETURN v_result;",
         "must not call the shared issuer"),
        ("late G5 lock", call,
         call + "\n  PERFORM private.account_lifecycle_service_state_refusal(s.owner_id,'x_autopost');",
         "a new call or row lock appears after the G3 write"),
    ):
        require(before in projected, f"missing mutation anchor: {label}")
        try:
            check_transaction_branches(projected.replace(before, after, 1))
        except Refusal as error:
            require(diagnostic in str(error), f"wrong refusal for {label}")
        else:
            raise SystemExit(f"expected trace refusal: {label}")
        print(f"{label}: static mutation refused")
    print("6 checks (3 CLI invocations, 3 projection controls); physical PG17 NOT_RUN")


if __name__ == "__main__":
    main()
