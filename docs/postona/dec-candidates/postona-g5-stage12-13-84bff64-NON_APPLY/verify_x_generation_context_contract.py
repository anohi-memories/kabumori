"""Match the fixed G3 call and B overlay to the closed X generation context candidate."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

from verify_g3_restore_inputs import B, CALLEE, CLAIM, FORWARD, G5, NEXT, PLAN_SHA
from verify_g3_restore_inputs import Refusal, fixed_definition, frozen_sql, plan_inputs, require, sha
from verify_g5_forward12 import ROOT, verify_bytes
from verify_g5_forward12_daily_dependencies import member, open_archive, ordered, verify_archived_sources
from x_generation_transaction_evidence import check_receipt_and_observer, check_transaction_branches

BOUNDARY = ROOT / "sql/x-generation-context-read-boundary.NON_APPLY.sql"
ARGUMENT = "(p_schedule_binding_id uuid)"
SIGNATURE = CALLEE + "(uuid)"
READBACK = "private.postona_x_claim_committed_read_v1"
SCHEDULE_READER = "private.postona_x_generation_schedule_binding_v1"
SCHEDULE_STAGE = B + "forward/schedule-owner/01-g5-schedule-prefix"
READBACK_STAGE = B + "forward/atomic-final/09-g5-binder-and-readback"
CONNECT_STAGE = B + "forward/owner-handoff/07-g5-connect"
WRITE_STAGE = B + "forward/atomic-final/10-g3-write"
DECLARATION = (f"CREATE FUNCTION {CALLEE}{ARGUMENT} "
               "RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''")
RESULT_FIELDS = ("outcome", "run", "occurrence", "scheduledAt", "consent", "settingsVersion",
                 "revocationVersion", "budgetSlot")
UNRESOLVED = ("schedule_evidence", "shared_provider_source", "durable_owner_and_writers",
              "claim_login", "acl")


def recover_review_sources(inbox, source_pins):
    # Recreate only the exact unredacted caller and the explicitly redacted G5 review view.
    with open_archive(inbox, "review") as archive:
        pins = json.loads(member(archive, "inputs/PINS.json"))
        patch = member(archive, "inputs/reviewed-to-target.REDACTED.patch")
        require(sha(patch) == pins["projected_patch_sha256"], "review patch drift")
        changes = {row["path"]: row for row in pins["changed_paths"]}
        env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        env.update(GIT_ALLOW_PROTOCOL="", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null")
        with tempfile.TemporaryDirectory(prefix="postona-context-source-") as directory:
            sources = []
            for pin, projected in source_pins:
                path = pin["path"]
                row = changes[path]
                after = row["after"]
                require(all(pin[k] == after[k] for k in ("blob", "path", "sha256"))
                        and after["redacted"] is projected, f"overlay/archive drift: {path}")
                before = row["before"]
                dest = Path(directory) / path
                dest.parent.mkdir(parents=True, exist_ok=True)
                base = member(archive, "inputs/base/" + path)
                if projected:
                    require(before["redacted"] is True
                            and (len(base), sha(base)) == (before["projection_bytes"], before["projection_sha256"]),
                            "G5 baseline review projection drift")
                else:
                    verify_bytes(base, before)
                dest.write_bytes(base)
                subprocess.run(["git", "apply", "--include=" + path, "-"], input=patch,
                               cwd=directory, env=env, check=True)
                raw = dest.read_bytes()
                if projected:
                    require((len(raw), sha(raw)) == (after["projection_bytes"], after["projection_sha256"]),
                            "G5 target review projection drift")
                else:
                    verify_bytes(raw, after)
                sources.append(raw.decode())
    return sources


def check_caller(forward):
    result, body = fixed_definition(forward, CLAIM, "(p_intent_id uuid)", "INVOKER")
    call = f"v_result := {CALLEE}(p_intent_id);"
    require(body.count(call) == 1 and "v_claim_login CONSTANT name := NULL;" in body,
            "fixed G3 call or closed LOGIN drift")
    fields = tuple(dict.fromkeys(re.findall(r"v_result->>'([^']+)'", body)))
    require(fields == RESULT_FIELDS and "NOT IN ('existing','inserted_pending_commit')" in body,
            "fixed G3 JSON contract drift")
    pin = re.search(r"pg_catalog.to_regprocedure\('" + re.escape(SIGNATURE)
                    + r"'\).*?hex'\)='([0-9a-f]{64})'", forward, re.S)
    require(pin is not None, "fixed G3 callee body pin missing")
    require(result.startswith("RETURNS TABLE"), "G3 return signature drift")
    return {"call_line": forward[:forward.index(call)].count("\n") + 1,
            "result": " ".join(result.split()), "json_fields": RESULT_FIELDS,
            "expected_callee_prosrc_sha256": pin[1]}


def check_closed_boundary(sql):
    normalized = " ".join(re.sub(r"(?m)^--[^\n]*", "", sql).split())
    body = ("\nBEGIN\n  RAISE EXCEPTION 'POSTONA_X_GENERATION_CONTEXT_BINDING_OR_READBACK_UNADOPTED'"
            " USING ERRCODE = '42501';\nEND;\n")
    expected = (
        "BEGIN ISOLATION LEVEL READ COMMITTED; DO $hold$ BEGIN "
        "RAISE EXCEPTION 'POSTONA_X_GENERATION_CONTEXT_BOUNDARY_NON_APPLY' USING ERRCODE = '42501'; "
        "END; $hold$; " + DECLARATION + " AS $closed$ "
        + " ".join(body.split()) + " $closed$; ROLLBACK;"
    )
    require(normalized == expected, "candidate must remain an unconditional refusal without ACL changes")
    # The catalog hash is for exact dollar-quoted bytes, not normalized SQL.
    return sha(sql.split("$closed$", 2)[1].encode())


def inspect(inbox, overlay, raw_forward12=None):
    plan, stages, _ = plan_inputs(overlay)
    require(plan["decision"] == "HOLD_NON_APPLY"
            and all(plan["missing_evidence"][key]["accepted"] is None for key in UNRESOLVED),
            "unexpected overlay adoption state")
    for name, caller in ((SIGNATURE, "claim_login"), (READBACK + "(uuid)", "independent_readback_login")):
        rows = [row for row in plan["candidate_acl_requirements"] if row["exact_signature"] == name]
        require(len(rows) == 1 and rows[0]["owning_lane"] == "g5"
                and rows[0]["from_owner_lane"] == caller and rows[0]["granted"] is False
                and rows[0]["effective_login"] is None and rows[0]["effective_acl"] is None,
                f"unadopted caller boundary drift: {name}")
    g3_pin, g5_pin = (stages[stage]["review_source"] for stage in (FORWARD, G5))
    schedule_pin = stages[SCHEDULE_STAGE]["review_source"]
    connect_pin = stages[CONNECT_STAGE]["review_source"]
    restore_pin = stages[NEXT]["supersedes_review_source"]
    forward, projected, schedule_view, connect_view, restore_view = recover_review_sources(
        inbox, ((g3_pin, False), (g5_pin, True), (schedule_pin, True),
                (connect_pin, True), (restore_pin, True)),
    )
    caller = check_caller(forward)
    schedule_result, schedule_body = fixed_definition(
        schedule_view.replace(f"CREATE FUNCTION {SCHEDULE_READER}(", f"CREATE OR REPLACE FUNCTION {SCHEDULE_READER}("),
        SCHEDULE_READER, ARGUMENT, "INVOKER",
    )
    require(schedule_result == "RETURNS private.postona_x_generation_schedule_bindings_v1",
            "historical schedule return type drift")
    ordered(schedule_body, ["pg_catalog.pg_current_xact_id_if_assigned()",
                            "b.schedule_binding_id=p_schedule_binding_id",
                            "s.issued_xid=v_xid", "pg_catalog.pg_xact_status(s.issued_xid)",
                            "pg_catalog.pg_visible_in_snapshot(s.issued_xid",
                            "s.intent_sha256 IS DISTINCT FROM v_intent_sha256",
                            "s.g3_week_from IS DISTINCT FROM", "RETURN s;"], "historical schedule reader")
    result, review_body = fixed_definition(projected, CALLEE, ARGUMENT, "DEFINER")
    require(result == "RETURNS jsonb", "historical G5 contract drift")
    ordered(review_body, ["postona_x_generation_schedule_binding_v1(p_schedule_binding_id)",
                          "account_lifecycle_service_state_refusal(s.owner_id,'x_autopost')",
                          "FOR NO KEY UPDATE OF mr", "FOR KEY SHARE OF ap",
                          "IF FOUND THEN", "AND ds.ai_enabled IS TRUE",
                          "IF l.provider_run_id IS NOT NULL THEN",
                          READBACK + "(s.schedule_binding_id)", "RETURN v_result;",
                          "v_parent :="], "historical G5 existing-run branch")
    raw, raw_pins = verify_archived_sources(inbox, plan)
    require("REFERENCES private.postona_ai_mock_capacity_receipt_v1(receipt_id) ON DELETE RESTRICT"
            in raw["c433_link"] and "UNIQUE (capacity_receipt_id,provider)" in raw["c433_link"]
            and "active_durable_consent_id = CASE WHEN v_revoke THEN NULL" in raw["durable_scope_ddl"],
            "fixed provider/consent dependency drift")
    sql = BOUNDARY.read_text()
    candidate_body = check_closed_boundary(sql)
    require(candidate_body != caller["expected_callee_prosrc_sha256"],
            "review-only hold must never be reported as the exact stage 12 dependency")
    raw_forward12_verified = False
    if raw_forward12 is not None:
        forward12_sql = frozen_sql(raw_forward12, g5_pin)
        answer_type, answer_body = fixed_definition(forward12_sql, CALLEE, ARGUMENT, "DEFINER")
        require(answer_type == result and sha(answer_body.encode()) == caller["expected_callee_prosrc_sha256"],
                "raw G5 forward 12 does not satisfy the fixed G3 body pin")
        raw_forward12_verified = True

    connect_type, connect_body = fixed_definition(connect_view, CALLEE, ARGUMENT, "DEFINER")
    restore_type, restore_body = fixed_definition(restore_view, CALLEE, ARGUMENT, "DEFINER")
    baseline_pin = "688e84cc9e47da5165e7d59a8dcd7178f46a25bb836408c90920b6d11d44c906"
    active_pin = caller["expected_callee_prosrc_sha256"]
    require(connect_type == restore_type == result and connect_body == restore_body
            and f"IS DISTINCT FROM '{baseline_pin}'" in connect_view
            and f"='{baseline_pin}'" in projected
            and f"='{active_pin}'" in restore_view
            and f"IS DISTINCT FROM '{baseline_pin}'" in restore_view,
            "projected 07 / 12 / 98b template no longer agree on the baseline and forward pins")
    forward_lanes = ((CONNECT_STAGE, "g5"), (READBACK_STAGE, "g5"), (WRITE_STAGE, "g3"),
                     (G5, "g5"), (FORWARD, "g3"))
    ownership = {}
    for target, profile in plan["profiles"].items():
        require(not profile["execution_stages"] and all(
            profile[k] is False for k in ("allow_connection", "allow_apply", "allow_rollback")
        ), f"{target} review plan is no longer closed")
        rows = {row["phase"]: row for group in profile["insert_before"] for row in group["stages"]}
        stages_to_check = forward_lanes + ((NEXT, "g5"),) if target == "B" else forward_lanes
        order = []
        for stage, lane in stages_to_check:
            phase = stage.replace(B, f"section6/x-atomic/{target}/", 1)
            row = rows[phase]
            require(row["owner_lane"] == lane and row["owner_observed"] is None
                    and row["approved_sql"] is None and row["review_source"] == stages[stage]["review_source"],
                    f"source, owner or adoption drift for {phase}")
            order.append(profile["review_order"].index(phase))
            ownership[phase] = {"lane": lane, "catalog_owner": None}
        require(order == sorted(set(order)), f"{target} owner stage order drift")
    return {
        "decision": "HOLD_NON_APPLY", "authorizes_execution": False, "physical_pg17": "NOT_RUN",
        "b_overlay_sha256": PLAN_SHA, "missing_evidence": UNRESOLVED,
        "g3_13": {"pin": g3_pin, "bytes": len(forward.encode()), **caller},
        "g5_expected_raw": {"verified": raw_forward12_verified, "pin": g5_pin},
        "g5_review_projection": {"bytes": len(projected.encode()), "sha256": sha(projected.encode()),
                                 "signature": SIGNATURE, "result": result,
                                 "body_sha256": sha(review_body.encode())},
        "schedule_reader": {"pin": schedule_pin, "raw_verified": False,
                            "projection_sha256": sha(schedule_view.encode()),
                            "signature": SCHEDULE_READER + "(uuid)", "result": schedule_result},
        "independent_readback": {"pin": stages[READBACK_STAGE]["review_source"],
                                 "signature": READBACK + "(uuid)", "adopted": False},
        "g5_raw_supporting_pins": {k: raw_pins[k] for k in
                                   ("capacity", "a_fixture", "capacity_b", "durable_scope_ddl",
                                    "durable_confirm_v5", "c433_link")},
        "transaction_evidence": {
            "source_receipt": check_receipt_and_observer(raw["capacity"], raw["a_fixture"]),
            "projected_forward12": check_transaction_branches(review_body),
            "ownership": ownership,
            "g3_write": {"pin": stages[WRITE_STAGE]["review_source"], "body_verified": False},
            "pending_adoption": {key: plan["missing_evidence"][key] for key in
                                 ("schedule_evidence", "shared_provider_source", "durable_owner_and_writers",
                                  "owner_handoff", "claim_login", "acl", "readback", "atomic_commit")},
            "review_baseline": {
                "stage_07_raw_pin": connect_pin, "stage_07_projection_sha256": sha(connect_view.encode()),
                "stage_98b_template_raw_pin": restore_pin,
                "stage_98b_template_projection_sha256": sha(restore_view.encode()),
                "matching_projected_prosrc_sha256": sha(connect_body.encode()),
                "expected_baseline_prosrc_sha256": baseline_pin,
                "operational_98b_pin": stages[NEXT]["review_source"],
                "raw_pair_verified": False,
            },
        },
        "closed_candidate": {"sql_sha256": sha(sql.encode()), "prosrc_sha256": candidate_body,
                             "live_positive_branch": False},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive-dir", type=Path, required=True)
    parser.add_argument("--b-overlay", type=Path, required=True)
    parser.add_argument("--raw-forward-12", type=Path, help="optional exact raw stage SQL for G3 body-pin verification")
    args = parser.parse_args()
    try:
        report = inspect(args.archive_dir, args.b_overlay, args.raw_forward_12)
    except (Refusal, KeyError, OSError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"HOLD: {exc}\n")
    print(json.dumps(report, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
