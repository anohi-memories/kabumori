"""Verify the fixed review input without producing executable B stages."""
import argparse
from hashlib import sha1, sha256
import json
from pathlib import Path


MANIFEST_SHA256 = "9d1e7b7d55c67f090e7575df7193ef35f0203464823563a23e58f9d06677bd7f"
B = "section6/x-atomic/B/"


class Refusal(ValueError):
    pass


def require(condition, reason):
    if not condition:
        raise Refusal(reason)


def check_bytes(path, pin, label):
    raw = path.read_bytes()
    digest = sha256(raw).hexdigest()
    require(digest == pin["sha256"], f"{label}: SHA-256 mismatch")
    if pin.get("bytes") is not None:
        require(len(raw) == pin["bytes"], f"{label}: length mismatch")
    if pin.get("blob"):
        blob = sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
        require(blob == pin["blob"], f"{label}: Git blob mismatch")
    return raw


def inspect_overlay(manifest, plan_path):
    fixed = manifest["fixed_plan"]
    plan = json.loads(check_bytes(plan_path, fixed, "fixed B overlay"))
    profile = plan["profiles"]["B"]
    require(plan["source_head"] == fixed["overlay_source_head"] and not profile["execution_stages"]
            and all(plan[k] is False and profile[k] is False
                    for k in ("allow_connection", "allow_apply", "allow_rollback")),
            "fixed B overlay closure differs")
    order = profile["review_order"]
    positions = {phase: index for index, phase in enumerate(order)}
    require(len(positions) == len(order), "duplicate phase in B review order")
    rows = {s["phase"]: s for group in profile["insert_before"] for s in group["stages"]}
    for name, pin in manifest["pinned_stage_rows"].items():
        row = rows[B + name]
        require(row["owner_lane"] == pin["owner_lane"] and row["review_source"] == pin["review_source"]
                and row["approved_sql"] is None, f"owner, review source or adoption drift: {name}")
    slots = manifest["review_slots"]
    for cut in ("forward", "rollback"):
        after, before = (slots[cut][k] for k in ("after", "before"))
        require(positions[before] == positions[after] + 1, f"{cut} review slot is not adjacent")
    require(slots["rollback"]["order"] == list(reversed(slots["forward"]["order"]))
            and rows[slots["rollback"]["before"]]["required_independent_predecessor"] ==
                slots["rollback"]["after"],
            "withdrawal order or independent predecessor differs")

    def index(phase):
        return positions[phase if phase in positions else B + phase]

    for id_, stage in manifest["stages"].items():
        require(all(index(phase) <= positions[slots["forward"]["after"]]
                    for phase in stage["requires_forward"]), f"{id_}: missing forward dependency")
        require(all(index(phase) >= positions[slots["rollback"]["before"]]
                    for phase in stage["relation_withdrawal"] + stage["before_writer_withdrawal"]),
                f"{id_}: existing writer or source would be withdrawn first")


def inspect_candidates(manifest, root, delta):
    check_bytes(delta, manifest["scope_delta"], "007e07f delta")
    require(set(manifest["review_slots"]["forward"]["order"]) == set(manifest["stages"]),
            "candidate set differs from review slots")
    verified = []
    for id_, stage in manifest["stages"].items():
        require(stage["execution"] == "HOLD" and stage["catalog_expected"]["observed"] is None
                and stage["acl_expected"]["observed"] is None, f"{id_}: unexpected adoption")
        for direction in ("forward", "rollback"):
            pin = stage[direction]
            if pin is None:
                require(id_.startswith("pending_") and direction == "rollback",
                        f"missing candidate: {id_}/{direction}")
                continue
            text = check_bytes(root / pin["path"], pin, f"{id_}/{direction}").decode()
            signature = stage["signature"]
            require("_NON_APPLY" in text and text.endswith("ROLLBACK;\n"),
                    f"candidate closure differs: {id_}/{direction}")
            if direction == "forward":
                tag = "$scope$" if id_.startswith("pending_") else "$recovery$"
                body = text.split(tag)[1]
                require(sha256(body.encode()).hexdigest() == stage["prosrc_sha256"]
                        and f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC;" in text
                        and "STABLE SECURITY DEFINER SET search_path = ''" in text
                        and all(relation in body for relation in stage["relations"]),
                        f"owner body, source relations or initial ACL differs: {id_}")
            else:
                require(f"DROP FUNCTION {signature} RESTRICT;" in text
                        and stage["prosrc_sha256"] in text, f"withdrawal body guard differs: {id_}")
            verified.append(pin["path"])
    return verified


def inspect_originals(manifest, requested):
    blocked = manifest["blocked_raw_inputs"]
    verified = []
    for argument in requested:
        id_, sep, filename = argument.partition("=")
        require(sep and filename and id_ in blocked and id_ not in verified, "invalid or duplicate raw input")
        expected = blocked[id_]
        path = Path(filename)
        digest = sha256(path.read_bytes()).hexdigest()
        require(digest != expected["projection_sha256"], f"{id_}: review projection cannot satisfy a raw input")
        check_bytes(path, {**expected["expected_raw"], "bytes": expected["bytes"]}, f"{id_} raw")
        verified.append(id_)
    return verified, sorted(set(blocked) - set(verified))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", required=True, type=Path)
    parser.add_argument("--scope-diff", required=True, type=Path)
    parser.add_argument("--candidate-root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--raw", action="append", default=[], metavar="ID=FILE")
    args = parser.parse_args()
    report = {"authorizes_execution": False, "execution_stages": [], "physical_pg17": "NOT_RUN"}
    try:
        spec = Path(__file__).with_name("MANIFEST.NON_APPLY.json")
        manifest = json.loads(check_bytes(spec, {"sha256": MANIFEST_SHA256}, "review manifest"))
        require(manifest["authorizes_execution"] is False and not manifest["execution_stages"],
                "review manifest is not closed")
        inspect_overlay(manifest, args.plan)
        candidates = inspect_candidates(manifest, args.candidate_root, args.scope_diff)
        raw, missing = inspect_originals(manifest, args.raw)
    except (OSError, ValueError, KeyError, IndexError, TypeError) as error:
        print(json.dumps({**report, "decision": "REFUSED", "reason": str(error)}))
        return 1
    print(json.dumps({
        **report, "decision": "HOLD_NON_APPLY", "candidate_files_verified": candidates,
        "scope_delta_verified": True, "raw_fingerprints_verified_not_adopted": raw,
        "raw_inputs_missing": missing, "execution_evidence_missing": sorted(manifest["missing_execution_evidence"]),
        "scope_rollbacks_available": False,
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
