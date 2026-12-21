"""Drive the approval decision using one read of each fixed input."""
import argparse
import json
from pathlib import Path

from check import decide, inspect_sources


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference-dir", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    basis = inspect_sources(args.reference_dir)
    closed = decide(basis, None)
    assert closed["decision"] == "HOLD_NON_APPLY"
    # Fabricated OIDs and hashes exercise the decision, never the catalog.
    claim = {
        "method": "existing_owner_route", "profile": "B", "lane": "g3",
        "owners": {"g3": 100, "g5": 200}, "current_user_oid": 100,
        "operator_login_oid": 300, "auditor_login_oid": 400,
        "owner_is_login": False, "uses_superuser": False,
        "uses_permanent_set": False, "uses_temporary_set": False,
        "observer_shares_transaction": False, "connection": "sealed_B_management_handoff",
        "evidence": {name: "a" * 64 for name in basis["required_approval_evidence"]},
    }
    cases = (
        ("direct NOLOGIN owner", {"method": "direct_owner_login"}, "cannot be the direct LOGIN"),
        ("permanent SET", {"method": "permanent_set_role"}, "stage08/10"),
        ("temporary SET", {"method": "temporary_set_role"}, "temporary SET path"),
        ("superuser method", {"method": "superuser_session"}, "no superuser"),
        ("unified owners", {"owners": {"g3": 100, "g5": 100}}, "must remain distinct"),
        ("wrong current_user lane", {"current_user_oid": 200}, "current_user must match"),
        ("superuser in claimed existing path", {"uses_superuser": True}, "unapproved privilege"),
        ("unproven operator LOGIN", {"operator_login_oid": None}, "unverified operator LOGIN"),
        ("auditor shares execution transaction", {"observer_shares_transaction": True}, "auditor must be separate"),
        ("auditor is operator LOGIN", {"auditor_login_oid": 300}, "auditor must be separate"),
        ("direct DB connection", {"connection": "direct_B_database"}, "maintenance-database"),
        ("claim omits writer and reader closure", {
            "evidence": {k: v for k, v in claim["evidence"].items()
                         if k != "worker_reader_closure_and_added_privileges_removed"}
        }, "worker_reader_closure_and_added_privileges_removed"),
        ("claims with hashes and no adopted authority", {}, "not adopted evidence"),
    )
    for name, change, reason in cases:
        report = decide(basis, {**claim, **change})
        assert report["decision"] == "REFUSED" and reason in report["reason"], (name, report)
        assert report["B_readiness"] == "HOLD" and report["owner_route_candidate"] == "NONE", name
        assert report["authorizes_execution"] is False and report["execution_stages"] == [], name
        print(f"{name}: REFUSED ({report['reason']})")
    args.report.write_text(json.dumps(closed, indent=2) + "\n")
    print(f"{len(cases)} refusals; fixed input alone: NONE/HOLD; physical PG17 NOT_RUN")


if __name__ == "__main__":
    main()
