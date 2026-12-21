"""Offline verification of the G5 authorization portion of forward 12."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

from verify_g3_restore_inputs import plan_inputs, require, sha

ROOT = Path(__file__).resolve().parent
STAGE_NAME = "private.postona_x_daily_g5_lifecycle_v1"
ADAPTER_BODY_SHA256 = "b1157de7d83072108f809347adcafed06fcd7bbe62b1b6d79e6a78f837e8dbfe"


def verify_bytes(raw, pin):
    blob = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
    require((len(raw), blob, sha(raw)) == (pin["bytes"], pin["blob"], pin["sha256"]),
            f"size, Git blob or SHA-256 mismatch: {pin['path']}")


def read_source(store, pin):
    path = f"{pin['commit']}:{pin['path']}"
    env = {key: val for key, val in os.environ.items() if not key.startswith("GIT_")}
    env.update(GIT_ALLOW_PROTOCOL="", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL="/dev/null")
    raw = subprocess.check_output(
        ["git", "--no-lazy-fetch", "--no-replace-objects", "-C", str(store), "cat-file", "blob", path],
        env=env,
    )
    verify_bytes(raw, pin)
    definition = re.search(
        rb"^create function private\." + re.escape(pin["function"].encode())
        + rb"\([^\n]*\)\n[^\n]*?\s+as\s+\$\$(.*?)\$\$;",
        raw, re.M | re.S,
    )
    require(definition is not None and sha(definition[1]) == pin["prosrc_sha256"],
            f"source prosrc mismatch: {pin['function']}")
    return pin["prosrc_sha256"]


def check_statements(sql):
    pattern = (
        r"^(DO \$([a-z_]+)\$.*?^\$\2\$;|CREATE FUNCTION " + re.escape(STAGE_NAME)
        + r"\(.*?^\$adapter\$;|(?:BEGIN |REVOKE |ROLLBACK)[^;]*;)"
    )
    matches = list(re.finditer(pattern, sql, re.M | re.S))
    labels = [item[2] or item[1].split()[0].rstrip(";") for item in matches]
    require(labels == ["BEGIN", "non_apply", "preflight", "CREATE", "REVOKE", "postflight", "ROLLBACK"],
            "forward 12 requires the hard refusal and the exact outer statement order")
    offset = 0
    for item in matches:
        require(all(not line.strip() or line.lstrip().startswith("--")
                    for line in sql[offset:item.start()].splitlines()), "unrecognized top-level SQL")
        offset = item.end()
    require(not sql[offset:].strip(), "unexpected statement after ROLLBACK")
    require(re.sub(r"\s+", " ", matches[1][1]) ==
            "DO $non_apply$ BEGIN RAISE EXCEPTION 'POSTONA_X_G5_FORWARD12_NON_APPLY' "
            "USING ERRCODE = '42501'; END; $non_apply$;", "hard refusal must be unconditional")
    require(matches[-1][1] == "ROLLBACK;", "forward 12 must end in ROLLBACK")
    return [item[1] for item in matches]


def check_adapter(sql):
    statements = check_statements(sql)
    signature, body, _ = statements[3].split("$adapter$")
    require(" ".join(signature.split()) == (
        f"CREATE FUNCTION {STAGE_NAME}( p_user_id uuid, p_workspace_id text, "
        "p_expected_lifecycle_version bigint ) RETURNS boolean LANGUAGE plpgsql VOLATILE "
        "SECURITY INVOKER SET search_path = '' AS"
    ), "adapter declaration must match the exact VOLATILE, existing privileges, return and search_path contract")
    behavior = " ".join(re.sub(r"--[^\n]*", "", body).split())
    require(re.fullmatch(
        r"BEGIN IF p_user_id IS NULL OR p_workspace_id IS NULL "
        r"OR p_expected_lifecycle_version IS NULL OR p_expected_lifecycle_version < 1 "
        r"OR pg_catalog\.current_setting\('transaction_isolation'\) IS DISTINCT FROM 'read committed' "
        r"OR pg_catalog\.current_setting\('transaction_read_only'\) IS DISTINCT FROM 'off' "
        r"OR pg_catalog\.current_setting\('session_replication_role'\) IS DISTINCT FROM 'origin' "
        r"THEN RETURN false; END IF; "
        r"IF private\.account_lifecycle_service_state_refusal\(p_user_id, 'x_autopost'::text\) "
        r"IS NOT NULL THEN RETURN false; END IF; "
        r"RETURN private\.postona_personal_worker_verdict\( p_user_id, p_workspace_id, "
        r"'x_autopost'::text, p_expected_lifecycle_version \) IS NOT DISTINCT FROM 'active'; END;",
        behavior), "adapter must obtain G5 locks before the worker verdict and refuse other results")
    require(sha(body.encode()) == ADAPTER_BODY_SHA256, "adapter body differs from the reviewed prosrc")
    postflight_contract = (
        "DO $postflight$ DECLARE "
        f"v_adapter regprocedure := pg_catalog.to_regprocedure('{STAGE_NAME}(uuid,text,bigint)'); "
        "v_owner oid := (CURRENT_USER::pg_catalog.regrole)::oid; "
        "BEGIN IF NOT EXISTS ( SELECT FROM pg_catalog.pg_proc p "
        "WHERE p.oid = v_adapter AND p.proowner = v_owner AND p.prosecdef IS FALSE "
        "AND p.prokind = 'f' AND p.proretset IS FALSE AND p.provolatile = 'v' "
        "AND p.prorettype = 'boolean'::pg_catalog.regtype::oid "
        "AND p.prolang = (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql') "
        "AND p.proargnames = ARRAY['p_user_id', 'p_workspace_id', 'p_expected_lifecycle_version']::text[] "
        'AND p.pronargdefaults = 0 AND p.proconfig = ARRAY[\'search_path=""\']::text[] '
        "AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc, 'UTF8')), 'hex') "
        f"= '{ADAPTER_BODY_SHA256}' "
        "AND p.proacl = ARRAY[pg_catalog.format('%I=X/%I', CURRENT_USER, CURRENT_USER)::aclitem] "
        ") OR EXISTS ( SELECT FROM pg_catalog.pg_roles r "
        "WHERE r.rolname IN ('anon', 'authenticated', 'service_role', 'authenticator') "
        "AND (pg_catalog.has_function_privilege(r.oid, v_adapter, 'EXECUTE') "
        "OR pg_catalog.pg_has_role(r.oid, v_owner, 'MEMBER')) ) THEN "
        "RAISE EXCEPTION 'POSTONA_X_G5_FORWARD12_ADAPTER_ACL_REFUSED' USING ERRCODE = '42501'; "
        "END IF; END; $postflight$;"
    )
    require(" ".join(statements[5].split()) == postflight_contract,
            "adapter postflight must enforce exact catalog attributes, prosrc and owner ACL")


def check_ecpg(statements, ecpg):
    with tempfile.TemporaryDirectory(prefix="postona-forward12-parser-") as temp:
        source = Path(temp) / "forward12.pgc"
        output = Path(temp) / "forward12.c"
        source.write_text("void verify(void) {\n" + "\n".join("EXEC SQL " + s for s in statements) + "\n}\n")
        subprocess.run([ecpg, "-o", str(output), str(source)], check=True)
        parsed = re.findall(r'\bECPG(?:do|trans)\([^\n]*?"([a-z_ ]+)', output.read_text())
        commands = [entry.split()[0] for entry in parsed]
        require(commands == ["begin", "do", "do", "create", "revoke", "do", "rollback"],
                "ecpg output must contain every outer statement, including CREATE FUNCTION")
        return commands


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--git-store", type=Path, required=True)
    parser.add_argument("--b-overlay", type=Path, required=True)
    parser.add_argument("--ecpg", required=True)
    args = parser.parse_args()
    pins = json.loads((ROOT / "G5-FORWARD12-PINS.NON_APPLY.json").read_bytes())
    raw = (ROOT / pins["review_sql"]["path"]).read_bytes()
    verify_bytes(raw, pins["review_sql"])
    text = raw.decode()
    for source in pins["authorization_sources"]:
        body_sha = read_source(args.git_store, source)
        require(body_sha in text, f"catalog preflight lacks {source['function']} pin")
    check_adapter(text)
    commands = check_ecpg(check_statements(text), args.ecpg)
    plan, _, _ = plan_inputs(args.b_overlay)
    print(json.dumps({
        "source_pins_verified": len(pins["authorization_sources"]), "outer_sql": commands,
        "b_overlay_closed": not plan["profiles"]["B"]["execution_stages"],
        "review_sql_sha256": sha(raw), "adapter_prosrc_sha256": ADAPTER_BODY_SHA256,
        "adapter_catalog_guard": "STATIC_VERIFIED", "state": pins["state"], "authorizes_execution": False,
        "physical_pg17": "NOT_RUN",
    }, indent=2))


if __name__ == "__main__":
    main()
