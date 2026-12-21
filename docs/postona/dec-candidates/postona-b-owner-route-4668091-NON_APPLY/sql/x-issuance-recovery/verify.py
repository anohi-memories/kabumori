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
RAW = (
    ("capacity", "capacity.sql", ("receipt_id uuid NOT NULL UNIQUE", "issuer_xid xid8 NOT NULL")),
    ("c433_link", "c433_link.sql", ("issued_xid xid8 NOT NULL", "UNIQUE (capacity_receipt_id,provider)")),
    ("34-08-g3-evidence", "34-08-g3-evidence.RAW.sql",
     ("schedule_id uuid NOT NULL UNIQUE", "writer_xid xid8 NOT NULL",
      "JOIN postona_x_resv.ai_personal_daily_runs_v1 r ON r.run_id=e.run_id")),
    ("34-10-g3-write", "34-10-g3-write.RAW.sql",
     ("INSERT INTO postona_x_resv.ai_personal_daily_runs_v1",
      "INSERT INTO postona_x_resv.ai_personal_daily_x_new_evidence_v1",
      "PERFORM private.postona_x_bind_generation_receipt_v1")),
)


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


def verify_sources(directory):
    pins = json.loads((ROOT / "SOURCE-PINS.NON_APPLY.json").read_bytes())
    for key, filename, anchors in RAW:
        source = pins[key]
        pin = source["pin"]
        raw = (directory / filename).read_bytes()
        blob = sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
        require(source["raw_verified"] is True and (len(raw), blob, digest(raw)) ==
                (pin["bytes"], pin.get("blob", pin.get("oid")), pin["sha256"]),
                f"owner raw source pin differs: {key}")
        ordered = raw.decode()
        for anchor in anchors:
            _, found, ordered = ordered.partition(anchor)
            require(found, f"owner raw anchor missing for {key}: {anchor}")
        print(f"{key}: exact raw source and ordered anchors verified")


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
    for lane in ("g5", "g3"):
        verify_pair(lane, plan["stages"][lane], args.ecpg)
    if args.verified_sources is None:
        print("Raw owner-source reproduction: NOT_RUN (no input directory)")
    else:
        verify_sources(args.verified_sources)
    print("G5 schedule and 09 binder raw inputs unadopted; HOLD_NON_APPLY; live PG17 NOT_RUN.")


if __name__ == "__main__":
    main()
