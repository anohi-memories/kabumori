"""Offline negative controls for the actual pinned raw writer files."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import g5_writer_prefix_evidence as writer
from verify_g3_restore_inputs import Refusal, require


def expect_refusal(store, raw_dir, reason):
    try:
        writer.read_evidence(store, raw_dir)
    except Refusal as error:
        require(reason in str(error), f"unexpected refusal: {error}")
        return str(error)
    raise AssertionError("writer source unexpectedly produced evidence")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--git-store", type=Path, required=True)
    parser.add_argument("--raw-dir", type=Path, required=True)
    args = parser.parse_args()
    inputs = {name: (args.raw_dir / name).read_bytes() for name in writer.RAW_WRITER_INPUTS}
    passed = {}
    with TemporaryDirectory(prefix="postona-writer-pin-tests-") as temp:
        directory = Path(temp)
        for name, content in inputs.items():
            (directory / name).write_bytes(content)
        for name, content in inputs.items():
            file = directory / name
            file.write_bytes(content + b"\n-- review negative control\n")
            passed[name + " modified"] = expect_refusal(args.git_store, directory, "Git blob or SHA-256 mismatch")
            file.unlink()
            passed[name + " missing"] = expect_refusal(args.git_store, directory, f"missing raw input: {name}")
            file.write_bytes(content)
    # Intact raw/byte pins must still fail when the separately pinned body differs.
    with patch.object(writer, "CAPACITY_BODY_SHA256", "0" * 64):
        passed["intact capacity raw, wrong prosrc pin"] = expect_refusal(
            args.git_store, args.raw_dir, "pinned writer prosrc drift: private.postona_ai_mock_capacity_claim_v1")
    print(json.dumps({"negative_controls_refused": passed, "authorizes_execution": False},
                     indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
