"""Compare closed candidates to an independent SQL archive before offline source checks."""
import argparse
from hashlib import sha1, sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parent
# Fixed pre-followup archive. The candidate manifest cannot select this source
# or change its identity. These four SQL blobs also match the initial 31bcd7d.
TRUSTED_ARCHIVE_ROOT = "postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY"
TRUSTED_ARCHIVE_SHA256 = "6df7964cf43ec4fc95b01fbfdf2aad8deefb960f4cdd39e30fe6121ab2e4f31f"
TRUSTED_ARCHIVE_BYTES = 193030
TRUSTED_SQL_HEAD = "e7f7c10bc2b25832add115f16b5f243a61c6e769"
TRUSTED_SQL_TREE = "480a4d757a40568895140a38b9655ecc14fbd31a"
SQL_PREFIX = "sql/x-issuance-recovery"
SQL_FILES = {
    "g5": {"forward": "01-g5-forward.NON_APPLY.sql", "rollback": "01-g5-rollback.NON_APPLY.sql"},
    "g3": {"forward": "02-g3-forward.NON_APPLY.sql", "rollback": "02-g3-rollback.NON_APPLY.sql"},
}
# Pin the complete ACL contract, including observed state, proposed bounds
# and stop/withdrawal policy. This is an offline contract only.
READER_ACL_SHA256 = "7d869b1bc3f86f8a5a3a88f1fa27b7ef48b5b7a842363c9625b9efa784ba9b32"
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

UNVERIFIED = {
    "g5_schedule": ("34-01-g5-schedule-prefix", "dccb-01-g5-schedule-prefix"),
    "g5_binder": ("34-09-g5-binder-and-readback",),
}
# Lex the fixed PL/pgSQL reader subset. Quoted identifiers, block comments,
# alternative JSON operators and dynamic SQL require a new review contract.
TOKEN = re.compile(r"\s+|--[^\n]*|'(?:''|[^'\\])*'|[a-z_][a-z_0-9]*|[0-9]+|->>|::|:=|<>|[.,();=~<>]",
                   re.ASCII | re.I)
CATALOG_RANGES = (
    "from pg_catalog . pg_roles r where",
    "from pg_catalog . pg_database d where",
    "from pg_catalog . pg_control_system ( ) s )",
)
CATALOG_FIELDS = {
    "r": {"rolname", "rolcanlogin", "rolsuper", "rolbypassrls", "rolcreaterole"},
    "d": {"oid", "datname"}, "s": {"system_identifier"},
}
CATALOG_FUNCTIONS = {
    "pg_has_role", "current_setting", "pg_current_xact_id_if_assigned", "pg_is_in_recovery",
    "inet_server_addr", "pg_postmaster_start_time", "current_database", "pg_xact_status",
    "pg_visible_in_snapshot", "pg_current_snapshot",
}
DATA_FUNCTIONS = {
    "jsonb_build_object", "pg_xact_status", "pg_visible_in_snapshot",
    "pg_current_snapshot", "pg_backend_pid",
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
# The source writer supplies these additional keys to other owner contracts.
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


def unique_fields(pairs):
    record = {}
    for key, value in pairs:
        require(key not in record, f"duplicate manifest key: {key}")
        record[key] = value
    return record


def verify_candidate_sql_inventory(directory):
    """Require the fixed SQL filenames and no opaque paths in this directory."""
    expected = {name for pair in SQL_FILES.values() for name in pair.values()}
    found = set()

    def unreadable(error):
        raise error

    try:
        for folder, dirs, files in os.walk(directory, onerror=unreadable, followlinks=False):
            for name in (*dirs, *files):
                sql_name = name.lower().endswith(".sql")
                if not sql_name and name not in dirs:
                    continue
                path = Path(folder) / name
                relative = path.relative_to(directory).as_posix()
                mode = path.lstat().st_mode
                require(not stat.S_ISLNK(mode), f"candidate directory symbolic link: {relative}")
                if sql_name:
                    require(stat.S_ISREG(mode), f"candidate SQL is not a regular file: {relative}")
                    found.add(relative)
    except OSError as error:
        raise SystemExit(f"candidate SQL inventory could not be read: {error}")
    require(not found - expected, f"undeclared candidate SQL: {', '.join(sorted(found - expected))}")
    require(not expected - found, f"missing candidate SQL: {', '.join(sorted(expected - found))}")


def trusted_sql(archive):
    require(archive.is_file(), "independent SQL anchor archive is missing")
    require(archive.stat().st_size == TRUSTED_ARCHIVE_BYTES, "independent SQL anchor archive length differs")
    raw = archive.read_bytes()
    require(len(raw) == TRUSTED_ARCHIVE_BYTES and digest(raw) == TRUSTED_ARCHIVE_SHA256,
            "independent SQL anchor archive SHA-256 differs")
    try:
        with tarfile.open(fileobj=BytesIO(raw), mode="r:gz") as fixed:
            def read_member(relative):
                name = f"{TRUSTED_ARCHIVE_ROOT}/{relative}"
                members = [member for member in fixed.getmembers() if member.name == name]
                require(len(members) == 1 and members[0].isfile(),
                        f"independent SQL anchor member missing or ambiguous: {relative}")
                return fixed.extractfile(members[0]).read()

            require(read_member("HEAD.txt") == (TRUSTED_SQL_HEAD + "\n").encode()
                    and read_member("TREE.txt") == (TRUSTED_SQL_TREE + "\n").encode(),
                    "independent SQL anchor commit/tree differs")
            return {lane: {direction: read_member(f"{SQL_PREFIX}/{name}")
                           for direction, name in pair.items()}
                    for lane, pair in SQL_FILES.items()}
    except (OSError, tarfile.TarError) as error:
        raise SystemExit(f"independent SQL anchor could not be read: {error}")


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


def verify_pair(lane, row, fixed_sql, ecpg):
    signature = row["signature"]
    require(all(row[k] is None for k in ("catalog_owner", "effective_acl", "approved_forward_sql_sha256",
                                            "approved_rollback_sql_sha256")), f"{lane}: unexpected adoption")
    for direction in ("forward", "rollback"):
        record = row[direction]
        require(record["path"] == SQL_FILES[lane][direction], f"{lane} {direction}: fixed SQL path differs")
        raw = (ROOT / record["path"]).read_bytes()
        require(raw == fixed_sql[direction], f"{lane} {direction}: independent SQL anchor bytes differ")
        require(digest(raw) == record["sha256"], f"{lane} {direction}: candidate SQL pin differs")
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
            inspect_reader_body(lane, body.decode())
            if lane == "g5":
                require(b"v_schedule CONSTANT jsonb := NULL;" in body, "G5 schedule proof unbound")
            expected = ["begin", "do", "do", "create", "revoke", "do", "rollback"]
        else:
            require(outer[3] == f"DROP FUNCTION {signature} RESTRICT;"
                    and f"= '{row['candidate_prosrc_sha256']}'" in outer[2],
                    f"{lane}: withdrawal target or body guard drift")
            expected = ["begin", "do", "do", "drop", "rollback"]
        parse_outer(ecpg, expected, outer)
        print(f"{record['path']}: full bytes match independent anchor; "
              f"outer {' '.join(expected)}; SHA-256 {record['sha256']}")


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


def lex_reader(body):
    tokens = []
    offset = 0
    while offset < len(body):
        found = TOKEN.match(body, offset)
        require(found is not None, "candidate reader contains unsupported SQL syntax")
        value = found[0]
        offset = found.end()
        if value.isspace() or value.startswith("--"):
            continue
        if value.startswith("'"):
            previous = body[found.start() - 1:found.start()]
            require(not re.fullmatch(r"[a-zA-Z_0-9]", previous)
                    and (not tokens or not tokens[-1].startswith("'")),
                    "ambiguous SQL literal form")
            tokens.append(value)
        else:
            tokens.append(value.lower())
    require(not set(tokens) & {"execute", "perform", "call", "lock", "with", "lateral", "union",
                               "intersect", "except", "only", "tablesample", "using"},
            "candidate reader contains unsupported SQL syntax")
    return tokens


def inspect_reader_body(lane, body):
    tokens = lex_reader(body)
    aliases = RELATIONS[lane]
    alias_names = ("l", "c") if lane == "g5" else ("e", "r")
    declarations = CATALOG_RANGES + tuple(
        f"{side} {aliases[alias][1].replace('.', ' . ')} {alias} {end}"
        for side, alias, end in zip(("from", "join"), alias_names, ("join", "on"))
    )
    ranges = [
        i for i, token in enumerate(tokens)
        if token == "join" or (token == "from" and tokens[i - 2:i] != ["is", "distinct"]
                               and tokens[i - 3:i] != ["is", "not", "distinct"])
    ]
    require(len(ranges) == len(declarations), f"{lane}: undeclared FROM/JOIN or unsupported range syntax")
    range_names = set()
    for index, text in zip(ranges, declarations):
        words = text.split()
        require(tokens[index:index + len(words)] == words, f"{lane}: candidate query alias or relation drift")
        range_names.update(range(index + 1, index + len(words) - 1))
    marker = ["select", "pg_catalog", ".", "jsonb_build_object", "("]
    starts = [i for i in range(len(tokens)) if tokens[i:i + len(marker)] == marker]
    require(tokens.count("select") == len(CATALOG_RANGES) + 1
            and len(starts) == 1 and ranges[-3] < starts[0] < ranges[-2],
            f"{lane}: candidate reader SELECT drift")
    end = tokens.index(";", ranges[-1])
    require(tokens[end + 1:end + 4] == ["return", "v_result", ";"], f"{lane}: unsupported reader terminator")
    actual = {alias: set() for alias in aliases}
    keys = set()
    for i, token in enumerate(tokens):
        if i in range_names:
            continue
        data_query = starts[0] <= i < end
        columns = aliases if data_query else CATALOG_FIELDS
        if token in columns:
            require(tokens[i + 1:i + 2] == ["."], f"{lane}: ambiguous bare alias: {token}")
        if tokens[i + 1:i + 2] == ["."]:
            field = tokens[i + 2]
            if token == "pg_catalog":
                functions = DATA_FUNCTIONS if data_query else CATALOG_FUNCTIONS
                require(field in functions and tokens[i + 3] == "(",
                        f"{lane}: undeclared qualified name: {token}.{field}")
            else:
                require(token in columns, f"{lane}: undeclared alias: {token}")
                if data_query:
                    actual[token].add(field)
                else:
                    require(field in CATALOG_FIELDS[token], f"{lane}: undeclared catalog column: {token}.{field}")
        if token == "prelock_proof":
            require(data_query and lane == "g3" and tokens[i - 2:i] == ["e", "."]
                    and tokens[i + 1] == "->>"
                    and re.fullmatch(r"'[a-z_][a-z_0-9]*'", tokens[i + 2]),
                    "G3 reader: unsupported prelock proof access")
            keys.add(tokens[i + 2][1:-1])
        if token == "->>":
            require((lane == "g3" and tokens[i - 3:i] == ["e", ".", "prelock_proof"])
                    or (lane == "g5" and tokens[i - 1] == "v_schedule" and tokens[i + 1].startswith("'")),
                    f"{lane}: unsupported JSON field access")
    if lane == "g3":
        require(keys == PROOF_READ, "G3 reader: prelock proof key drift")
    for alias, (_, name, expected) in aliases.items():
        require(actual[alias] == set(expected), f"{name}: accessed column drift")


def check_relation(source, name, expected):
    _, found, tail = source.partition(f"CREATE TABLE {name} (\n")
    require(found and "\n);" in tail, f"{name}: exact CREATE TABLE missing")
    ddl = tail.split("\n);", 1)[0]
    typed = dict(re.findall(r"(?m)^  ([a-z_][a-z_0-9]*) ([a-z][a-z0-9]*)\b", ddl))
    require(all(typed.get(k) == t for k, t in expected.items()), f"{name}: declared column/type drift")
    print(f"{name}: {len(expected)} read columns verified")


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


def verify_source_classification(pins, evidence):
    verified = evidence["raw_checked"]
    pending = evidence["unverified_raw"]
    flattened = [key for group in pending.values() for key in group]
    require(len(verified) == len(set(verified)) and set(verified) == set(RAW)
            and len(flattened) == len(set(flattened))
            and set(verified).isdisjoint(flattened)
            and {group: tuple(keys) for group, keys in pending.items()} == UNVERIFIED
            and set(pins) == set(verified) | set(flattened),
            "SOURCE-PINS coverage is not complete and disjoint")
    for key, source in pins.items():
        pin = source["pin"]
        raw = key in RAW
        require(source["raw_verified"] is raw and pin.get("redacted", False) is (not raw)
                and source.get("observed") is None, f"{key}: raw/unverified evidence classification differs")


def verify_sources(directory, pins):
    sources = {}
    for key, filename in RAW.items():
        sources[key] = pinned_raw(directory / filename, pins[key]["pin"], key)
        print(f"{key}: exact raw source verified")
    projections = set()
    for group, keys in UNVERIFIED.items():
        for key in keys:
            pin = pins[key]["pin"]
            require(not any((directory / (key + suffix)).exists() for suffix in (".RAW.sql", ".sql")),
                    f"{key}: unadopted source in raw slot")
            projection = directory / (key + ".PROJECTION.sql")
            projections.add(projection.name)
            if projection.exists():
                raw = projection.read_bytes()
                require((len(raw), digest(raw)) == (pin["projection_bytes"], pin["projection_sha256"]),
                        f"{key}: projection bytes differ")
            print(f"{group}/{key}: UNVERIFIED_RAW (projection excluded from coverage)")
    unknown = {file.name for file in directory.glob("*.sql")} - set(RAW.values()) - projections
    require(not unknown, f"undeclared SQL inputs: {', '.join(sorted(unknown))}")
    for aliases in RELATIONS.values():
        for key, relation, expected in aliases.values():
            check_relation(sources[key], relation, expected)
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
    for key in ("34-08-g3-evidence", "34-10-g3-write"):
        ordered(sources[key], f"{key} owner separation",
                "r.rolcanlogin AND NOT r.rolsuper",
                "pg_catalog.pg_has_role(r.oid,v_previous_owner,'SET') OR pg_catalog.pg_has_role(r.oid,v_owner,'SET')")
    ordered(sources["g3_week"], "G3 runs FORCE RLS",
            "ALTER TABLE postona_x_resv.ai_personal_daily_runs_v1 FORCE ROW LEVEL SECURITY")
    ordered(sources["c433_link"], "G5 link uniqueness", "UNIQUE (capacity_receipt_id,provider)")
    ordered(sources["capacity"], "G5 capacity uniqueness", "receipt_id uuid NOT NULL UNIQUE",
            "generation_run_id uuid NOT NULL UNIQUE")
    print(f"G3 proof: {len(PROOF_READ)} read keys present in {len(PROOF_WRITE)} writer keys")
    check_claim(sources)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trusted-sql-archive", type=Path, required=True)
    parser.add_argument("--ecpg", default="ecpg")
    parser.add_argument("--verified-sources", type=Path)
    args = parser.parse_args()
    plan = json.loads((ROOT / "MANIFEST.NON_APPLY.json").read_bytes(), object_pairs_hook=unique_fields)
    require(plan["decision"] == "HOLD_NON_APPLY" and plan["physical_pg17"] == "NOT_RUN"
            and all(plan[k] is False for k in ("allow_connection", "allow_apply", "allow_rollback"))
            and all(not profile["execution_stages"] for profile in plan["profiles"].values())
            and plan["profiles"]["B"]["fixture_or_A_evidence_allowed"] is False
            and plan["reader_acl"]["granted"] is False and plan["reader_acl"]["effective_login"] is None
            and plan["sql_review_order"] == {"forward": ["g5", "g3"], "rollback": ["g3", "g5"]},
            "manifest closure or forward/rollback order differs")
    reader_contract = json.dumps(plan["reader_acl"], sort_keys=True, separators=(",", ":")).encode()
    require(digest(reader_contract) == READER_ACL_SHA256, "complete reader ACL/stop contract differs")
    require(set(plan["stages"]) == set(SQL_FILES), "fixed SQL stage set differs")
    verify_candidate_sql_inventory(ROOT)
    fixed_sql = trusted_sql(args.trusted_sql_archive)
    print(f"Independent SQL archive verified: HEAD {TRUSTED_SQL_HEAD}, SHA-256 {TRUSTED_ARCHIVE_SHA256}")
    require(plan["physical_validation"] == {"volatility_and_locking": "NOT_RUN",
                                            "real_owner_route_and_effective_acl": "NOT_RUN"},
            "physical owner route or locking result is unobserved")
    sources = plan["source_evidence"]
    evidence = sources["xid_and_scope_evidence"]
    require(sources["source_pins"] == "SOURCE-PINS.NON_APPLY.json"
            and sources["g5_schedule_owner_source_adopted"] is False and sources["g5_x_binder_raw_verified"] is False
            and evidence["status"] == "HOLD_UNVERIFIED_END_TO_END"
            and evidence["locally_verified_columns_are_sufficient"] is None
            and evidence["new_evidence_ddl_needed"] is None, "unverified evidence marked conclusive")
    pins = json.loads((ROOT / "SOURCE-PINS.NON_APPLY.json").read_bytes())
    verify_source_classification(pins, evidence)
    for lane in ("g5", "g3"):
        verify_pair(lane, plan["stages"][lane], fixed_sql[lane], args.ecpg)
    if args.verified_sources is None:
        print("Raw owner-source reproduction: NOT_RUN (no input directory)")
    else:
        verify_sources(args.verified_sources, pins)
    print("G5 schedule and 09 binder raw inputs unadopted; HOLD_NON_APPLY; live PG17 NOT_RUN.")


if __name__ == "__main__":
    main()
