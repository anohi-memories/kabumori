"""Independent design 60 §4 ledger observation contract.

No product imports or DB access. A future disposable-PG driver binds actions
and writes the actual observations. Without them this reports NOT_RUN.
"""
import argparse
from dataclasses import dataclass
import json
from pathlib import Path


@dataclass(frozen=True)
class Case:
    name: str
    setup: str
    action: str
    expected: dict


ALLOWED = {
    "reserve_code": "ok",
    "reservation_delta": 1,
    "bound_policy_keys": [
        "postona.autopilot.all.day",
        "postona.autopilot.user.day",
    ],
    "may_send": True,
    "transport_calls": 1,
}
DENIED = {
    "reserve_code": "NO_MATCHING_POLICY",
    "reservation_delta": 0,
    "transport_calls": 0,
    "bucket_balance_delta": 0,
}
CASES = [
    Case("two_exact_policies", "Both exact enabled daily rows with headroom.",
         "Reserve, mark sent, and pass a synthetic transport once.", ALLOWED),
]
for field in (
    "provider", "application", "feature", "logical_role", "subject_kind",
    "model", "brand", "user", "per_brand", "per_user", "period",
    "amount_limit_missing", "count_limit_missing", "per_call_limit_missing",
    "amount_limit_zero", "count_limit_zero", "per_call_limit_zero",
):
    CASES.append(Case(
        "wrong_user_policy_" + field,
        f"Valid all-user row, user row with only {field} incorrect, and permissive broader rows.",
        "Try the genuine claim-bound reserve and attempt to dispatch only if authorized.",
        DENIED,
    ))
for case_name, setup in (
    ("missing_global", "Valid user row and permissive broader rows only."),
    ("missing_per_user", "Valid global row and permissive broader rows only."),
    ("global_disabled", "Exact global row disabled, exact user enabled, broader rows enabled."),
    ("user_disabled", "Exact user row disabled, exact global enabled, broader rows enabled."),
    ("only_broad", "No exact rows. Permissive broader rows are enabled."),
):
    CASES.append(Case(case_name, setup, "Try reserve and conditional synthetic dispatch.", DENIED))

CASES.extend([
    Case("disable_between_reserve_and_mark", "Reserve with both policies; then stop one.",
         "Mark sent, attempt conditional dispatch, and let the caller release.",
         {"reserve_code": "ok", "mark_code": "SEND_NOT_CONFIRMED", "may_send": False,
          "transport_calls": 0, "durable_state": "released", "usage_events": 0,
          "bucket_reserve_delta_after_release": 0}),
    Case("bucket_pair_missing", "Valid policies present, but an isolated historical reservation misses one bucket ID.",
         "Call mark_sent and check fail-closed before transport.",
         {"mark_code": "SEND_NOT_CONFIRMED", "may_send": False, "transport_calls": 0}),
    Case("lowered_cap_after_reserve", "Take valid reserve, then lower limits without disabling or changing row shape.",
         "Mark the already authorized reservation, dispatch once with fake transport.",
         {"may_send": True, "transport_calls": 1}),
    Case("settle_without_policies", "Valid reserve and permit, then remove the policy rows or disable if FK requires.",
         "Settle as authenticated daily runner through the existing claim-bound adapter.",
         {"settle_code": "ok", "usage_events": 1, "actual_charge_recorded": True}),
    Case("release_without_policies", "Valid reserve, no transport, then remove or disable both policies.",
         "Release the original reservation through the existing claim-bound adapter.",
         {"release_code": "ok", "durable_state": "released", "usage_events": 0}),
])
for spending, unchanged in (("autopilot_generation", "post_generation"),
                             ("post_generation", "autopilot_generation")):
    CASES.append(Case(
        f"{spending}_does_not_charge_{unchanged}",
        "Independent exact budget rows and used/reserved counters for both features.",
        f"Reserve and settle only {spending}; compare both sets of buckets and usage.",
        {"spent_feature": spending, "spent_event_count": 1, "other_feature_event_count": 0,
         "other_bucket_delta": 0},
    ))

CASES.extend([
    Case("fresh_reserved_and_sent", "Reserved before expiry; sent at 14m59s.",
         "Recover once with limit 100.", {"released": 0, "unknown": 0, "rows_changed": 0}),
    Case("expired_reserved_release_once", "Due reserved row, recorded bound and buckets.",
         "Recover twice. Compare row, usage and buckets after each call.",
         {"released": 1, "unknown": 0, "usage_events": 0, "reserved_debit_released_once": True,
          "second_released": 0, "second_unknown": 0}),
    Case("old_sent_unknown_once", "Exactly 15m (transaction-fixed if possible) and >15m sent fixtures.",
         "Recover twice; check persisted charge and reason.",
         {"unknown": 2, "events": 2, "charged_at_bound": True, "reason": "RECOVERED_UNKNOWN",
          "second_released": 0, "second_unknown": 0}),
    Case("late_settle_before_recovery", "Recoverable sent row with original adapter call identity.",
         "Commit a late valid provider result, then run recovery.",
         {"recovery_unknown": 0, "usage_events": 1, "charge": "actual"}),
    Case("late_settle_after_recovery", "Recoverable sent row with original adapter call identity.",
         "Recover first, then replay the late result through the genuine settlement operation.",
         {"recovery_unknown": 1, "usage_events": 1, "charge": "upper_bound",
          "ledger_reapplied": False}),
    Case("claim_and_subject_absent", "One expired reserved and one stale sent; admissible ledger lineage persists, claim and person do not.",
         "Recover both without fabricating an active claim or person.",
         {"released": 1, "unknown": 1, "claims_created": 0, "people_created": 0}),
    Case("shared_limit", "101 eligible rows across both states, no locks held.",
         "Recover with 1, then 99, then 100. Count both outcomes together.",
         {"batch_totals": [1, 99, 1], "remaining": 0, "duplicate_effects": 0}),
])
for dimension in (
    "kabumori", "manual_post_generation", "another_feature", "another_provider",
    "another_role", "wrong_subject_kind", "brand_present", "bad_request_prefix",
    "bad_request_digest", "attempt_3",
):
    CASES.append(Case(
        f"recovery_ignores_{dimension}",
        f"One genuinely eligible control row and one otherwise similar row outside scope: {dimension}.",
        "Recover and compare complete out-of-scope row, bucket and usage snapshots.",
        {"control_recovered": 1, "out_of_scope_rows_changed": 0, "out_of_scope_bucket_delta": 0,
         "out_of_scope_usage_delta": 0},
    ))

for operation in ("reserve", "settle"):
    for first in ("recovery", operation):
        CASES.append(Case(
            f"race_recovery_{operation}_{first}_first",
            "Two independent physical PG sessions, shared buckets, with fixed barriers or observed wait.",
            f"Hold {first} first, overlap the other operation, release the barrier and read back in a new transaction.",
            {"different_pids": True, "overlap_observed": True, "deadlocks": 0,
             "both_transactions_ended": True, "duplicate_provider_calls": 0,
             "duplicate_ledger_events": 0, "eligible_rows_unresolved_after_retry": 0,
             "all_bucket_totals_consistent": True},
        ))
CASES.extend([
    Case("skip_locked_row", "One eligible row locked by a second session; another available.",
         "Recover while the lock is held; release the lock and recover again.",
         {"locked_row_changed_while_held": False, "other_row_recovered": True,
          "locked_row_recovered_after_unlock": True, "duplicate_effects": 0}),
    Case("bucket_lock_busy_atomic", "Lock the later of two bucket IDs in another session; two distinct eligible reservations share the batch.",
         "Hold past function lock timeout, verify BUSY and unchanged snapshot; release then retry.",
         {"first_code": "BUSY", "first_rows_changed": 0, "first_bucket_delta": 0,
          "first_usage_delta": 0, "retry_total": 2}),
])
for denied_role in ("service_role", "anon", "authenticated", "postona_resv_worker"):
    CASES.append(Case(
        f"acl_deny_{denied_role}",
        f"Dedicated local actor exercising {denied_role}.",
        "Check effective EXECUTE and attempt the exact new RPC as the role.",
        {"has_execute": False, "sqlstate": "42501", "durable_changes": 0},
    ))
CASES.extend([
    Case("acl_daily_runner_only_scoped", "Actual daily actor, no superuser or world-owner inheritance.",
         "Call narrow recovery and probe broad recovery and direct ledger table access.",
         {"scoped_execute": True, "broad_execute": False, "ledger_table_read": False,
          "ledger_table_write": False, "scoped_response_keys": ["code", "released", "unknown"]}),
    Case("existing_14_suite", "Preserve original predecessor cases, adjust synthetic feature/role and add the two required budget rows only.",
         "Check exact fixture-only changes and run all predecessor 14 cases.",
         {"missing_original_tests": 0, "expected_behavior_changes": 0, "failed": 0}),
    Case("up_old_pending_prohibited", "Existing old-feature postona-auto reservation.",
         "Try 16 up and compare the original catalog/ACL and data.",
         {"rejected": True, "catalog_delta": 0, "ledger_delta": 0}),
    Case("down_pending_prohibited", "Apply 16 and leave each of reserved/sent pending in isolated runs.",
         "Try down, prove no partial change. Recover/release safely then retry down.",
         {"reserved_rejected": True, "sent_rejected": True, "partial_effects": 0,
          "final_catalog_delta": 0}),
    Case("down_after_clean", "Clean forward DB, pinned 14 function disposition.",
         "Apply and down 16; compare catalog, grants, function source, and seed/prerequisites.",
         {"down_diff_bytes": 0, "original_14_body_restored": True, "new_roles": 0,
          "budget_rows_seeded": 0}),
])

assert len({case.name for case in CASES}) == len(CASES)


def verify(observations):
    differences = []
    expected_cases = {case.name for case in CASES}
    for extra in sorted(observations.keys() - expected_cases):
        differences.append({"case": extra, "error": "unexpected observation"})
    for case in CASES:
        actual = observations.get(case.name)
        if not isinstance(actual, dict):
            differences.append({"case": case.name, "error": "missing or malformed observation"})
            continue
        for key, expected in case.expected.items():
            value = actual.get(key)
            if key not in actual or type(value) is not type(expected) or value != expected:
                differences.append({"case": case.name, "key": key, "expected": expected, "actual": value})
    return {"state": "FAIL" if differences else "PASS", "cases": len(CASES),
            "observed": len(observations), "differences": differences}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--observations", type=Path)
    parser.add_argument("--manifest", action="store_true")
    options = parser.parse_args()
    if options.manifest:
        print(json.dumps([case.__dict__ for case in CASES], indent=2))
        return 0
    if options.observations is None:
        print(json.dumps({"state": "NOT_RUN", "cases": len(CASES)}))
        return 0
    observations = json.loads(options.observations.read_text())
    if not isinstance(observations, dict):
        parser.error("observation file must be a case-keyed object")
    result = verify(observations)
    print(json.dumps(result, indent=2))
    return 0 if result["state"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
