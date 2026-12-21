"""Read-only approval preflight for the fixed, sealed B owner boundaries."""
import argparse
from hashlib import sha1, sha256
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PIN_SHA = "1ebd948809b276e5f6dffb745921a06e4b7e0cd733bc17789da0805f6a719708"
B = "section6/x-atomic/B/"
CLOSED = {
    "B_readiness": "HOLD",
    "owner_route_candidate": "NONE",
    "authorizes_execution": False,
    "execution_stages": [],
    "physical_pg17": "NOT_RUN",
}
NOLOGIN_GUARD = "AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)"
SET_DENIAL = "pg_catalog.pg_has_role(r.oid,v_previous_owner,'SET') OR pg_catalog.pg_has_role(r.oid,v_owner,'SET')"
PHASES = {
    "stage08": "forward/atomic-final/08-g3-evidence",
    "stage09": "forward/atomic-final/09-g5-binder-and-readback",
    "stage10": "forward/atomic-final/10-g3-write",
    "closure": "reverse/closure-and-handoff",
}


def need(check, reason):
    if not check:
        raise ValueError(reason)


def pinned(file, sha):
    raw = file.read_bytes()
    need(sha256(raw).hexdigest() == sha, f"{file.name}: fixed SHA-256 differs")
    return raw


def source_anchors(source, label, *required):
    flat = " ".join(source.decode().split())
    need(all(fragment in flat for fragment in required), f"{label}: fixed source guard differs")


def inspect_sources(reference_dir):
    spec = json.loads(pinned(HERE / "SOURCE-PINS.NON_APPLY.json", PIN_SHA))
    need(spec["decision"] == "HOLD_NON_APPLY" and spec["eligible_owner_route"] is None
         and spec["adopted_evidence_authority"] is None and spec["authorizes_execution"] is False
         and spec["execution_stages"] == [] and spec["physical_pg17"] == "NOT_RUN"
         and all(value is None for value in spec["approved_route_evidence"].values()),
         "owner route has no adopted evidence authority")
    sources = {
        key: pinned((reference_dir if value["root"] == "reference" else ROOT) / value["path"], value["sha256"])
        for key, value in spec["references"].items()
    }
    overlay = json.loads(sources["B_overlay"])
    profile = overlay["profiles"]["B"]
    integrated = json.loads(sources["B_integrated"])
    need(overlay["source_head"] == spec["B_overlay_source_head"]
         and integrated["decision"] == "HOLD_NON_APPLY"
         and integrated["authorizes_execution"] is False
         and integrated["execution_stages"] == profile["execution_stages"] == []
         and profile["evidence"] is None and profile["approval_requested"] is False
         and all(overlay[k] is False and profile[k] is False
                 for k in ("allow_connection", "allow_apply", "allow_rollback")),
         "fixed isolated B closure differs")
    rows = {row["phase"]: row for group in profile["insert_before"] for row in group["stages"]}
    for key, phase in PHASES.items():
        row = rows[B + phase]
        need(row["execution"] == "HOLD" and row["approved_sql"] is None
             and all(row[field] is None for field in (
                 "owner_observed", "installer_session_user", "installer_current_user",
                 "effective_acl", "connection_observed",
             )), f"{key}: observed authority differs")
        if key in ("stage08", "stage10"):
            raw = sources[key]
            blob = sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
            pin = row["review_source"]
            need(row["owner_lane"] == "g3" and pin["blob"] == blob
                 and pin["sha256"] == spec["references"][key]["sha256"], f"{key}: structural raw pin differs")
            source_anchors(raw, key, "r.rolname=CURRENT_USER", NOLOGIN_GUARD,
                           "r.rolcanlogin AND NOT r.rolsuper", SET_DENIAL)
        if key == "stage09":
            need(row["owner_lane"] == "g5" and spec["references"][key]["classification"] == "PROJECTION_ONLY"
                 and row["review_source"]["sha256"] == spec["references"][key]["expected_raw_sha256"]
                 and row["review_source"]["sha256"] != spec["references"][key]["sha256"],
                 "stage09 projection cannot be admitted as the raw input")
            source_anchors(sources[key], key, "r.rolname=CURRENT_USER", NOLOGIN_GUARD,
                           "SESSION_USER=CURRENT_USER OR v_previous_owner=v_owner")

    recovery = json.loads(sources["recovery_manifest"])
    for lane, stage in recovery["stages"].items():
        need(stage["owner_lane"] == lane and stage["catalog_owner"] is None and stage["effective_acl"] is None,
             f"{lane}: recovery owner or ACL substituted")
        for direction in ("forward", "rollback"):
            key = f"recovery_{lane}_{direction}"
            need(stage[direction]["sha256"] == spec["references"][key]["sha256"]
                 and stage[f"approved_{direction}_sql_sha256"] is None, f"{key}: review bytes differ")
        source_anchors(sources[f"recovery_{lane}_forward"], lane + "/forward",
                       "r.rolname = CURRENT_USER", NOLOGIN_GUARD)
        source_anchors(sources[f"recovery_{lane}_rollback"], lane + "/rollback",
                       "p.proowner = (CURRENT_USER::pg_catalog.regrole)::oid",
                       f"DROP FUNCTION {stage['signature']} RESTRICT;")
        source_anchors(sources[f"scope_{lane}_rollback"], lane + "/scope withdrawal",
                       "v_operator CONSTANT oid := NULL", "v_auditor CONSTANT oid := NULL",
                       "v_operator = v_auditor",
                       *[f"v_receipt->'{key}' IS DISTINCT FROM 'true'::jsonb" for key in (
                           "workerClosed", "readerClosed", "addedExecuteRemoved", "addedUsageRemoved"
                       )])
    connection = profile["connection_contract"]
    need(connection["transport"] == "existing sealed isolated B/maintenance database gated handoff only"
         and connection["profile"] == "B" and connection["physical_identity"] is None
         and connection["session_roles"] is None and rows[B + PHASES["closure"]]["owner_lane"] == "B_manager",
         "B management admission evidence differs")
    sequence = [
        "section6/B-all-entrypoints-closure-proof", "x/90-close-entrypoints", "x/91-confirm-quiescence",
        "section6/B-extended-withdrawal-gate", B + PHASES["closure"],
    ]
    positions = [profile["review_order"].index(stage) for stage in sequence]
    need(positions == sorted(set(positions)), "B closure and management handoff order differs")
    return {
        "basis": spec["base_head"],
        "stage08_and_10": {"classification": "RAW", "deny_non_super_login_SET_reach": True},
        "stage09": {"classification": "PROJECTION_ONLY", "raw_adopted": False},
        "recovery": "forward requires NOLOGIN current owner; rollback matches current_user to existing owner",
        "B_connection_contract": connection,
        "closure_order": sequence,
        "required_approval_evidence": spec["approved_route_evidence"],
    }


def inspect_proposal(proposal, basis):
    """Reject contradicted or unverified proposals; no route is adopted here."""
    if proposal is None:
        return {"decision": "HOLD_NON_APPLY", "missing": sorted(basis["required_approval_evidence"])}
    method = proposal.get("method")
    rejected = {
        "direct_owner_login": "a NOLOGIN owner cannot be the direct LOGIN",
        "permanent_set_role": "permanent SET contradicts the stage08/10 LOGIN reachability guard",
        "temporary_set_role": "no temporary SET path is adopted",
        "superuser_session": "no superuser execution path is adopted",
    }
    need(method not in rejected, rejected.get(method, "unapproved method"))
    need(method == "existing_owner_route" and proposal.get("profile") == "B",
         "unapproved method or non-B profile")
    owner = proposal.get("owners", {})
    need(set(owner) == {"g3", "g5"} and all(type(oid) is int and oid > 0 for oid in owner.values()),
         "owner identities must be explicit OIDs")
    need(owner["g3"] != owner["g5"], "G3 and G5 owners must remain distinct")
    need(proposal.get("lane") in owner and type(proposal.get("current_user_oid")) is int
         and proposal["current_user_oid"] == owner[proposal["lane"]],
         "current_user must match the stage owner")
    need(all(proposal.get(flag) is False for flag in (
         "uses_superuser", "uses_permanent_set", "uses_temporary_set", "owner_is_login"
    )), "unapproved privilege path or owner LOGIN")
    login, auditor = proposal.get("operator_login_oid"), proposal.get("auditor_login_oid")
    need(type(login) is int and login > 0 and login not in owner.values(), "unverified operator LOGIN")
    need(type(auditor) is int and auditor > 0 and auditor not in {*owner.values(), login}
         and proposal.get("observer_shares_transaction") is False,
         "catalog auditor must be separate from the operator, owner and execution transaction")
    need(proposal.get("connection") == "sealed_B_management_handoff",
         "B requires the fixed maintenance-database admission and re-seal")
    proofs = proposal.get("evidence", {})
    need(isinstance(proofs, dict)
         and set(proofs) <= basis["required_approval_evidence"].keys(), "unrecognized approval evidence")
    for evidence in basis["required_approval_evidence"]:
        sha = proofs.get(evidence)
        need(isinstance(sha, str) and re.fullmatch(r"[0-9a-f]{64}", sha),
             f"unverified approval evidence: {evidence}")
    raise ValueError("proposal hashes are not adopted evidence of an existing owner route")


def decide(basis, proposal):
    try:
        decision = inspect_proposal(proposal, basis)
    except (ValueError, TypeError, KeyError, AttributeError) as error:
        return {**CLOSED, "decision": "REFUSED", "reason": str(error)}
    return {**CLOSED, **decision, "fixed_basis": basis}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference-dir", type=Path, required=True)
    parser.add_argument("--proposal", type=Path)
    args = parser.parse_args()
    try:
        basis = inspect_sources(args.reference_dir)
        proposal = json.loads(args.proposal.read_bytes()) if args.proposal else None
        need(not args.proposal or isinstance(proposal, dict), "proposal must be an object")
        report = decide(basis, proposal)
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
        print(json.dumps({**CLOSED, "decision": "REFUSED", "reason": str(error)}))
        return 1
    print(json.dumps(report, indent=2))
    return int(report["decision"] == "REFUSED")


if __name__ == "__main__":
    raise SystemExit(main())
