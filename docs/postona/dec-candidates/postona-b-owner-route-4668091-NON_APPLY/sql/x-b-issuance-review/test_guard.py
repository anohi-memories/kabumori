"""Drive the actual offline guard CLI against fixed inputs and altered copies."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", required=True, type=Path)
    parser.add_argument("--scope-diff", required=True, type=Path)
    parser.add_argument("--stage09-projection", required=True, type=Path)
    args = parser.parse_args()
    guard = Path(__file__).with_name("guard.py")
    cli = [sys.executable, "-B", str(guard)]

    def check(case, status, reason, *, plan=args.plan, diff=args.scope_diff, options=()):
        run = subprocess.run(cli + ["--plan", str(plan), "--scope-diff", str(diff), *options],
                             check=False, capture_output=True, text=True)
        evidence = json.loads(run.stdout)
        if run.returncode != status or evidence["authorizes_execution"] is not False or evidence["execution_stages"]:
            raise SystemExit(f"{case}: unexpected result")
        if reason not in evidence.get("reason", evidence["decision"]):
            raise SystemExit(f"{case}: wrong decision or refusal")
        print(f"{case}: exit={status}; {reason}")
        return evidence

    held = check("fixed review set with missing originals", 0, "HOLD_NON_APPLY")
    if len(held["candidate_files_verified"]) != 6 or "stage09" not in held["raw_inputs_missing"]:
        raise SystemExit("review input set or blockers not verified")
    check("projection in a raw slot", 1, "stage09: review projection cannot satisfy a raw input",
          options=("--raw", f"stage09={args.stage09_projection}"))
    with tempfile.TemporaryDirectory(prefix="postona-b-review-controls-") as directory:
        scratch = Path(directory)
        for filename in held["candidate_files_verified"]:
            dest = scratch / filename
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(guard.resolve().parents[2] / filename, dest)
        shutil.copyfile(scratch / "sql/x-issuance-recovery/02-g3-forward.NON_APPLY.sql",
                        scratch / "sql/x-issuance-recovery/01-g5-forward.NON_APPLY.sql")
        check("G3 definition in the G5 slot", 1, "recovery_g5/forward: SHA-256 mismatch",
              options=("--candidate-root", str(scratch)))
        wrong = scratch / "wrong.patch"
        wrong.write_bytes(args.scope_diff.read_bytes() + b"\n")
        check("changed pending scope delta", 1, "007e07f delta: SHA-256 mismatch", diff=wrong)
        wrong_plan = scratch / "other-plan.json"
        plan = json.loads(args.plan.read_bytes())
        plan["profiles"]["B"]["execution_stages"] = ["unapproved"]
        wrong_plan.write_text(json.dumps(plan))
        check("B execution list injection", 1, "fixed B overlay: SHA-256 mismatch", plan=wrong_plan)
    print("5 CLI controls passed; physical PG17 NOT_RUN")


if __name__ == "__main__":
    main()
