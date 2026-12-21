"""Check named, fixed owner-source inputs before the B catalog comparison."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import tarfile

INBOX = Path("/Users/Shared/autoreview/inbox")
COLD = INBOX / "postona-72932b37-cold-review-NON_APPLY.tar.gz"
ANCHOR = "postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY"
PROJECTION = Path("/tmp/postona-B-initial-install-NON_APPLY.IGEMWeTg/final-replay/dccb-projection")
STAGE12 = "checks/x-atomic-issue/atomic-final/sql/12-g5-orchestrate.NON_APPLY.sql"
X_CONTEXT = "private.postona_x_generation_context_lock_v1"
STAGE12_RAW = {
    "commit": "dccb7988b10d566f36527d55d202fa77b3ec6d21",
    "path": STAGE12,
    "bytes": 20190,
    "blob": "f2a6374c504822c790406c2e01e557eefc36dff9",
    "sha256": "ff89cbdacb118e256d4f06a4b23f5d8fbb1596186e9d9c3419b36e1bf49449c6",
}
STAGE13 = {
    "commit": STAGE12_RAW["commit"],
    "path": "checks/x-atomic-issue/atomic-final/sql/13-g3-invoker.NON_APPLY.sql",
    "blob": "0a99e23245ed81c3bf608f75d558571ae949b5bc",
    "sha256": "5a34d4c2c7a092f27020c3ce7c6f1af85177b0a2d8615ea4556d87fac6a2382b",
}
CONTEXT_BODY = "73c82aace742cadb189fd6f25e38a5e2b5aa90e24948e19a381093c502326630"
PROJECTION_SHA = "9eb03f5e917bf7ff8f2dede7f4dce8cfbf341dea3b86b148552afc4b701fa84f"
COLD_KEYS = ("capacity", "c433_link", "durable_scope_ddl", "durable_confirm_v5", "a_fixture")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def raw(data, record, label):
    blob = hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()
    require(len(data) == record.get("bytes", len(data)), f"{label}: fixed original length differs")
    require((blob, sha(data)) == (record["blob"], record["sha256"]),
            f"{label}: fixed original blob/SHA-256 differs")
    return data.decode()


def member(archive, name):
    item = archive.getmember(name)
    require(item.isfile(), f"{name}: regular archive file required")
    with archive.extractfile(item) as content:
        return content.read()


def corroborate(pins):
    confirmations = (
        ("34b8a28-NON_APPLY", "6560f8859ea52f23e830f3a58830111bbf63a7d8a42ee24a1e7090ef892044aa",
         ("durable_owner_source", "consent-v5-forward", "shared_capacity")),
        ("dccb7988-rereview-NON_APPLY", "994075207d4d76e7a83164de9b1a2d2898b80d66ad07b126f634e462d872250f",
         ("durable_owner_source", "durable_consent_confirm_v5", "shared_receipt_ddl_and_issuer")),
    )
    for name, archive_sha, keys in confirmations:
        path = INBOX / f"postona-a09-{name}.tar.gz"
        require(sha(path.read_bytes()) == archive_sha, f"{name}: review archive digest differs")
        with tarfile.open(path, "r:gz") as archive:
            manifest = json.loads(member(archive, "inputs/PINS.json"))
        for label, key in zip(("durable_scope_ddl", "durable_confirm_v5", "capacity"), keys):
            require(all(manifest["external_context"][key][k] == pins[label][k] for k in ("blob", "sha256")),
                    f"{name}: raw {label} pin differs from 72932b37")
        if name.startswith("dccb"):
            for pin in (STAGE12_RAW, STAGE13):
                entries = [item["after"] for item in manifest["changed_paths"] if item["path"] == pin["path"]]
                require(len(entries) == 1 and all(entries[0][k] == v for k, v in pin.items()),
                        f"dccb: fixed {pin['path']} pin differs")


def load():
    require(sha(COLD.read_bytes()) == "9f18306d0dc2aa7005dc7e2dd6e25a58c84190c35bb7e00f9e4a5aea51ae6856",
            "72932b37 archive digest differs")
    sources, pins = {}, {}
    with tarfile.open(COLD, "r:gz") as archive:
        rows = json.loads(member(archive, "inputs/INPUTS.json"))["context"]
        for key in COLD_KEYS:
            found = [row for row in rows if row.get("key") == key]
            require(len(found) == 1, f"{key}: unique fixed context required")
            row = found[0]
            pin = dict(commit=row["commit"], path=row["path"], blob=row["oid"], sha256=row["sha256"])
            item = member(archive, "inputs/payloads/" + pin["sha256"])
            require(len(item) == row["bytes"], f"{key}: source size differs")
            sources[key] = raw(item, pin, key)
            pins[key] = pin
    anchor = INBOX / (ANCHOR + ".tar.gz")
    require(sha(anchor.read_bytes()) == "6df7964cf43ec4fc95b01fbfdf2aad8deefb960f4cdd39e30fe6121ab2e4f31f",
            "e7f7c10 archive digest differs")
    with tarfile.open(anchor, "r:gz") as archive:
        sources["stage13"] = raw(member(archive, ANCHOR + "/raw-sources/dccb-13-g3-invoker.RAW.sql"),
                                 STAGE13, "G3 stage 13")
        pins["stage13"] = STAGE13
    corroborate(pins)
    item = (PROJECTION / STAGE12).read_bytes()
    require(sha(item) == PROJECTION_SHA, "dccb stage 12 projection digest differs")
    sources["stage12_projection"] = item.decode()
    return sources, pins


def sql(text):
    """Whitespace-normalized anchors for these pinned definitions."""
    return " ".join(re.sub(r"(?m)--[^\n]*", "", text).lower().split())


def ordered(text, label, *anchors):
    text = sql(text)
    pos = 0
    for anchor in anchors:
        at = text.find(sql(anchor), pos)
        require(at >= 0, f"{label}: missing or reordered {anchor}")
        pos = at + len(sql(anchor))


def procedure(text, qualified_name, declaration, tag=None):
    pattern = (rf"CREATE (?:OR REPLACE )?FUNCTION {re.escape(qualified_name)}\s*"
               r"(?P<head>\(.*?LANGUAGE plpgsql .*?)\bAS\s+\$(?P<tag>\w+)\$"
               r"(?P<body>.*?)\$(?P=tag)\$;")
    matches = [m for m in re.finditer(pattern, text, re.S | re.I) if tag is None or m["tag"] == tag]
    require(len(matches) == 1, f"{qualified_name}: expected one fixed definition")
    proc = matches[0]
    for part in declaration:
        require(sql(part) in sql(proc["head"]), f"{qualified_name}: signature or execution mode differs")
    return proc["body"]


def verified_prefix(src):
    consent = src["durable_scope_ddl"]
    settings = procedure(consent, "public.postona_ai_durable_settings_write_v1", (
        "p_account_id text, p_expected_revision bigint, p_action text, p_settings jsonb", "SECURITY DEFINER",
    ))
    ordered(settings, "settings/OFF writer",
            "PERFORM private.account_lifecycle_assert_active_service_write(v_owner, 'x_autopost')",
            "FROM postona_common_stop.controls AS c", "FOR UPDATE OF c",
            "PERFORM postona_g4_x_oauth.lock_workspace(v_workspace)",
            "FROM private.postona_ai_durable_state_v1 AS ds", "FOR UPDATE OF ds",
            "UPDATE private.postona_ai_durable_state_v1")
    off = procedure(consent, "private.postona_ai_durable_off_v1", (
        "p_owner_id uuid, p_workspace_id text, p_account_id text", "SECURITY INVOKER",
    ))
    ordered(off, "separate OFF path", "POSTONA_AI_DURABLE_OFF_ISSUER_UNBOUND",
            "private.account_lifecycle_lock(p_owner_id, false, false)",
            "FROM public.service_entitlements AS e", "FOR UPDATE OF e",
            "FROM postona_common_stop.controls AS c", "FOR UPDATE OF c",
            "FROM private.postona_ai_durable_state_v1 AS ds", "FOR UPDATE OF ds",
            "active_durable_consent_id = NULL")
    ordered(consent, "durable owner ACL", "REVOKE ALL ON TABLE private.postona_ai_durable_state_v1",
            "POSTONA_AI_DURABLE_SOURCE_LOCK_UNBOUND", "c.relowner = v_owner",
            "pg_catalog.has_table_privilege", "pg_catalog.pg_has_role(v_role.oid, v_owner, 'SET')")

    confirm = procedure(src["durable_confirm_v5"], "private.postona_ai_daily_consent_confirm_v5", (
        "p_expected_account_id text, p_expected_settings_version bigint, p_expected_terms_sha256 text, "
        "p_expected_state_row_generation bigint", "SECURITY DEFINER",
    ))
    ordered(confirm, "v5 confirmation", "PERFORM private.account_lifecycle_assert_active_service_write",
            "FROM postona_common_stop.controls AS c", "FOR UPDATE OF c",
            "FROM private.postona_ai_daily_consent_observe_v5", "FOR UPDATE OF ds",
            "INSERT INTO private.postona_ai_durable_consents_v1",
            "UPDATE private.postona_ai_durable_state_v1 AS ds SET active_durable_consent_id")
    require("POSTONA_AI_DAILY_CONSENT_V5_SOURCES_UNBOUND" in src["durable_confirm_v5"],
            "base v5 source closure differs")

    a_observe = procedure(src["a_fixture"], "private.postona_ai_pg17_a09_observe_live", (
        "p_owner_id uuid", "SECURITY INVOKER",
    ))
    ordered(a_observe, "isolated A observer only", "FROM postona_common_stop.controls AS c",
            "FOR UPDATE OF c", "postona_g4_x_oauth.lock_workspace(v_workspace)",
            "FROM private.postona_ai_durable_state_v1 AS d", "FOR SHARE OF d",
            "FROM private.postona_ai_durable_consents_v1 AS a", "FOR SHARE OF a")
    a_v5 = procedure(src["a_fixture"], "private.postona_ai_daily_consent_observe_v5", (
        "p_owner_id uuid", "SECURITY INVOKER",
    ))
    cap = procedure(src["capacity"], "private.postona_ai_mock_capacity_claim_v1", (
        "(p_intent_id uuid)", "SECURITY DEFINER",
    ))
    ordered(cap, "capacity issuer and receipt", "private.account_lifecycle_service_state_refusal",
            "FROM private.postona_ai_daily_consent_observe_v5", "FROM private.postona_ai_durable_state_v1 s",
            "FOR UPDATE OF s", "FROM private.postona_ai_durable_consents_v1 d", "FOR SHARE OF d",
            "FROM private.postona_ai_mock_capacity_receipt_v1 r", "FOR UPDATE OF r",
            "INSERT INTO private.postona_ai_mock_capacity_receipt_v1 AS r")
    for name, body in (("postona_ai_daily_consent_observe_v5", a_v5),
                       ("postona_ai_pg17_a09_observe_live", a_observe)):
        require(f"('private.{name}(uuid)', '{sha(body.encode())}')" in cap,
                f"capacity: exact isolated A {name} body differs")
    ordered(src["capacity"], "capacity owner ACL and immutable receipt",
            "p.proowner = r.oid", "private.account_lifecycle_service_state_refusal(uuid,text)",
            "BEFORE UPDATE OR DELETE OR TRUNCATE ON private.postona_ai_mock_capacity_receipt_v1",
            "REVOKE ALL ON FUNCTION private.postona_ai_mock_capacity_claim_v1(uuid) FROM PUBLIC")

    link = procedure(src["c433_link"], "private.postona_ai_bind_generation_provider_run_v1", (
        "(p_run_id uuid)", "SECURITY INVOKER",
    ))
    ordered(link, "provider link existing receipt", "CURRENT_USER IS DISTINCT FROM v_owner",
            "pg_catalog.pg_has_role(v_issuer,v_owner,'MEMBER')",
            "FROM private.postona_ai_mock_capacity_receipt_v1 q",
            "q.receipt_id=w.capacity_receipt_id AND q.generation_run_id=w.generation_run_id",
            "pg_catalog.pg_xact_status(c.issuer_xid) IS DISTINCT FROM 'committed'",
            "pg_catalog.pg_visible_in_snapshot(c.issuer_xid,pg_catalog.pg_current_snapshot())",
            "INSERT INTO private.postona_ai_generation_provider_links_v1")


def stage13_dependency(text):
    ordered(text, "G3 stage 13 G5 prerequisite", f"pg_catalog.to_regprocedure('{X_CONTEXT}(uuid)')",
            "p.prosecdef IS TRUE", "p.provolatile='v'", "p.proconfig=ARRAY['search_path=\"\"']",
            f"'{CONTEXT_BODY}'", "AND p.proowner=(CURRENT_USER::pg_catalog.regrole)::oid",
            "LANGUAGE plpgsql VOLATILE SECURITY INVOKER",
            f"v_result := {X_CONTEXT}(p_intent_id)")


def context_body(text):
    return procedure(text, X_CONTEXT, ("(p_schedule_binding_id uuid)", "RETURNS jsonb",
                                     "SECURITY DEFINER", "SET search_path=''"))


def boundary(text):
    # Owner comparisons here come from the reviewed stage itself. They
    # identify required ownership, not the actual role in an installed DB.
    ordered(text, "stage 12 owner split", "private.postona_x_daily_claim_write_v1(uuid)",
            "p.proowner<>(CURRENT_USER::pg_catalog.regrole)::oid",
            f"'{X_CONTEXT}(uuid)'", "p.proowner=(CURRENT_USER::pg_catalog.regrole)::oid")
    body = context_body(text)
    ordered(body, "candidate acquisition sequence", "private.account_lifecycle_service_state_refusal",
            "FROM private.postona_ai_mock_capacity_receipt_v1 mr", "FOR NO KEY UPDATE OF mr",
            "v_durable_writer_coverage_sha256 IS NULL",
            "pg_catalog.to_regclass('private.postona_ai_durable_state_v1')",
            "pg_catalog.to_regclass('private.postona_ai_durable_consents_v1')",
            "c.relowner=(CURRENT_USER::pg_catalog.regrole)::oid) <> 2",
            "v_observed := postona_common_stop.x_daily_claim_lock_v1",
            "FOR SHARE OF ds", "FOR SHARE OF dc",
            "v_result := private.postona_x_daily_claim_write_v1")
    require("postona_ai_mock_capacity_claim_v1" not in sql(body), "context must not issue shared capacity")
    return body


def audit(stage12_path=None):
    sources, pins = load()
    verified_prefix(sources)
    stage13_dependency(sources["stage13"])
    observed = boundary(sources["stage12_projection"])
    blockers = ["stage12_raw_unverified"]
    if stage12_path is not None:
        exact = raw(stage12_path.read_bytes(), STAGE12_RAW, "G5 daily stage 12")
        body = boundary(exact)
        require(sha(body.encode()) == CONTEXT_BODY, "stage 12 body differs from G3 stage 13 prerequisite")
        blockers.remove("stage12_raw_unverified")
    blockers.append("adopted_owner_writer_coverage_and_common_prefix_unverified")
    return {
        "verified_source_pins": pins,
        "fixed_writer_prefix_and_signatures": "PASS",
        "raw_pins_correlated_with": ["34b8a28", "dccb7988"],
        "stage13_required_signature": X_CONTEXT + "(uuid)",
        "stage13_required_body_sha256": CONTEXT_BODY,
        "stage12_raw_pin": STAGE12_RAW,
        "stage12_review_projection_only": {
            "body_sha256": sha(observed.encode()),
            "receipt_then_state_and_consent": True,
            "writer_coverage_unbound": "v_durable_writer_coverage_sha256 constant text := null" in sql(observed),
        },
        "source_lock_order": {
            "capacity_issuer": ["G5 account/entitlement", "A observer: controls and G4",
                                "state UPDATE", "consent SHARE", "receipt UPDATE"],
            "stage12_review_projection": ["G5 account/entitlement", "receipt NO KEY UPDATE",
                                           "Common Stop and G4", "state SHARE", "consent SHARE", "G3 write"],
        },
        "blockers": blockers,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage12-raw", type=Path)
    args = parser.parse_args()
    closed = dict(decision="HOLD_NON_APPLY", authorizes_execution=False,
                  catalog_comparison="NOT_RUN", physical_pg17="NOT_RUN")
    try:
        report = audit(args.stage12_raw)
    except (KeyError, OSError, ValueError, tarfile.TarError) as error:
        print(json.dumps(dict(closed, source_check="REJECT", reason=str(error)), sort_keys=True))
        return 1
    print(json.dumps(dict(closed, **report), indent=2, sort_keys=True))
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
