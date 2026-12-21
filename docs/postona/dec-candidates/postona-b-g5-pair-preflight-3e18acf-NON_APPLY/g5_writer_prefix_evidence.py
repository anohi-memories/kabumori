"""Read only the fixed functions needed by the G5 writer ordering model."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess

from verify_g3_restore_inputs import Refusal, require, sha
from verify_g5_forward12 import ROOT, check_adapter, verify_bytes
from verify_g5_forward12_daily_dependencies import ordered

CORE = "21a5cad4b71de63265db8517da93c6efc60cdde8"
MVP = "9846c0f062626db1dd4d9e8c10d5b1573e7f4982"
G4 = "1c2b239e86c5b7b56991bdb26105409b317291d2"
LOCK_ORDER = ("login_key_share", "common_account_update", "x_autopost_entitlement_update")

# The reviewed writer evidence recorded these bodies. Require them only after
# matching the entire raw file to the independent cold-review byte pin.
OFF_BODY_SHA256 = "6919005a5b44252b50e6c7e8c3cbed3ca2d284ce757bcb5da47741f99df39e58"
CAPACITY_BODY_SHA256 = "4875635de5fd5a8567afedb25ed43ab939752c4ee3efa635372cf8004d281220"
RAW_WRITER_INPUTS = {
    "durable_scope_ddl.sql": "durable_scope_ddl",
    "durable_confirm_v5.sql": "durable_confirm_v5",
    "fixed_observer.sql": "a_fixture",
    "capacity.sql": "capacity",
}


def fixed_git(store, commit, path):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_ALLOW_PROTOCOL="", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null")
    return subprocess.check_output(
        ["git", "--no-lazy-fetch", "--no-replace-objects", "-C", str(store), "cat-file", "blob",
         f"{commit}:{path}"], env=env).decode()


def routine(source, qualified):
    pattern = (r"^create (?:or replace )?function " + re.escape(qualified)
               + r"\(.*?\bas\s+(?P<tag>\$[a-z_]*\$)(?P<body>.*?)(?P=tag);")
    matches = list(re.finditer(pattern, source, re.I | re.M | re.S))
    require(len(matches) == 1, f"expected one definition: {qualified}")
    match = matches[0]
    return match["body"], [source.count("\n", 0, match.start()) + 1,
                           source.count("\n", 0, match.end()) + 1]


def read_evidence(store, raw_dir):
    def git(commit, path):
        return fixed_git(store, commit, path), f"{commit}:{path}"

    records = {}
    prior = json.loads((ROOT / "G5-FORWARD12-DAILY-DEPS.NON_APPLY.json").read_bytes())
    inputs = {}
    raw_pins = {}
    for filename, key in RAW_WRITER_INPUTS.items():
        pin = prior["raw_source_pins"][key]
        try:
            raw = (raw_dir / filename).read_bytes()
        except FileNotFoundError:
            raise Refusal(f"missing raw input: {filename}") from None
        verify_bytes(raw, pin)
        raw_pins[filename] = {**pin, "raw_filename": filename}
        inputs[filename] = raw.decode()

    def record(source, location, function, expected_body=None):
        text, lines = routine(source, function)
        digest = sha(text.encode())
        if expected_body is not None:
            require(digest == expected_body, f"pinned writer prosrc drift: {function}")
        info = {"source": location, "lines": lines, "body_sha256": digest}
        if expected_body is not None:
            info["body_pin_verified"] = True
        records[function] = info
        return text

    def pinned_routine(filename, function, expected_body):
        return record(inputs[filename], raw_pins[filename], function, expected_body)

    foundation, place = git(CORE, "supabase/migrations/20261001150000_common_account_lifecycle_foundation.sql")
    lock = record(foundation, place, "private.account_lifecycle_lock")
    require(re.search(r"p_exclusive boolean default false", foundation, re.I), "G5 lock default drift")
    ordered(lock, ["from auth.users where id = p_user_id for key share;",
                   "from public.common_accounts where user_id = p_user_id for update;"], "G5 shared prefix")

    core, place = git(CORE, "supabase/migrations/20261012130000_common_account_core_service_fence.sql")
    service = record(core, place, "private.account_lifecycle_service_state_refusal")
    mvp, place = git(MVP, "supabase/candidates/postona_personal_mvp_auth/MVP_INSTALL.sql")
    t13 = record(mvp, place, "private.account_lifecycle_assert_active_service_write")
    for name, text in (("T13", t13), ("service fence", service)):
        ordered(text, ["private.account_lifecycle_lock(p_user_id, false)",
                       "from public.service_entitlements e",
                       "where e.user_id = p_user_id and e.service_key = p_service_key",
                       "for update;"], name)

    off = pinned_routine("durable_scope_ddl.sql", "public.postona_ai_durable_settings_write_v1",
                         prior["settings_off_body_sha256"])
    ordered(off, ["v_owner uuid := auth.uid();",
                  "private.account_lifecycle_assert_active_service_write(v_owner, 'x_autopost')",
                  "FOR UPDATE OF c;", "postona_g4_x_oauth.lock_workspace(v_workspace)",
                  "FOR UPDATE OF ds;", "WHEN p_action = 'off' THEN false",
                  "v_revoke := p_action = 'off'", "active_durable_consent_id = CASE WHEN v_revoke THEN NULL",
                  "revocation_version = ds.revocation_version + CASE WHEN v_revoke THEN 1"],
            "settings OFF")
    internal = pinned_routine("durable_scope_ddl.sql", "private.postona_ai_durable_off_v1",
                              OFF_BODY_SHA256)
    ordered(internal, ["BEGIN\n  RAISE EXCEPTION 'POSTONA_AI_DURABLE_OFF_ISSUER_UNBOUND'",
                       "private.account_lifecycle_lock(p_owner_id, false, false)"], "internal OFF gate")

    confirm = pinned_routine("durable_confirm_v5.sql", "private.postona_ai_daily_consent_confirm_v5",
                             prior["consent_confirm_v5_body_sha256"])
    ordered(confirm, ["v_owner_id uuid := auth.uid();",
                      "private.account_lifecycle_assert_active_service_write(v_owner_id, 'x_autopost')",
                      "FOR UPDATE OF c;", "private.postona_ai_daily_consent_observe_v5(v_owner_id)",
                      "FOR UPDATE OF ds;", "INSERT INTO private.postona_ai_durable_consents_v1",
                      "SET active_durable_consent_id = v_new_consent_id"], "confirm v5")
    observer_name = "postona_ai_pg17_a09_observe_live"
    observe = pinned_routine("fixed_observer.sql", "private." + observer_name,
                             prior["a_issuer_observer_body_sha256"][observer_name])
    ordered(observe, ["FOR UPDATE OF c;", "postona_g4_x_oauth.lock_workspace(v_workspace)",
                      "AND d.ai_enabled", "FOR SHARE OF d;"], "adoption-pending A observer")

    claim = pinned_routine("capacity.sql", "private.postona_ai_mock_capacity_claim_v1",
                           CAPACITY_BODY_SHA256)
    ordered(claim, ["private.postona_ai_personal_daily_claim_source_v1(p_intent_id)",
                    "private.account_lifecycle_service_state_refusal(v_request.owner_id,'x_autopost')",
                    "private.postona_ai_daily_consent_observe_v5(v_request.owner_id)",
                    "FOR UPDATE OF s;", "FOR SHARE OF d;", "FOR UPDATE OF r;",
                    "INSERT INTO private.postona_ai_mock_capacity_receipt_v1"], "A issuer reference")
    path = ROOT / "sql/12-g5-orchestrate.NON_APPLY.sql"
    check_adapter(path.read_text())
    record(path.read_text(), str(path.relative_to(ROOT)), "private.postona_x_daily_g5_lifecycle_v1")

    release, place = git(G4, "supabase/candidates/postona_g4_x_oauth_personal_epoch/002_x_oauth_product_wiring.sql")
    detach = record(release, place, "postona_g4_x_oauth.disconnect_x_connection")
    ordered(detach, ["postona_g4_x_oauth.lock_workspace(v_brand_id)",
                     "postona_g4_x_oauth.require_person(v_user_id)", "for update;",
                     "connection_epoch = c.connection_epoch + 1"], "old X disconnect")
    person_source, place = git(G4, "supabase/candidates/postona_g4_x_oauth_personal_epoch/001_x_oauth_personal_epoch.sql")
    person = record(person_source, place, "postona_g4_x_oauth.require_person")
    ordered(person, ["private.postona_personal_session()", "private.postona_personal_workspace_eligibility(p_user)"],
            "old X person checks")
    require(not any("account_lifecycle_lock" in sql or "account_lifecycle_service_state_refusal" in sql
                    or "account_lifecycle_assert_active_service_write" in sql for sql in (detach, person)),
            "old X disconnect G5 call chain changed")

    return {"g5_prefix": LOCK_ORDER, "routines": records, "verified_raw_sources": raw_pins,
            "release_coverage": "UNADOPTED", "decision": "HOLD_NON_APPLY",
            "ordered_checks_scope": "anchors_only_not_exhaustive_lock_proof",
            "authorizes_execution": False, "physical_pg17": "NOT_RUN"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--git-store", type=Path, required=True)
    parser.add_argument("--raw-dir", type=Path, required=True)
    args = parser.parse_args()
    try:
        result = read_evidence(args.git_store, args.raw_dir)
    except Refusal as error:
        print(json.dumps({"decision": "HOLD_NON_APPLY", "reason": str(error),
                          "writer_adoption": "REFUSED", "authorizes_execution": False,
                          "physical_pg17": "NOT_RUN"}, indent=2, sort_keys=True))
        raise SystemExit(2) from None
    print(json.dumps(result, indent=2, sort_keys=True))
