"""Run the offline verifier against altered copies of pinned source inputs."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    parser.add_argument("--ecpg", default="ecpg")
    args = parser.parse_args()
    verify = Path(__file__).with_name("verify.py")
    command = [sys.executable, "-B", str(verify), "--ecpg", args.ecpg]
    cases = (
        ("g3_week.sql", "g3_claim.sql", "g3_week: raw Git blob"),
        ("dccb-13-g3-invoker.RAW.sql", None, "dccb-13-g3-invoker.RAW.sql"),
        ("34-09-g5-binder-and-readback.RAW.sql",
         "34-09-g5-binder-and-readback.PROJECTION.sql", "unadopted source in raw slot"),
    )
    with tempfile.TemporaryDirectory(prefix="postona-issuance-p2-inputs-") as directory:
        for index, (target, replacement, expected) in enumerate(cases):
            scratch = Path(directory) / str(index)
            scratch.mkdir()
            for source in args.sources.glob("*.sql"):
                shutil.copyfile(source, scratch / source.name)
            if replacement is None:
                (scratch / target).unlink()
            else:
                shutil.copyfile(args.sources / replacement, scratch / target)
            output = subprocess.run(
                command + ["--verified-sources", str(scratch)],
                capture_output=True, text=True, check=False,
            )
            if output.returncode != 1 or expected not in output.stderr:
                raise SystemExit(f"{target}: wrong refusal or exit code")
            print(f"{target}: refused (exit 1)")
    print("3 source-input controls passed; live PG17 NOT_RUN")


if __name__ == "__main__":
    main()
