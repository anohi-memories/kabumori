"""Compare one synthetic, pinned B catalog across two explicit checkpoints."""
import argparse
import json
from pathlib import Path
import re

from source_audit import SOURCE_IDS, sha256

# Known callable identities only. The two daily entry points come from G3
# stage 13. Its historical body pins describe different stages and therefore
# do not determine what is installed at this new baseline.
AUTH = {
    "private.account_lifecycle_lock": (
        "uuid,boolean,boolean", "public.common_accounts", "v", True,
        ['search_path=""'], "false",
        "fc6e8c2f083a832c3819903c7dd002deef082f2eacd689c7a0162c56350d7597",
    ),
    "private.account_lifecycle_service_state_refusal": (
        "uuid,text", "text", "v", True, ['search_path=""', "lock_timeout=3s"], None,
        "bf0f49823a1de26cad2f5fc264c3fe1ab2d6020e455f7886154bf308e3253b3a",
    ),
    "private.postona_personal_worker_verdict": (
        "uuid,text,text,bigint", "text", "s", True, ['search_path=""', "row_security=off"], None,
        "25f2aff5e334502eeaac66c2f17c66883f1f945705a0cd4971dea73b0e6a529e",
    ),
    "private.postona_x_daily_g5_lifecycle_v1": (
        "uuid,text,bigint", "boolean", "v", False, ['search_path=""'], None,
        "b1157de7d83072108f809347adcafed06fcd7bbe62b1b6d79e6a78f837e8dbfe",
    ),
}
G3 = "private.postona_ai_personal_daily_claim_v1"
DAILY = "private.postona_x_generation_context_lock_v1"
REQUIRED = set(AUTH) - {"private.postona_x_daily_g5_lifecycle_v1"} | {G3}
G3_RESULT = "TABLE(outcome text,run_id uuid,occurrence_id uuid,scheduled_at text,consent_id uuid,settings_version text,revocation_version text,budget_slot integer)"
FAMILIES = {**{name: attrs[0] for name, attrs in AUTH.items()}, G3: "uuid", DAILY: "uuid"}
MODE = "synthetic_B_catalog_NON_APPLY_v1"
PHASES = ("before_forward07", "after_rollback98b")


def need(ok, explanation):
    if not ok:
        raise ValueError(explanation)


def keys(obj, expected, name):
    need(isinstance(obj, dict) and set(obj) == set(expected.split()), f"{name}: incomplete or unexpected fields")


def digest(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def label(value):
    return isinstance(value, str) and bool(value.strip())


def unique_sorted(records, validate, name):
    need(isinstance(records, list), f"{name}: explicit collection required")
    for record in records:
        validate(record, name)
    serialized = [json.dumps(r, sort_keys=True, separators=(",", ":")) for r in records]
    need(len(set(serialized)) == len(serialized), f"{name}: duplicate record")
    return sorted(serialized)


def validate_acl(row, name):
    keys(row, "grantor grantee privilege grantable", name)
    need(label(row["grantor"]) and label(row["grantee"]) and row["privilege"] == "EXECUTE" and
         type(row["grantable"]) is bool, f"{name}: invalid grant")


def validate_edge(row, name):
    keys(row, "direction object dependency_type", name)
    need(row["direction"] in ("requires", "required_by") and label(row["object"]) and
         label(row["dependency_type"]), f"{name}: incomplete dependency")


def normalize_catalog(catalog):
    keys(catalog, "owners audited_roles functions", "catalog")
    keys(catalog["owners"], "g3 g5", "owner lanes")
    for owner in catalog["owners"].values():
        keys(owner, "oid name can_login superuser bypass_rls create_role", "owner")
        need(type(owner["oid"]) is int and 0 < owner["oid"] <= 0xffffffff and label(owner["name"]) and
             all(owner[k] is False for k in ("can_login", "superuser", "bypass_rls", "create_role")),
             "owner: expected bounded OID and non-privileged NOLOGIN")
    g3, g5 = (catalog["owners"][lane] for lane in ("g3", "g5"))
    need(g3["oid"] != g5["oid"] and g3["name"] != g5["name"], "G3/G5 owner separation")

    roles = catalog["audited_roles"]
    needed_roles = {"PUBLIC", g3["name"], g5["name"], "anon", "authenticated", "service_role", "authenticator"}
    need(isinstance(roles, list) and all(label(role) for role in roles) and
         len(set(roles)) == len(roles) and needed_roles <= set(roles), "effective EXECUTE: incomplete role set")
    need(isinstance(catalog["functions"], dict) and set(catalog["functions"]) == set(FAMILIES),
         "function family: complete observation required, [] denotes observed absence")
    normalized = {}
    for name, types in FAMILIES.items():
        rows = catalog["functions"][name]
        need(isinstance(rows, list) and len(rows) <= 1, f"{name}: unexpected overload or incomplete result")
        need(rows or name not in REQUIRED, f"{name}: prerequisite missing")
        if not rows:
            normalized[name] = []
            continue
        row = rows[0]
        keys(row, "signature owner_oid result arguments_sha256 returns_set language volatility security_definer "
                  "config defaults prosrc_sha256 acl effective_execute dependencies", name)
        owner = g3 if name == G3 else g5
        need(row["signature"] == f"{name}({types})", f"{name}: complete signature differs")
        need(type(row["owner_oid"]) is int and row["owner_oid"] == owner["oid"], f"{name}: owner differs")
        need(digest(row["arguments_sha256"]) and digest(row["prosrc_sha256"]) and row["language"] == "plpgsql",
             f"{name}: definition evidence missing")
        need(row["defaults"] is None or label(row["defaults"]), f"{name}: invalid defaults")
        need(type(row["security_definer"]) is bool and type(row["returns_set"]) is bool and
             isinstance(row["config"], list) and all(label(v) for v in row["config"]), f"{name}: invalid attributes")
        need(isinstance(row["effective_execute"], dict) and set(row["effective_execute"]) == set(roles) and
             all(type(v) is bool for v in row["effective_execute"].values()), f"{name}: effective EXECUTE incomplete")
        need(row["effective_execute"]["PUBLIC"] is False, f"{name}: PUBLIC EXECUTE")
        acl = None if row["acl"] is None else unique_sorted(row["acl"], validate_acl, f"{name}: ACL")
        dependencies = unique_sorted(row["dependencies"], validate_edge, f"{name}: dependencies")

        if name in AUTH:
            _, result, volatility, definer, config, defaults, body = AUTH[name]
            need((row["result"], row["volatility"], row["security_definer"], row["config"],
                  row["defaults"], row["prosrc_sha256"], row["returns_set"]) ==
                 (result, volatility, definer, config, defaults, body, False),
                 f"{name}: fixed authorization definition differs")
            acl_entry = dict(grantor=g5["name"], grantee=g5["name"], privilege="EXECUTE", grantable=False)
            need(row["acl"] == [acl_entry] and
                 {role for role, allowed in row["effective_execute"].items() if allowed} == {g5["name"]},
                 f"{name}: fixed owner-only EXECUTE differs")
        else:
            result = G3_RESULT if name == G3 else "jsonb"
            need((row["result"], row["returns_set"], row["security_definer"], row["volatility"], row["config"]) ==
                 (result, name == G3, name == DAILY, "v", ['search_path=""']),
                 f"{name}: stage 13 contract attributes differ")
        normalized[name] = [dict(row, acl=acl, dependencies=dependencies)]
    return dict(owners=catalog["owners"], audited_roles=sorted(roles), functions=normalized)


def read_json(data):
    def object_pairs(entries):
        result = dict(entries)
        need(len(result) == len(entries), "document has duplicate keys")
        return result

    def reject_constant(value):
        raise ValueError(f"non-JSON value: {value}")

    return json.loads(data, object_pairs_hook=object_pairs, parse_constant=reject_constant)


def check(profile_bytes, expected_sha, before_bytes, after_bytes):
    need(digest(expected_sha) and sha256(profile_bytes) == expected_sha, "fixed baseline profile digest differs")
    profile = read_json(profile_bytes)
    keys(profile, "kind source_pins B_identity observer catalog", "baseline profile")
    need(profile["kind"] == MODE and profile["source_pins"] == SOURCE_IDS, "profile source pins or scope differ")
    need(digest(profile["B_identity"]) and label(profile["observer"]), "profile B/observer identity missing")
    expected = normalize_catalog(profile["catalog"])
    need(profile["observer"] not in {owner["name"] for owner in expected["owners"].values()},
         "observer must be different from either owner")
    previous_snapshot = None
    for phase, data in zip(PHASES, (before_bytes, after_bytes)):
        observed = read_json(data)
        keys(observed, "kind baseline_sha256 phase B_identity observer snapshot_id catalog", phase)
        need((observed["kind"], observed["baseline_sha256"], observed["phase"], observed["B_identity"],
              observed["observer"]) == (MODE, expected_sha, phase, profile["B_identity"], profile["observer"]),
             f"{phase}: phase, baseline, B identity or observer differs")
        need(label(observed["snapshot_id"]) and observed["snapshot_id"] != previous_snapshot,
             f"{phase}: missing or reused snapshot")
        previous_snapshot = observed["snapshot_id"]
        actual = normalize_catalog(observed["catalog"])
        for key in ("owners", "audited_roles"):
            need(actual[key] == expected[key], f"{phase}: {key} differ from fixed baseline")
        for name in FAMILIES:
            need(actual["functions"][name] == expected["functions"][name],
                 f"{phase}: {name} differs from fixed baseline")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--baseline-sha256", required=True)
    parser.add_argument("--before", type=Path, required=True)
    parser.add_argument("--after", type=Path, required=True)
    args = parser.parse_args()
    result = dict(decision="HOLD_NON_APPLY", physical_pg17="NOT_RUN",
                  authorizes_execution=False, execution_stages=[])
    try:
        check(args.baseline.read_bytes(), args.baseline_sha256, args.before.read_bytes(), args.after.read_bytes())
    except (OSError, ValueError) as err:
        print(json.dumps(dict(result, comparison="REJECT", reason=str(err)), sort_keys=True))
        return 1
    print(json.dumps(dict(result, comparison="SYNTHETIC_CATALOG_MATCH"), sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
