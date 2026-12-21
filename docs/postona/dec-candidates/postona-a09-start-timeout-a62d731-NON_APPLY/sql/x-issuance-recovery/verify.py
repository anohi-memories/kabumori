"""Verify closed SQL candidates and optional pinned owner-source bytes without a database."""
import argparse
from hashlib import sha1, sha256
import json
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
STATEMENT = re.compile(
    r"^DO (?P<tag>\$[a-z_]+\$).*?^(?P=tag);"
    r"|^CREATE FUNCTION .*?^\$recovery\$;"
    r"|^(?:BEGIN|ROLLBACK|REVOKE |DROP FUNCTION )[^;]*;",
    re.M | re.S,
)
RAW = {
    "capacity": "capacity.sql",
    "c433_link": "c433_link.sql",
    "g3_week": "g3_week.sql",
    "34-08-g3-evidence": "34-08-g3-evidence.RAW.sql",
    "34-10-g3-write": "34-10-g3-write.RAW.sql",
    "g3_claim": "g3_claim.sql",
    "34-02-g3-claim-gate": "34-02-g3-claim-gate.RAW.sql",
    "dccb-13-g3-invoker": "dccb-13-g3-invoker.RAW.sql",
}

# Exact columns and types read by the proposed functions. An alias without a
# source declaration, or a new read outside this contract, fails closed.
RELATIONS = {
    "g5": {
        "c": ("capacity", "private.postona_ai_mock_capacity_receipt_v1", {
            "receipt_id": "uuid", "issuer_xid": "xid8", "generation_run_id": "uuid",
            "occurrence_id": "uuid", "owner_id": "uuid", "workspace_id": "text",
            "x_anchor_account_id": "text", "x_anchor_user_id": "text",
            "credential_generation": "text", "consent_id": "uuid",
            "lifecycle_version": "bigint", "singleton": "boolean", "scheduled_at": "timestamptz",
        }),
        "l": ("c433_link", "private.postona_ai_generation_provider_links_v1", {
            "provider_run_id": "uuid", "provider_occurrence_id": "uuid", "capacity_receipt_id": "uuid",
            "approval_id": "uuid", "provider_user_id": "text", "issued_xid": "xid8",
            "provider": "text", "closes_before": "timestamptz",
        }),
    },
    "g3": {
        "r": ("g3_week", "postona_x_resv.ai_personal_daily_runs_v1", {
            "run_id": "uuid", "occurrence_id": "uuid", "owner_user_id": "uuid", "workspace_id": "text",
            "social_account_id": "text", "platform_user_id": "text", "credential_generation": "text",
            "consent_id": "uuid", "provider": "text", "budget_slot": "integer", "scheduled_at": "timestamptz",
        }),
        "e": ("34-08-g3-evidence", "postona_x_resv.ai_personal_daily_x_new_evidence_v1", {
            "schedule_id": "uuid", "writer_xid": "xid8", "writer_pid": "integer", "writer_login": "name",
            "run_id": "uuid", "budget_slot": "integer", "intent_id": "uuid", "prelock_proof": "jsonb",
        }),
    },
}
PROOF_READ = set("""
    schedule_id writer_xid writer_pid writer_login intent_id provider receipt_id receipt_xid
    generation_run_id generation_occurrence_id approval_id lifecycle_version requested_run_id
    occurrence_id owner_id workspace_id account_id provider_user_id credential_generation
    consent_id scheduled_at
""".split())
PROOF_WRITE = PROOF_READ | set("""
    intent_source_sha256 fixture_sha256 consent_settings_version revocation_version terms_sha256
    stop_epoch approval_xid consent_revision settings_revision settings_sha256 content_revision
    closes_before upper_proof_sha256 stop_instance
""".split())
CLAIM_DECL = """private.postona_ai_personal_daily_claim_v1(p_intent_id uuid)
RETURNS TABLE (
  outcome text, run_id uuid, occurrence_id uuid, scheduled_at text,
  consent_id uuid, settings_version text, revocation_version text,
  budget_slot integer
)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $claim$"""



def require(ok, message):
    if not ok:
        raise SystemExit(message)


def digest(value):
    return sha256(value).hexdigest()


def statements(sql):
    matches = list(STATEMENT.finditer(sql))
    remaining = STATEMENT.sub("", sql)
    require(not re.sub(r"(?m)^--[^\n]*", "", remaining).strip(),
            "unexpected outer statement")
    return [m[0] for m in matches]


def parse_outer(ecpg, expected, sql):
    with tempfile.TemporaryDirectory(prefix="postona-issuance-recovery-outer-") as work:
        source = Path(work) / "offline.pgc"
        target = Path(work) / "offline.c"
        source.write_text("void offline_only(void) {\n"
                          + "\n".join("EXEC SQL " + statement for statement in sql) + "\n}\n")
        subprocess.run([ecpg, "-o", str(target), str(source)], check=True)
        parsed = re.findall(r'\bECPG(?:do|trans)\([^\n]*?"([a-z_ ]+)', target.read_text())
    require([s.split()[0] for s in parsed] == expected, "outer SQL parser result differs")


def verify_pair(lane, row, ecpg):
    signature = row["signature"]
    require(all(row[k] is None for k in ("catalog_owner", "effective_acl", "approved_forward_sql_sha256",
                                            "approved_rollback_sql_sha256")), f"{lane}: unexpected adoption")
    for direction in ("forward", "rollback"):
        record = row[direction]
        raw = (ROOT / record["path"]).read_bytes()
        require(digest(raw) == record["sha256"], f"{lane} {direction}: SQL digest differs")
        outer = statements(raw.decode())
        hold = f"DO $non_apply$ BEGIN RAISE EXCEPTION 'POSTONA_X_ISSUANCE_RECOVERY_{lane.upper()}_"
        hold += f"{direction.upper()}_NON_APPLY' USING ERRCODE = '42501'; END; $non_apply$;"
        require(outer[0] == "BEGIN;" and " ".join(outer[1].split()) == hold
                and outer[-1] == "ROLLBACK;", f"{lane}: unconditional NON_APPLY guard missing")
        if direction == "forward":
            require(outer[3].startswith("CREATE FUNCTION " + signature.split("(")[0] + "(")
                    and outer[4] == f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC;",
                    f"{lane}: owner function/closed ACL drift")
            body = raw.split(b"$recovery$")[1]
            require(digest(body) == row["candidate_prosrc_sha256"], f"{lane}: body pin differs")
            require(not re.search(rb"\b(INSERT|UPDATE|DELETE|GRANT|CREATE ROLE|SET ROLE)\b", body),
                    f"{lane}: mutation or role change in reader")
            require(b"pg_catalog.pg_xact_status(" in body and b"pg_catalog.pg_visible_in_snapshot(" in body
                    and b"v_reader_login CONSTANT name := NULL;" in body, f"{lane}: recovery proof drift")
            if lane == "g5":
                require(b"v_schedule CONSTANT jsonb := NULL;" in body, "G5 schedule proof unbound")
            expected = ["begin", "do", "do", "create", "revoke", "do", "rollback"]
        else:
            require(outer[3] == f"DROP FUNCTION {signature} RESTRICT;"
                    and f"= '{row['candidate_prosrc_sha256']}'" in outer[2],
                    f"{lane}: withdrawal target or body guard drift")
            expected = ["begin", "do", "do", "drop", "rollback"]
        parse_outer(ecpg, expected, outer)
        print(f"{record['path']}: {' '.join(expected)}; SHA-256 {record['sha256']}")
    return body.decode()


def ordered(source, label, *anchors):
    for anchor in anchors:
        _, found, source = source.partition(anchor)
        require(found, f"{label}: ordered source anchor missing: {anchor}")


def pinned_raw(path, pin, key):
    require(path.is_file(), f"{key}: fixed raw missing: {path.name}")
    raw = path.read_bytes()
    blob = sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
    require((len(raw), blob, digest(raw)) == (pin["bytes"], pin.get("blob", pin.get("oid")), pin["sha256"]),
            f"{key}: raw Git blob, length or SHA-256 differs")
    return raw.decode()


def check_relation(source, name, expected, body, alias):
    _, found, tail = source.partition(f"CREATE TABLE {name} (\n")
    require(found and "\n);" in tail, f"{name}: exact CREATE TABLE missing")
    ddl = tail.split("\n);", 1)[0]
    typed = dict(re.findall(r"(?m)^  ([a-z_][a-z_0-9]*) ([a-z][a-z0-9]*)\b", ddl))
    _, found, query = body.partition("SELECT pg_catalog.jsonb_build_object(")
    require(found and re.search(rf"\b(?:FROM|JOIN) {re.escape(name)} {alias}\b", query),
            f"{name}: candidate query alias drift")
    actual = set(re.findall(rf"\b{alias}\.([a-z_][a-z_0-9]*)\b", query))
    require(actual == set(expected) and all(typed.get(k) == t for k, t in expected.items()),
            f"{name}: accessed or declared column/type drift")
    print(f"{name}: {len(actual)} read columns verified")


def check_claim(sources):
    legacy = sources["g3_claim"]
    gate = sources["34-02-g3-claim-gate"]
    invoker = sources["dccb-13-g3-invoker"]
    ordered(legacy, "fixed claim", "CREATE FUNCTION " + CLAIM_DECL,
            "RETURN QUERY SELECT 'existing'::text", "INSERT INTO postona_x_resv.ai_personal_daily_runs_v1 AS a",
            "RETURNING a.* INTO STRICT v_run;", "RETURN QUERY SELECT 'inserted_pending_commit'::text")
    old_body = legacy.split("$claim$")[1]
    new_body = invoker.split("$claim$")[1]
    gate_body = gate.split("$claim$")[1]
    ordered(gate, "stage 02 claim gate", digest(old_body.encode()),
            "CREATE OR REPLACE FUNCTION " + CLAIM_DECL, digest(gate_body.encode()))
    ordered(invoker, "stage 13 INVOKER", digest(gate_body.encode()),
            "CREATE OR REPLACE FUNCTION " + CLAIM_DECL,
            "v_result := private.postona_x_generation_context_lock_v1(p_intent_id);",
            "RETURN QUERY SELECT v_result->>'outcome',(v_result->>'run')::uuid,(v_result->>'occurrence')::uuid,",
            "(v_result->>'consent')::uuid,v_result->>'settingsVersion',v_result->>'revocationVersion',",
            "(v_result->>'budgetSlot')::integer;", digest(new_body.encode()))
    print("Fixed claim, stage 02 and stage 13: exact signature and predecessor/installed body hashes, legacy read/insert and return anchors verified")


def verify_sources(directory, bodies, evidence):
    pins = json.loads((ROOT / "SOURCE-PINS.NON_APPLY.json").read_bytes())
    require(set(evidence["raw_checked"]) == set(RAW), "manifest raw coverage drift")
    sources = {}
    for key, filename in RAW.items():
        source = pins[key]
        require(source["raw_verified"] is True and not source["pin"].get("redacted"),
                f"{key}: raw input is not classified as original")
        sources[key] = pinned_raw(directory / filename, source["pin"], key)
        print(f"{key}: exact raw source verified")
    for group, keys in evidence["unverified_raw"].items():
        for key in keys:
            source = pins[key]
            pin = source["pin"]
            require(source["raw_verified"] is False and pin["redacted"],
                    f"{key}: unadopted source classification differs")
            # Current pin admits no raw contract for this role. An input in the
            # raw slot must not turn a projection into evidence.
            require(not (directory / (key + ".RAW.sql")).exists(), f"{key}: unadopted source in raw slot")
            projection = directory / (key + ".PROJECTION.sql")
            if projection.exists():
                raw = projection.read_bytes()
                require((len(raw), digest(raw)) == (pin["projection_bytes"], pin["projection_sha256"]),
                        f"{key}: projection bytes differ")
            print(f"{group}/{key}: UNVERIFIED_RAW (projection excluded from coverage)")
    for lane, aliases in RELATIONS.items():
        for alias, (key, relation, expected) in aliases.items():
            check_relation(sources[key], relation, expected, bodies[lane], alias)
    require(set(re.findall(r"e\.prelock_proof->>'([a-z_]+)'", bodies["g3"])) == PROOF_READ,
            "G3 reader: prelock proof key drift")
    writer = sources["34-10-g3-write"]
    _, present, rest = writer.partition("v_proof := pg_catalog.jsonb_build_object(")
    require(present, "G3 stage 10: proof construction missing")
    args = rest.split(");", 1)[0].split(",")
    keys = [value.strip().strip("'") for value in args[::2]]
    require(len(args) == 2 * len(PROOF_WRITE) and set(keys) == PROOF_WRITE
            and all(re.fullmatch(r"\s*'[a-z_][a-z_0-9]*'\s*", k) for k in args[::2]),
            "G3 stage 10: prelock proof key drift")
    ordered(writer, "G3 stage 10",
            "v_xid xid8 := pg_catalog.pg_current_xact_id_if_assigned()",
            "INSERT INTO postona_x_resv.ai_personal_daily_runs_v1 AS a",
            "RETURNING a.* INTO STRICT v_run;",
            "v_proof := pg_catalog.jsonb_build_object(",
            "INSERT INTO postona_x_resv.ai_personal_daily_x_new_evidence_v1",
            "v_proof,v_xid,pg_catalog.pg_backend_pid(),SESSION_USER,p_schedule)",
            "PERFORM private.postona_x_bind_generation_receipt_v1(v_run.run_id,(p->>'receipt')::uuid)")
    ordered(sources["34-08-g3-evidence"], "G3 stage 08 immutability",
            "schedule_id uuid NOT NULL UNIQUE", "ENABLE ALWAYS TRIGGER x_new_evidence_immutable")
    ordered(sources["g3_week"], "G3 runs FORCE RLS",
            "ALTER TABLE postona_x_resv.ai_personal_daily_runs_v1 FORCE ROW LEVEL SECURITY")
    ordered(sources["c433_link"], "G5 link uniqueness", "UNIQUE (capacity_receipt_id,provider)")
    ordered(sources["capacity"], "G5 capacity uniqueness", "receipt_id uuid NOT NULL UNIQUE",
            "generation_run_id uuid NOT NULL UNIQUE")
    print(f"G3 proof: {len(PROOF_READ)} read keys present in {len(PROOF_WRITE)} writer keys")
    check_claim(sources)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ecpg", default="ecpg")
    parser.add_argument("--verified-sources", type=Path)
    args = parser.parse_args()
    plan = json.loads((ROOT / "MANIFEST.NON_APPLY.json").read_bytes())
    require(plan["decision"] == "HOLD_NON_APPLY" and plan["physical_pg17"] == "NOT_RUN"
            and all(plan[k] is False for k in ("allow_connection", "allow_apply", "allow_rollback"))
            and all(not profile["execution_stages"] for profile in plan["profiles"].values())
            and plan["profiles"]["B"]["fixture_or_A_evidence_allowed"] is False
            and plan["reader_acl"]["granted"] is False and plan["reader_acl"]["effective_login"] is None
            and plan["sql_review_order"] == {"forward": ["g5", "g3"], "rollback": ["g3", "g5"]},
            "manifest closure or forward/rollback order differs")
    evidence = plan["source_evidence"]["xid_and_scope_evidence"]
    require(evidence["status"] == "HOLD_UNVERIFIED_END_TO_END"
            and evidence["locally_verified_columns_are_sufficient"] is None
            and evidence["new_evidence_ddl_needed"] is None, "unverified evidence marked conclusive")
    bodies = {lane: verify_pair(lane, plan["stages"][lane], args.ecpg) for lane in ("g5", "g3")}
    if args.verified_sources is None:
        print("Raw owner-source reproduction: NOT_RUN (no input directory)")
    else:
        verify_sources(args.verified_sources, bodies, evidence)
    print("G5 schedule and 09 binder raw inputs unadopted; HOLD_NON_APPLY; live PG17 NOT_RUN.")


if __name__ == "__main__":
    main()
