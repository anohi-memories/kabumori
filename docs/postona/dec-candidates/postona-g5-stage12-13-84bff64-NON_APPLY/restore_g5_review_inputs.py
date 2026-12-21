"""Recover only the pinned inputs used by the held G5 review from local archives."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

from verify_g3_restore_inputs import plan_inputs, require
from verify_g5_forward12 import ROOT, verify_bytes
from verify_g5_forward12_daily_dependencies import member, open_archive

OVERLAY = "checks/joint-ab/section6/x-atomic-candidate/STAGES.NON_APPLY.json"
WRITER_INPUTS = {
    "durable_scope_ddl": "durable_scope_ddl.sql",
    "durable_confirm_v5": "durable_confirm_v5.sql",
    "a_fixture": "fixed_observer.sql",
    "capacity": "capacity.sql",
}


def recover_overlay(inbox):
    with open_archive(inbox, "review") as archive:
        change = [row for row in json.loads(member(archive, "inputs/PINS.json"))["changed_paths"]
                  if row["path"] == OVERLAY]
        require(len(change) == 1, "expected exactly one fixed B overlay in the review manifest")
        record = change[0]
        require(not record["before"]["redacted"] and not record["after"]["redacted"],
                "refusing to treat a redacted B overlay as the raw source")
        source = member(archive, "inputs/base/" + OVERLAY)
        verify_bytes(source, record["before"])
        patch = member(archive, "inputs/reviewed-to-target.REDACTED.patch")
    with tempfile.TemporaryDirectory(prefix="postona-g5-overlay-") as directory:
        destination = Path(directory) / OVERLAY
        destination.parent.mkdir(parents=True)
        destination.write_bytes(source)
        env = {key: val for key, val in os.environ.items() if not key.startswith("GIT_")}
        env.update(GIT_ALLOW_PROTOCOL="", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null")
        subprocess.run(["git", "apply", "--include=" + OVERLAY, "-"],
                       input=patch, cwd=directory, env=env, check=True)
        restored = destination.read_bytes()
    verify_bytes(restored, record["after"])
    return restored, record["after"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True, help="new, empty local directory")
    args = parser.parse_args()
    pins = json.loads((ROOT / "G5-FORWARD12-DAILY-DEPS.NON_APPLY.json").read_bytes())["raw_source_pins"]
    restored, overlay_pin = recover_overlay(args.archive_dir)
    raw_inputs = {}
    with open_archive(args.archive_dir, "cold") as cold:
        rows = json.loads(member(cold, "inputs/INPUTS.json"))["context"]
        for key, filename in WRITER_INPUTS.items():
            pin = pins[key]
            found = [row for row in rows if row.get("key") == key]
            require(len(found) == 1, f"missing or repeated cold source: {key}")
            row = found[0]
            require(row["oid"] == pin["blob"] and all(row[k] == pin[k] for k in
                    ("commit", "path", "bytes", "sha256")), f"cold source pin drift: {key}")
            raw = member(cold, "inputs/payloads/" + pin["sha256"])
            verify_bytes(raw, pin)
            raw_inputs[filename] = raw
    args.output.mkdir()
    overlay = args.output / "B-OVERLAY.REFERENCE.json"
    overlay.write_bytes(restored)
    plan_inputs(overlay)
    for filename, raw in raw_inputs.items():
        (args.output / filename).write_bytes(raw)
    print(json.dumps({"overlay": {key: overlay_pin[key] for key in ("commit", "path", "blob", "sha256", "bytes")},
                      "writer_sources": {filename: pins[key] for key, filename in WRITER_INPUTS.items()},
                      "authorizes_execution": False}, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
