"""Verify the B review revision using the fixed plan and scope withdrawal guards."""
import argparse
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
import re
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
MANIFEST_SHA = "5ef5015757b5ad96875e4419eca9ca5abdd87c021090e8c5ceab6e0c8ee37b24"
CLOSED = {"authorizes_execution": False, "execution_stages": [], "physical_pg17": "NOT_RUN"}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def pinned_path(pin):
    source = ROOT / pin["path"]
    require(sha256(source.read_bytes()).hexdigest() == pin["sha256"],
            f"fixed input mismatch: {pin['path']}")
    return source


def load_guard(name, path):
    spec = spec_from_file_location(name, path)
    verify = module_from_spec(spec)
    spec.loader.exec_module(verify)
    return verify


def inspect_recovery(original, recovery):
    require(recovery["decision"] == "HOLD_NON_APPLY"
            and recovery["physical_pg17"] == "NOT_RUN"
            and all(recovery[k] is False for k in ("allow_connection", "allow_apply", "allow_rollback"))
            and recovery["profiles"]["B"]["execution_stages"] == []
            and recovery["profiles"]["B"]["fixture_or_A_evidence_allowed"] is False
            and recovery["reader_acl"]["granted"] is False,
            "e7f7c10 closure differs")
    declared_order = original["review_slots"]
    for direction in ("forward", "rollback"):
        expected = [f"recovery_{lane}" for lane in recovery["sql_review_order"][direction]]
        require([stage for stage in declared_order[direction]["order"] if stage.startswith("recovery_")]
                == expected, f"recovery {direction} order differs")
    for lane, review in recovery["stages"].items():
        stage = original["stages"][f"recovery_{lane}"]
        require(stage["signature"] == review["signature"] and stage["owner_lane"] == review["owner_lane"]
                and stage["prosrc_sha256"] == review["candidate_prosrc_sha256"]
                and all(review[key] is None for key in (
                    "catalog_owner", "effective_acl", "approved_forward_sql_sha256", "approved_rollback_sql_sha256"
                )), f"{lane}: e7f7c10 identity or closure differs")
        for direction in ("forward", "rollback"):
            pin = stage[direction]
            reviewed_pin = review[direction]
            require(pin["sha256"] == reviewed_pin["sha256"]
                    and pin["path"] == f"sql/x-issuance-recovery/{reviewed_pin['path']}",
                    f"{lane}/{direction}: e7f7c10 file pin differs")
        forward = (ROOT / stage["forward"]["path"]).read_text()
        match = re.search(r"(?m)^CREATE FUNCTION ([\w.]+)\(([^)]+)\) RETURNS jsonb", forward)
        require(match is not None, f"{lane}: recovery CREATE declaration missing")
        types = ",".join(arg.split()[1] for arg in match[2].split(","))
        require(f"{match[1]}({types})" == stage["signature"], f"{lane}: CREATE signature differs")


def verify(args, manifest):
    inputs = {key: pinned_path(pin) for key, pin in manifest["inputs"].items()}
    base = json.loads(inputs["B_map"].read_bytes())
    withdrawal = json.loads(inputs["scope_rollback_map"].read_bytes())
    recovery = json.loads(inputs["recovery_review"].read_bytes())
    base_guard = load_guard("fixed_b_guard", inputs["B_guard"])
    withdrawal_guard = load_guard("fixed_scope_withdrawal_guard", inputs["scope_rollback_guard"])

    base_guard.inspect_overlay(base, args.plan)
    base_guard.inspect_candidates(base, ROOT, args.scope_diff)
    inspect_recovery(base, recovery)
    require(base["candidate_heads"]["pending_scope"] == manifest["scope_forward_head"]
            == withdrawal["forward_source"]
            and withdrawal["base"] == manifest["inputs"]["B_map"]["head"],
            "scope forward and withdrawal source histories differ")
    scope_reverses = withdrawal_guard.verify(ROOT, withdrawal["review_order"], args.ecpg)

    slots = base["review_slots"]
    scope_keys = {row["stage"] for row in scope_reverses}
    require(len(scope_reverses) == len(scope_keys) == 2
            and scope_keys == {f"pending_{lane}" for lane in ("g5", "g3")}
            and [row["stage"] for row in scope_reverses] == slots["rollback"]["order"][:2],
            "scope withdrawal is incomplete or not before recovery withdrawal")
    reverses = {row["stage"]: row for row in scope_reverses}
    resolved = manifest["resolved_candidate_gap"]
    require(resolved in base["missing_execution_evidence"]
            and all(base["stages"][key]["rollback"] is None for key in scope_keys),
            "scope gap does not correspond to fixed 225ebbf")

    rows = {}
    for key, stage in base["stages"].items():
        forward, reverse = stage["forward"], stage["rollback"]
        if key in reverses:
            reverse = withdrawal["stages"][key]["rollback"]
            require(reverses[key]["signature"] == stage["signature"]
                    and reverses[key]["sha256"] == reverse["sha256"], f"{key}: withdrawal proof differs")
            reverse = {**reverse, "path": f"sql/x-pending-scope-withdrawal/{reverse['path']}"}
        rows[key] = {
            "signature": stage["signature"], "owner_lane": stage["owner_lane"],
            "prosrc_sha256": stage["prosrc_sha256"], "forward": forward, "rollback": reverse,
            "requires_forward": stage["requires_forward"],
            "before_withdrawal": stage["relation_withdrawal"] + stage["before_writer_withdrawal"],
            "rollback_predecessor": withdrawal["stages"][key]["requires_predecessor"]
                                    if key in scope_keys else None,
            "forward_source": manifest["scope_forward_head"] if key in scope_keys
                              else manifest["inputs"]["recovery_review"]["head"],
            "rollback_source": manifest["inputs"]["scope_rollback_map" if key in scope_keys
                                                  else "recovery_review"]["head"],
        }

    approval = manifest["remaining_B_approval_deliverables"]
    require(set(approval["same_revision_raw_SQL"]["stage_ids"]) == set(base["blocked_raw_inputs"])
            and all(entry["approved"] is None for entry in approval.values()),
            "B approval inputs do not match the unadopted fixed sources")
    raw, missing = base_guard.inspect_originals(base, args.raw)
    missing_pins = {stage: base["blocked_raw_inputs"][stage]["expected_raw"] for stage in missing}
    return {
        "scope_rollbacks_available": True,
        "resolved_candidate_gap": resolved,
        "verified_candidate_SQL_count": len(rows) * 2,
        "review_slots": slots,
        "candidate_pairs": rows,
        "sources": manifest["inputs"],
        "recovery_review_status": manifest["recovery_review_status"],
        "raw_inputs_missing": missing_pins,
        "raw_fingerprints_verified_not_adopted": raw,
        "remaining_B_approval_deliverables": approval,
        "separate_physical_evidence": manifest["separate_physical_evidence"],
        "A_reference": manifest["A_reference"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--scope-diff", type=Path, required=True)
    parser.add_argument("--ecpg", default="ecpg")
    parser.add_argument("--raw", action="append", default=[], metavar="ID=FILE")
    args = parser.parse_args()
    try:
        spec = HERE / "MANIFEST.NON_APPLY.json"
        manifest = json.loads(pinned_path({"path": spec, "sha256": MANIFEST_SHA}).read_bytes())
        require(manifest["decision"] == "HOLD_NON_APPLY" and manifest["execution_stages"] == []
                and manifest["authorizes_execution"] is False
                and manifest["A_reference"]["counts_as_B_evidence"] is False
                and manifest["A_reference"]["use"] == "SYNTHETIC_A_ONLY"
                and all(status == "NOT_RUN" for status in manifest["separate_physical_evidence"].values()),
                "integrated manifest admits runtime or synthetic A evidence")
        result = verify(args, manifest)
    except (OSError, ValueError, KeyError, IndexError, TypeError, subprocess.CalledProcessError) as error:
        print(json.dumps({**CLOSED, "decision": "REFUSED", "reason": str(error)}))
        return 1
    print(json.dumps({**CLOSED, "decision": "HOLD_NON_APPLY", **result}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
