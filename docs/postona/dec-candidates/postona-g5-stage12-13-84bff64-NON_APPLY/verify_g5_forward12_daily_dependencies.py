"""Reconcile the archived daily SQL with the fixed A/B review manifests, offline."""
import argparse
import json
from pathlib import Path
import re
import tarfile

from verify_g3_restore_inputs import Refusal, plan_inputs, require, sha
from verify_g5_forward12 import ROOT, check_adapter, verify_bytes

ARCHIVES = {
    "section6": ("postona-section6-a63cc16-NON_APPLY.tar.gz",
                 "fbaee3ef28f0701f36645c52088bbd7a41f87e322cbff0052e73e6651b7d6fef"),
    "cold": ("postona-72932b37-cold-review-NON_APPLY.tar.gz",
             "9f18306d0dc2aa7005dc7e2dd6e25a58c84190c35bb7e00f9e4a5aea51ae6856"),
    "review": ("postona-a09-dccb7988-rereview-NON_APPLY.tar.gz",
               "994075207d4d76e7a83164de9b1a2d2898b80d66ad07b126f634e462d872250f"),
}
SOURCE_KEYS = {
    "capacity": "shared_receipt_ddl_and_issuer",
    "c433_link": "shared_provider_forward",
    "durable_scope_ddl": "durable_owner_source",
    "durable_confirm_v5": "durable_consent_confirm_v5",
    "a_fixture": "fixed_observer",
}
CAPACITY_STAGE = "g5-mock-capacity/01-g5-mock-capacity-forward"
SECTION6 = "postona-section6-a63cc16-NON_APPLY"
BLOCKERS = ("schedule_evidence", "shared_provider_source", "durable_owner_and_writers", "acl")


def open_archive(inbox, key):
    filename, digest = ARCHIVES[key]
    path = inbox / filename
    require(sha(path.read_bytes()) == digest, f"archive drift: {filename}")
    return tarfile.open(path, "r:gz")


def member(archive, name):
    item = archive.getmember(name)
    require(item.isfile(), f"expected a regular member: {name}")
    return archive.extractfile(item).read()


def recover_b_structure(section, stage):
    path = stage["source"]["path"]
    patch = member(section, SECTION6 + "/delta/09f3905-to-a63cc16.patch")
    header = f"diff --git a/{path} b/{path}\n".encode()
    changes = patch.split(header)
    require(len(changes) == 2, "B capacity patch section missing or repeated")
    info = re.split(rb"(?m)^diff --git ", changes[1], maxsplit=1)[0].splitlines(keepends=True)
    index = re.fullmatch(rb"index 0{40}\.\.([0-9a-f]{40})\n", info[1])
    hunk = re.fullmatch(rb"@@ -0,0 \+1,([0-9]+) @@\n", info[4])
    require(info[0] == b"new file mode 100644\n" and index and hunk
            and len(info[5:]) == int(hunk[1]) and all(row.startswith(b"+") for row in info[5:]),
            "B capacity must be a complete added file")
    raw = b"".join(row[1:] for row in info[5:])
    pin = {"path": path, "bytes": len(raw), "blob": index[1].decode(),
           "sha256": stage["source"]["sha256"]}
    verify_bytes(raw, pin)
    return raw, pin


def verify_archived_sources(inbox, plan):
    with open_archive(inbox, "section6") as section, open_archive(inbox, "review") as review, \
         open_archive(inbox, "cold") as cold:
        a, b = (json.loads(member(section, f"{SECTION6}/{profile}/STAGES.NON_APPLY.json"))
                for profile in ("A", "B"))
        a_capacity, b_capacity = (next(row for row in data["stages"] if row["phase"] == CAPACITY_STAGE)
                                  for data in (a, b))
        require(a_capacity["owner_lane"] == b_capacity["owner_lane"] == "g5"
                and b_capacity["source_reference_only"] == a_capacity["source"]
                and b_capacity["phase_disposition"] == "sealed_B_structure_only"
                and b_capacity["requires_empty_capacity_heap"] is True
                and b_capacity["issuance_allowed"] is False, "A/B capacity scope drift")
        changes = member(section, SECTION6 + "/delta/CHANGESET.txt").decode()
        revision = re.search(r"^Fixed HEAD ([0-9a-f]{40})$", changes, re.M)
        require(revision is not None, "fixed Section 6 revision missing")
        raw_b, b_pin = recover_b_structure(section, b_capacity)
        b_pin["commit"] = revision[1]
        reviewed = json.loads(member(review, "inputs/PINS.json"))["external_context"]
        selected = [row for row in json.loads(member(cold, "inputs/INPUTS.json"))["context"]
                    if row.get("key") in SOURCE_KEYS]
        require(len(selected) == len(SOURCE_KEYS) and {row["key"] for row in selected} == SOURCE_KEYS.keys(),
                "missing or repeated raw dependency")
        raw, pins = {"capacity_b": raw_b}, {"capacity_b": b_pin}
        for row in selected:
            key = row["key"]
            source = SOURCE_KEYS[key]
            pin = {"commit": row["commit"], "path": row["path"], "bytes": row["bytes"],
                   "blob": row["oid"], "sha256": row["sha256"]}
            review_pin = reviewed[source]
            require(all(pin[k] == review_pin[k] for k in ("path", "blob", "sha256", "bytes")),
                    f"cold payload pin does not match review origin: {key}")
            if key == "capacity":
                require(pin["commit"] == revision[1]
                        and {k: pin[k] for k in ("path", "sha256")} == a_capacity["source"],
                        "A capacity raw pin does not match Section 6")
            else:
                current = plan["pinned_external_inputs"][source]
                require(pin["commit"] == current["head"]
                        and all(pin[k] == current[k] for k in ("path", "blob", "sha256")),
                        f"raw source is outside the current overlay pin: {key}")
            data = member(cold, "inputs/payloads/" + pin["sha256"])
            verify_bytes(data, pin)
            raw[key], pins[key] = data, pin
    return {k: v.decode() for k, v in raw.items()}, pins


def body(source, function):
    name = re.escape(function)
    result = re.search(r"^CREATE (?:OR REPLACE )?FUNCTION (?:private|public)\." + name
                       + r"\(.*? AS (\$[a-z_]+\$)(.*?)\1;", source, re.M | re.S)
    require(result is not None, f"missing definition: {function}")
    return result[2]


def ordered(text, anchors, label):
    offset = 0
    for anchor in anchors:
        start = text.find(anchor, offset)
        require(start >= 0, f"{label}: missing or out of order: {anchor}")
        offset = start + len(anchor)


def check_scope_writer(sql):
    settings = body(sql, "postona_ai_durable_settings_write_v1")
    ordered(settings, ["private.account_lifecycle_assert_active_service_write(",
                       "FOR UPDATE OF c;", "postona_g4_x_oauth.lock_workspace(",
                       "FOR UPDATE OF ds;", "WHEN p_action = 'off' THEN false",
                       "v_revoke := p_action = 'off'", "SET ai_settings = v_next_settings, ai_enabled = v_next_enabled",
                       "ai_settings_revision = ds.ai_settings_revision + 1",
                       "active_durable_consent_id = CASE WHEN v_revoke THEN NULL",
                       "revocation_version = ds.revocation_version + CASE WHEN v_revoke THEN 1 ELSE 0 END"],
            "settings OFF")
    require(body(sql, "postona_ai_durable_off_v1").split("BEGIN", 1)[1].lstrip().startswith(
            "RAISE EXCEPTION 'POSTONA_AI_DURABLE_OFF_ISSUER_UNBOUND'"), "OFF issuer must remain gated")


def check_daily_sources(raw):
    capacity_a, capacity_b = raw["capacity"], raw["capacity_b"]
    receipt = "CREATE TABLE private.postona_ai_mock_capacity_receipt_v1 ("
    trigger = "CREATE TRIGGER mock_generation_receipt_immutable"
    always = "ALTER TABLE private.postona_ai_mock_capacity_receipt_v1 ENABLE ALWAYS TRIGGER"
    for statement in (receipt, trigger, always):
        require(statement in capacity_a and statement in capacity_b
                and capacity_a.split(statement, 1)[1].split(";", 1)[0]
                == capacity_b.split(statement, 1)[1].split(";", 1)[0],
                "A/B receipt table or immutability trigger drift")
    immutable = "postona_ai_mock_capacity_immutable_v1"
    require(body(capacity_a, immutable) == body(capacity_b, immutable),
            "A/B immutable receipt trigger body drift")
    claim = "postona_ai_mock_capacity_claim_v1"
    require(body(capacity_b, claim).split() == [
        "BEGIN", "RAISE", "EXCEPTION", "'POSTONA_B_CAPACITY_ISSUANCE_DISABLED'",
        "USING", "ERRCODE", "=", "'42501';", "END;",
    ], "B capacity issuer must always refuse")
    ordered(body(capacity_a, claim), ["POSTONA_G5_MOCK_CAPACITY_RUNTIME_UNADOPTED",
                                    "private.account_lifecycle_service_state_refusal(",
                                    "private.postona_ai_daily_consent_observe_v5(",
                                    "FOR UPDATE OF s;", "FOR SHARE OF d;", "FOR UPDATE OF r;",
                                    "INSERT INTO private.postona_ai_mock_capacity_receipt_v1"],
            "A capacity issuer")
    require("REFERENCES private.postona_ai_mock_capacity_receipt_v1(receipt_id) ON DELETE RESTRICT"
            in raw["c433_link"] and "UNIQUE (capacity_receipt_id,provider)" in raw["c433_link"],
            "shared X/Threads receipt FK or provider uniqueness drift")
    require("RAISE EXCEPTION 'POSTONA_G5_PROVIDER_CANONICAL_ISSUE_WITNESS_UNADOPTED'"
            in body(raw["c433_link"], "postona_ai_provider_link_issue_witness_v1"),
            "provider issue witness must remain gated")

    check_scope_writer(raw["durable_scope_ddl"])
    require("v_writer_coverage_sha256 CONSTANT text := NULL;" in raw["durable_scope_ddl"]
            and "POSTONA_AI_DURABLE_INSTALLED_PINS_UNBOUND" in raw["durable_scope_ddl"]
            and "POSTONA_AI_DAILY_CONSENT_V5_CATALOG_UNVERIFIED" in raw["durable_confirm_v5"]
            and "POSTONA_AI_A09_CATALOG_AND_OWNER_ADOPTION_UNBOUND" in raw["a_fixture"],
            "stored durable inputs must retain their installation gates")
    confirm = body(raw["durable_confirm_v5"], "postona_ai_daily_consent_confirm_v5")
    ordered(confirm, ["private.account_lifecycle_assert_active_service_write(",
                      "FOR UPDATE OF c;", "private.postona_ai_daily_consent_observe_v5(",
                      "ds.revocation_version = v_scope.revocation_version FOR UPDATE OF ds;",
                      "INSERT INTO private.postona_ai_durable_consents_v1",
                      "SET active_durable_consent_id = v_new_consent_id"], "consent confirm")
    observe = body(raw["a_fixture"], "postona_ai_pg17_a09_observe_live")
    ordered(observe, ["FOR UPDATE OF c;", "postona_g4_x_oauth.lock_workspace(",
                      "FOR SHARE OF sa, g4;", "AND d.ai_enabled", "FOR SHARE OF d;"], "A observer")
    names = ("postona_ai_daily_consent_observe_v5", "postona_ai_pg17_a09_observe_live",
             "postona_ai_pg17_a09_locked")
    expected = dict(re.findall(r"\('private\.(\w+)\([^']+\)', '([0-9a-f]{64})'\)", capacity_a))
    bindings = {name: sha(body(raw["a_fixture"], name).encode()) for name in names}
    require(all(expected.get(k) == v for k, v in bindings.items()), "A issuer observer prosrc pin mismatch")
    return bindings


def check_negative_controls(raw):
    variants = (
        ("settings_off_pointer_retained", "durable_scope_ddl", "THEN NULL ELSE ds.active_durable_consent_id",
         "THEN ds.active_durable_consent_id ELSE ds.active_durable_consent_id", "settings OFF"),
        ("settings_off_without_revocation", "durable_scope_ddl", "CASE WHEN v_revoke THEN 1 ELSE 0 END",
         "CASE WHEN v_revoke THEN 0 ELSE 0 END", "settings OFF"),
        ("a_observer_skips_settings_off_check", "a_fixture", "AND d.ai_enabled AND", "AND", "A observer"),
        ("b_capacity_refusal_removed", "capacity_b", "RAISE EXCEPTION 'POSTONA_B_CAPACITY_ISSUANCE_DISABLED'",
         "RAISE NOTICE 'POSTONA_B_CAPACITY_ISSUANCE_DISABLED'", "B capacity issuer"),
        ("provider_fk_weakening", "c433_link", "REFERENCES private.postona_ai_mock_capacity_receipt_v1(receipt_id) ON DELETE RESTRICT",
         "REFERENCES private.postona_ai_mock_capacity_receipt_v1(receipt_id) ON DELETE CASCADE", "receipt FK"),
    )
    rejected = []
    for name, key, before, after, reason in variants:
        changed = dict(raw)
        changed[key] = changed[key].replace(before, after, 1)
        require(changed[key] != raw[key], f"negative control did not change source: {name}")
        try:
            check_daily_sources(changed)
        except Refusal as error:
            require(reason in str(error), f"negative control refused for unexpected reason: {name}")
            rejected.append(name)
        else:
            raise Refusal(f"negative control unexpectedly passed: {name}")
    return rejected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive-dir", type=Path, required=True)
    parser.add_argument("--b-overlay", type=Path, required=True)
    args = parser.parse_args()
    plan, _, _ = plan_inputs(args.b_overlay)
    require(all(plan["missing_evidence"][key]["accepted"] is None for key in BLOCKERS),
            "installation evidence changed; independent review required")
    raw, pins = verify_archived_sources(args.archive_dir, plan)
    body_pins = check_daily_sources(raw)
    negative_controls = check_negative_controls(raw)
    pin = json.loads((ROOT / "G5-FORWARD12-PINS.NON_APPLY.json").read_bytes())["review_sql"]
    forward12 = (ROOT / pin["path"]).read_bytes()
    verify_bytes(forward12, pin)
    check_adapter(forward12.decode())
    print(json.dumps({
        "archived_authorization_reference": "11e20c5cb5dc5a33c86a78b55e45bbcda185e27e",
        "b_overlay_sha256": sha(args.b_overlay.read_bytes()),
        "archive_sha256": dict(ARCHIVES.values()),
        "raw_source_pins": pins,
        "a_issuer_observer_body_sha256": body_pins,
        "settings_off_body_sha256": sha(body(raw["durable_scope_ddl"], "postona_ai_durable_settings_write_v1").encode()),
        "consent_confirm_v5_body_sha256": sha(body(raw["durable_confirm_v5"], "postona_ai_daily_consent_confirm_v5").encode()),
        "negative_static_controls_rejected": negative_controls,
        "missing_installation_evidence": list(BLOCKERS),
        "candidate_sql_sha256": sha(forward12),
        "ordered_checks_scope": "anchors_only_not_exhaustive_lock_proof",
        "decision": "HOLD_NON_APPLY",
        "authorizes_execution": False,
        "daily_transaction_model": "NOT_RUN_NO_ADOPTED_ENTRY",
        "physical_pg17": "NOT_RUN",
    }, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
