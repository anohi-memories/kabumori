"""Verify the closed B withdrawal review inputs without a PostgreSQL connection."""
import argparse
from hashlib import sha1, sha256
import json
from pathlib import Path
import re
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
PLAN_SHA = "b869e1ba21a327926703c846bc374efe322a7a84ba737ec0ec7d0f806de2c186"
BASE_MAP_SHA = "9d1e7b7d55c67f090e7575df7193ef35f0203464823563a23e58f9d06677bd7f"
ORDER = ("pending_g5", "pending_g3")
OUTER = re.compile(
    r"^(?:BEGIN|ROLLBACK|DROP FUNCTION [^;\n]+);"
    r"|^DO (?P<tag>\$[a-z]+\$).*?(?P=tag);",
    re.M | re.S,
)
SOURCE = re.compile(
    r"CREATE FUNCTION ([\w.]+)\(\s*(.*?)\s*\) RETURNS jsonb "
    r"LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS \$scope\$",
    re.S,
)


def need(condition, reason):
    if not condition:
        raise ValueError(reason)


def read_pinned(path, digest):
    raw = path.read_bytes()
    need(sha256(raw).hexdigest() == digest, f"{path.name}: SHA-256 mismatch")
    return raw


def inspect_forward(raw, stage):
    text = raw.decode()
    definition = SOURCE.search(text)
    need(definition is not None, "original forward declaration missing")
    name, args = definition.groups()
    types = ",".join("pg_catalog." + arg.split()[1] for arg in args.split(","))
    signature = f"{name}({types})"
    need(signature == stage["qualified_signature"], "original forward signature mismatch")
    need(sha256(raw.split(b"$scope$")[1]).hexdigest() == stage["prosrc_sha256"],
         "original forward body mismatch")
    need(len(raw) == stage["forward"]["bytes"]
         and sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest() == stage["forward"]["blob"],
         "original forward Git blob mismatch")
    return signature


def parse_outer(ecpg, statements):
    with tempfile.TemporaryDirectory(prefix="postona-b-scope-ecpg-") as tmp:
        source = Path(tmp) / "outer.pgc"
        target = Path(tmp) / "outer.c"
        source.write_text("void offline_only(void) {\n" + "\n".join(
            "EXEC SQL " + sql for sql in statements
        ) + "\n}\n")
        subprocess.run([ecpg, "-o", str(target), str(source)], check=True, capture_output=True)
        commands = re.findall(r'\bECPG(?:do|trans)\([^\n]*?"([a-z_ ]+)', target.read_text())
    need([command.split()[0] for command in commands] == ["begin", "do", "do", "drop", "rollback"],
         "unexpected ecpg statement sequence")


def inspect_sql(text, key, stage, peer, ecpg):
    statements = [match[0] for match in OUTER.finditer(text)]
    remaining = re.sub(r"(?m)^--[^\n]*", "", OUTER.sub("", text))
    need(not remaining.strip(), "unexpected outer SQL (including direct GRANT)")
    signature = stage["qualified_signature"]
    hold = (
        f"DO $hold$ BEGIN RAISE EXCEPTION 'POSTONA_B_{key.upper()}_ROLLBACK_NON_APPLY' "
        "USING ERRCODE = '42501'; END $hold$;"
    )
    need(len(statements) == 5 and statements[0] == "BEGIN;"
         and " ".join(statements[1].split()) == hold
         and statements[2].startswith("DO $guard$") and statements[4] == "ROLLBACK;",
         "unconditional NON_APPLY transaction boundary differs")
    need(statements[3] == f"DROP FUNCTION {signature} RESTRICT;", "withdrawal signature or RESTRICT differs")
    guard = statements[2]
    need(not re.search(r"\b(?:GRANT|REVOKE|DROP|ALTER|CREATE|COMMIT|INSERT|UPDATE|DELETE|TRUNCATE)\b",
                       re.sub(r"(?m)^\s*--[^\n]*", "", guard)),
         "guard must only observe")
    for var, type_ in (
        ("owner", "oid"), ("peer_owner", "oid"), ("operator", "oid"), ("auditor", "oid"),
        ("receipt", "jsonb"), ("receipt_sha256", "text"), ("predecessor_sha256", "text"),
        ("outgoing_sha256", "text"),
    ):
        need(f"v_{var} CONSTANT {type_} := NULL;" in guard and f"v_{var} IS NULL" in guard,
             f"unadopted {var} is not closed")
    need(all(fragment in guard for fragment in (
        f"to_regprocedure('{signature}')",
        stage["prosrc_sha256"], stage["forward"]["sha256"], "p.proowner = v_owner",
        "r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole",
        "v_operator = v_auditor", "targetOid", "systemIdentifier", "databaseOid",
        "postmasterStartedUs",
    )), "identity, owner or catalog proof guard differs")
    need(all(f"v_receipt->'{item}' IS DISTINCT FROM 'true'::jsonb" in guard for item in (
        "exclusiveBAdmission", "workerClosed", "readerClosed", "addedExecuteRemoved", "addedUsageRemoved",
    )), "worker/reader closure or added privilege proof differs")
    need(all(fragment in guard for fragment in (
        "a.grantee <> v_owner OR a.grantor <> v_owner OR a.privilege_type <> 'EXECUTE'",
        "pg_catalog.has_function_privilege(r.oid, v_fn, 'EXECUTE')",
        "pg_catalog.pg_has_role(r.oid, v_owner, 'SET')",
    )), "direct or effective EXECUTE guard differs")
    need(all(fragment in guard for fragment in (
        "d.refobjid = v_fn", "d.deptype IN ('e', 'x', 'i', 'P', 'S')",
        "v_actual_outgoing IS DISTINCT FROM v_outgoing_sha256",
        *stage["source_relations"],
    )), "dependency guard differs")
    need(f"v_receipt->>'predecessorKind' IS DISTINCT FROM '{stage['requires_predecessor']}'" in guard
         and "v_receipt->>'predecessorSha256' IS DISTINCT FROM v_predecessor_sha256" in guard,
         "predecessor receipt guard differs")
    if key == ORDER[0]:
        need(peer["qualified_signature"] in guard and peer["prosrc_sha256"] in guard
             and "POSTONA_B_SCOPE_G5_BEFORE_G3" in guard, "G3 must remain present during G5")
    else:
        need("p.proname = 'postona_x_pending_claim_g5_scope_v1'" in guard
             and "POSTONA_B_SCOPE_G3_REQUIRES_G5_ABSENT" in guard, "G5 must be absent after its confirmed step")
    parse_outer(ecpg, statements)


def verify(root, order, ecpg):
    plan = json.loads(read_pinned(HERE / "MANIFEST.NON_APPLY.json", PLAN_SHA))
    existing = json.loads(read_pinned(
        root / "sql/x-b-issuance-review/MANIFEST.NON_APPLY.json", BASE_MAP_SHA
    ))
    slot = existing["review_slots"]["rollback"]
    need(tuple(order) == tuple(plan["review_order"]) == ORDER == tuple(slot["order"][:2])
         and plan["placement"] == slot["after"] and plan["before"] == slot["before"],
         "scope withdrawal order differs from fixed B slot")
    need(plan["authorizes_execution"] is False and plan["execution_stages"] == []
         and all(pin is None for pin in plan["approved_inputs"].values()),
         "unadopted input or execution stage enabled")
    verified = []
    for key, peer_key in (ORDER, ORDER[::-1]):
        stage = plan["stages"][key]
        previous = existing["stages"][key]
        need(stage["approved_execution_sha256"] is None
             and all(stage[k] == previous[k] for k in ("forward", "prosrc_sha256", "owner_lane"))
             and stage["function"] == previous["signature"], "forward and withdrawal pins do not correspond")
        forward = read_pinned(root / stage["forward"]["path"], stage["forward"]["sha256"])
        inspect_forward(forward, stage)
        path = root / "sql/x-pending-scope-withdrawal" / stage["rollback"]["path"]
        inspect_sql(path.read_text(), key, stage, plan["stages"][peer_key], ecpg)
        read_pinned(path, stage["rollback"]["sha256"])
        verified.append({"stage": key, "signature": stage["function"], "sha256": stage["rollback"]["sha256"]})
    return verified


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate-root", type=Path, default=HERE.parents[1])
    parser.add_argument("--ecpg", default="ecpg")
    parser.add_argument("--order", nargs=2, default=ORDER)
    args = parser.parse_args()
    evidence = {"authorizes_execution": False, "execution_stages": [], "physical_pg17": "NOT_RUN"}
    try:
        records = verify(args.candidate_root, args.order, args.ecpg)
    except (OSError, ValueError, KeyError, IndexError, subprocess.CalledProcessError) as error:
        print(json.dumps({**evidence, "decision": "REFUSED", "reason": str(error)}))
        return 1
    print(json.dumps({**evidence, "decision": "HOLD_NON_APPLY", "verified": records}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
