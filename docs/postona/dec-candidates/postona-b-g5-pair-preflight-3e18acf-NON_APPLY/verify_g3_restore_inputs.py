"""Read-only NON_APPLY input check for the first B/G3 restoration boundary."""
import argparse
from hashlib import sha1, sha256
import json
from pathlib import Path
import re

PLAN_SHA = "8171ce7a1a39711db16ba6444fecc9110ac9da98b3a6e66fdf23637766ec3139"
B = "section6/x-atomic/B/"
CLOSURE = B + "reverse/closure-and-handoff"
SLOT = B + "reverse/atomic-final/98a-g3-invoker-restore"
NEXT = B + "reverse/atomic-final/98b-g5-orchestration-restore"
FORWARD = B + "forward/atomic-final/13-g3-invoker"
STOPPED = B + "forward/schedule-owner/02-g3-claim-gate"
G5 = B + "forward/atomic-final/12-g5-orchestrate"
CLAIM = "private.postona_ai_personal_daily_claim_v1"
CALLEE = "private.postona_x_generation_context_lock_v1"


class Refusal(ValueError):
    pass


def require(condition, message):
    if not condition:
        raise Refusal(message)


def sha(raw):
    return sha256(raw).hexdigest()


def frozen_sql(path, pin):
    raw = path.read_bytes()
    blob = sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
    require(sha(raw) == pin["sha256"] and blob == pin["blob"],
            f"source SHA-256/Git blob mismatch: {pin['path']}")
    return raw.decode("utf-8")


def plan_inputs(path):
    raw = path.read_bytes()
    require(sha(raw) == PLAN_SHA, "B overlay does not match the fixed plan")
    plan = json.loads(raw)
    profile = plan["profiles"]["B"]
    require(profile["execution_stages"] == [] and all(
        plan[k] is False and profile[k] is False
        for k in ("allow_connection", "allow_apply", "allow_rollback")
    ), "B closure guard drift")
    order = profile["review_order"]
    position = order.index(SLOT)
    require(order[position-1:position+2] == [CLOSURE, SLOT, NEXT], "B review order drift")
    stages = {s["phase"]: s for group in profile["insert_before"] for s in group["stages"]}
    require(all(stages[k]["owner_lane"] == "g3" for k in (SLOT, STOPPED, FORWARD))
            and stages[G5]["owner_lane"] == "g5", "G3/G5 owner lane drift")
    require(stages[SLOT]["required_independent_predecessor"] == CLOSURE,
            "B closure handoff requirement drift")
    acl = [p for p in plan["candidate_acl_requirements"]
           if p["exact_signature"] == CLAIM + "(uuid)"]
    require(len(acl) == 1 and acl[0]["owning_lane"] == "g3" and acl[0]["granted"] is False
            and acl[0]["only_if_adopted"] == ["exact_EXECUTE", "indispensable_schema_USAGE"],
            "fixed claim ACL boundary drift")
    return plan, stages, acl[0]


def fixed_definition(sql, name, parameters, mode):
    # These exact definitions come from the pinned files, not arbitrary SQL.
    pattern = (r"CREATE OR REPLACE FUNCTION " + re.escape(name + parameters)
               + r"\s+(?P<result>RETURNS [\s\S]*?)\s+LANGUAGE plpgsql VOLATILE SECURITY "
               + mode + r" SET search_path\s*=\s*'' AS (?P<tag>\$[a-z]+\$)"
               + r"(?P<body>[\s\S]*?)(?P=tag);")
    definitions = list(re.finditer(pattern, sql))
    require(len(definitions) == 1, f"fixed function declaration missing or repeated: {name}")
    return definitions[0]["result"], definitions[0]["body"]


def prove_g3(stages, forward_path, stopped_path):
    forward = frozen_sql(forward_path, stages[FORWARD]["review_source"])
    stopped = frozen_sql(stopped_path, stages[STOPPED]["review_source"])
    result, active_body = fixed_definition(forward, CLAIM, "(p_intent_id uuid)", "INVOKER")
    old_result, stopped_body = fixed_definition(stopped, CLAIM, "(p_intent_id uuid)", "INVOKER")
    require(result == old_result and result.startswith("RETURNS TABLE"), "claim result contract drift")
    active_sha, stopped_sha = (sha(b.encode()) for b in (active_body, stopped_body))
    require(active_sha != stopped_sha and f"IS DISTINCT FROM '{active_sha}'" in forward
            and f"='{stopped_sha}'" in forward and f"IS DISTINCT FROM '{stopped_sha}'" in stopped,
            "body pins do not match the forward or stopped predecessor")
    require("p.proowner=(CURRENT_USER::pg_catalog.regrole)::oid" in forward
            and "prior.proowner IS DISTINCT FROM (CURRENT_USER::pg_catalog.regrole)::oid" in stopped
            and "new_proc.proowner,new_proc.proacl" in forward
            and "observed.proowner,observed.proacl" in stopped, "relative owner/ACL contract drift")
    require("v_claim_login CONSTANT name := NULL" in stopped_body
            and "POSTONA_X_SCHEDULE_G3_HANDOFF_UNBOUND" in stopped_body,
            "predecessor does not retain the closed gate")
    for body in (active_body, stopped_body):
        direct = set(re.findall(r"\bprivate\.[a-z0-9_]+(?=\()", body))
        require(direct == {CALLEE}, "explicit cross-owner call set changed")
    return forward, {
        "signature": CLAIM + "(uuid)",
        "result": " ".join(result.split()),
        "attributes_preserved": ["SECURITY INVOKER", "VOLATILE", "plpgsql", 'search_path=""'],
        "effect_if_reviewed": "replace only the claim body with the exact stopped predecessor",
        "before_prosrc_sha256": active_sha,
        "after_prosrc_sha256": stopped_sha,
        "unchanged_direct_dependency": CALLEE + "(uuid)",
    }


def inspect(plan_path, forward_path, stopped_path, g5_path):
    plan, stages, acl = plan_inputs(plan_path)
    forward, comparison = prove_g3(stages, forward_path, stopped_path)
    g5_pin = stages[G5]["review_source"]
    if g5_path is None:
        dependency_bytes_verified = False
    else:
        g5 = frozen_sql(g5_path, g5_pin)
        result, body = fixed_definition(g5, CALLEE, "(p_schedule_binding_id uuid)", "DEFINER")
        require(result == "RETURNS jsonb" and f"='{sha(body.encode())}'" in forward,
                "G5 dependency definition does not match G3 forward")
        dependency_bytes_verified = True
    stage = stages[SLOT]
    evidence = plan["B_stage_evidence"]
    missing = [label for absent, label in (
        (not dependency_bytes_verified, "exact installed G5 12 forward SQL"),
        (stage["owner_observed"] is None, "G3 owner/installer and G5 owner catalog provenance"),
        (stage["effective_acl"] is None or acl["effective_acl"] is None,
         "unchanged raw and effective ACLs, schema USAGE and role reachability"),
        (evidence["adopted_closure_acl_and_body_dependency_proof"] is None,
         "independent B catalog and dependency fingerprints, including body and role links"),
        (evidence["before_first_DDL"]["approved_sealing_operation_and_commit_source"] is None,
         "B-only closure, predecessor commit and independent handoff"),
    ) if absent]
    return {
        "decision": "HOLD_NON_APPLY",
        "authorizes_execution": False,
        "physical_pg17": "NOT_RUN",
        "execution_sql_sha256": None,
        "review_slot": SLOT,
        "required_predecessor": CLOSURE,
        "next_review_stage": NEXT,
        "plan_sha256": PLAN_SHA,
        "forward_and_stopped_source_pins_verified": True,
        "comparison": comparison,
        "g5_source_pin": {k: g5_pin[k] for k in ("head", "path", "blob", "sha256")},
        "g5_source_bytes_verified": dependency_bytes_verified,
        "missing": missing,
        "independent_review_required": True,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", required=True, type=Path)
    parser.add_argument("--forward", required=True, type=Path)
    parser.add_argument("--stopped", required=True, type=Path)
    parser.add_argument("--g5", type=Path)
    args = parser.parse_args()
    try:
        report = inspect(args.plan, args.forward, args.stopped, args.g5)
    except (Refusal, OSError) as exc:
        report = {"decision": "HOLD_NON_APPLY", "authorizes_execution": False,
                  "physical_pg17": "NOT_RUN", "reason": str(exc)}
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 2  # Input verification never authorizes execution.


if __name__ == "__main__":
    raise SystemExit(main())
