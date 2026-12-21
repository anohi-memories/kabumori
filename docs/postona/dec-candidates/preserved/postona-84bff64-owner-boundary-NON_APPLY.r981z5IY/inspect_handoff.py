"""Read the 84bff64 alternate candidate and its immediate call boundaries offline."""
import hashlib
import json
from pathlib import Path
import re
import sys
import tarfile

ROOT = Path(__file__).resolve().parent
CANDIDATE = ROOT / "candidate"
sys.path.insert(0, str(CANDIDATE))
from verify_g3_restore_inputs import require, sha
from verify_g5_forward12_daily_dependencies import body, ordered

HEAD = "84bff64e28a989fc63b1632164947cfb8cd57ffd"
DEVELOPER = Path("/Users/yuya/Developer")
BUNDLE = DEVELOPER / "postona-g5-stage12-13-84bff64-NON_APPLY.bundle"
ANCHOR = "postona-x-issuance-recovery-e7f7c10-p2-NON_APPLY"
ARCHIVE = DEVELOPER / ANCHOR / (ANCHOR + ".tar.gz")
PROJECTION = Path("/tmp/postona-B-initial-install-NON_APPLY.IGEMWeTg/final-replay/dccb-projection/"
                  "checks/x-atomic-issue/atomic-final/sql/12-g5-orchestrate.NON_APPLY.sql")
CONTEXT = "postona_x_generation_context_lock_v1"
WRITER = "postona_x_daily_claim_write_v1"
PRELOCK = "postona_x_claim_write_proof_v1"
BINDER = "postona_x_bind_generation_receipt_v1"
G3_EVIDENCE = "postona_x_new_run_evidence_v1"


def inspect():
    bundle_sha = sha(BUNDLE.read_bytes())
    require(bundle_sha == "748ceb32755a778e5e886a4cd0266d5914aabf76c7600c440c522a52a2b0b970",
            "84bff64 bundle digest differs")
    require(sha(ARCHIVE.read_bytes()) == "6df7964cf43ec4fc95b01fbfdf2aad8deefb960f4cdd39e30fe6121ab2e4f31f",
            "e7f7c10 archive digest differs")

    expected = json.loads((CANDIDATE / "evidence/X-STAGE12-13-TRANSACTION.json").read_bytes())
    auth = (CANDIDATE / "sql/12-g5-orchestrate.NON_APPLY.sql").read_bytes()
    require(sha(auth) == "f251dff0f3b63f2c9272cdb5eb2ddaecf157a7f06bbba62b41ed6bbfb5ead0a4",
            "auth-only SQL drift")
    require(f"CREATE FUNCTION private.{CONTEXT}(".encode() not in auth, "auth-only SQL changed scope")
    shell = (CANDIDATE / "sql/x-generation-context-read-boundary.NON_APPLY.sql").read_text()
    require("POSTONA_X_GENERATION_CONTEXT_BOUNDARY_NON_APPLY" in shell, "candidate file closure missing")
    refusal = shell.split("$closed$")[1]
    refusal_sha = sha(refusal.encode())
    require("POSTONA_X_GENERATION_CONTEXT_BINDING_OR_READBACK_UNADOPTED" in refusal,
            "candidate function does not refuse")

    originals = {}
    with tarfile.open(ARCHIVE, "r:gz") as archive:
        pins = json.load(archive.extractfile(ANCHOR + "/sql/x-issuance-recovery/SOURCE-PINS.NON_APPLY.json"))
        sources = {}
        for label in ("34-08-g3-evidence", "34-09-g5-binder-and-readback",
                      "34-10-g3-write", "dccb-13-g3-invoker"):
            row = pins[label]
            pin = row["pin"]
            suffix = ".RAW.sql" if row["raw_verified"] else ".PROJECTION.sql"
            data = archive.extractfile(ANCHOR + "/raw-sources/" + label + suffix).read()
            if row["raw_verified"]:
                blob = hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()
                require((len(data), blob, sha(data)) == (pin["bytes"], pin["blob"], pin["sha256"]),
                        f"{label}: fixed raw pin differs")
                originals[label] = {k: pin[k] for k in ("commit", "path", "sha256", "blob")}
            else:
                require(sha(data) == pin["projection_sha256"] and sha(data) != pin["sha256"],
                        "09 projection classification differs")
            sources[label] = data.decode()

    g3 = sources["34-10-g3-write"]
    planned_writer = expected["transaction_evidence"]["g3_write"]["pin"]
    require(all(originals["34-10-g3-write"][field] == planned_writer[field]
                for field in ("path", "blob", "sha256")),
            "stage 10 recovered bytes are from a different planned dependency")
    stage13 = sources["dccb-13-g3-invoker"]
    context_pin = "73c82aace742cadb189fd6f25e38a5e2b5aa90e24948e19a381093c502326630"
    ordered(stage13, [f"to_regprocedure('private.{CONTEXT}(uuid)')", context_pin,
                      f"v_result := private.{CONTEXT}(p_intent_id)"], "stage 13 caller pin")
    require(context_pin != refusal_sha, "closed body must not satisfy stage 13")

    stage12_projection = PROJECTION.read_bytes()
    require(sha(stage12_projection) == "9eb03f5e917bf7ff8f2dede7f4dce8cfbf341dea3b86b148552afc4b701fa84f",
            "stage 12 projection changed")
    review = stage12_projection.decode()
    writer = body(g3, WRITER)
    ordered(review, [f"to_regprocedure('private.{WRITER}(uuid)')", sha(writer.encode()),
                     "p.proowner<>(CURRENT_USER::pg_catalog.regrole)::oid"], "projected G5 to G3 writer")
    ordered(review, ["private.account_lifecycle_service_state_refusal(s.owner_id,'x_autopost')",
                     "FOR NO KEY UPDATE OF mr;", "FOR SHARE OF ds;", "FOR SHARE OF dc;",
                     f"v_result := private.{WRITER}(s.schedule_binding_id);"],
            "projected receipt before durable locks")
    ordered(writer, [f"p := private.{PRELOCK}(p_schedule);",
                     "g4->>'writerXid'", "v_xid::text",
                     "pg_catalog.pg_backend_pid()::text,SESSION_USER::text,v_parent_sha",
                     "pg_catalog.pg_advisory_xact_lock(", "FOR UPDATE OF s;", "FOR UPDATE OF w;",
                     "INSERT INTO postona_x_resv.ai_personal_daily_x_new_evidence_v1",
                     f"PERFORM private.{BINDER}(v_run.run_id,(p->>'receipt')::uuid);"],
            "raw G3 write consumes upper evidence before its row locks")
    ordered(writer, ["v_previous_owner=v_owner", "pg_catalog.pg_has_role(v_previous_owner,v_owner,'MEMBER')",
                     "NOT pg_catalog.has_function_privilege(v_previous_owner,v_self,'EXECUTE')",
                     "pg_catalog.has_function_privilege(SESSION_USER,v_self,'EXECUTE')"],
            "raw G3 write relative roles and exact EXECUTE")

    projected09 = sources["34-09-g5-binder-and-readback"]
    proof = body(projected09, PRELOCK)
    binder = body(projected09, BINDER)
    facts = {}
    for name, parameters, function in ((PRELOCK, "uuid", proof), (BINDER, "uuid,uuid", binder)):
        digest = sha(function.encode())
        ordered(g3, [f"to_regprocedure('private.{name}({parameters})')", digest],
                f"{name} body agrees with pinned stage 10 prerequisite")
        facts[f"private.{name}({parameters})"] = digest
    ordered(proof, ["w.schedule_id=p_schedule AND w.writer_xid=v_xid",
                    "w.writer_pid=pg_catalog.pg_backend_pid() AND w.writer_login=SESSION_USER",
                    "p->'verifiedG4'", "RETURN p;"], "owner-scoped prelock witness read")
    g3_new = body(sources["34-08-g3-evidence"], G3_EVIDENCE)
    ordered(binder, [f"v_witness_body CONSTANT text := '{sha(g3_new.encode())}'",
                     f"private.{G3_EVIDENCE}(p_run_id)", "v_proof->>'writer_xid'",
                     "v_proof->>'writer_pid'", "v_proof->>'writer_login'",
                     "w.writer_xid=v_xid", "v_proof->>'upper_proof_sha256'",
                     "FROM private.postona_ai_mock_capacity_receipt_v1 r",
                     "INSERT INTO private.postona_ai_generation_provider_links_v1"],
            "binder validates G3 new-evidence exact body and same transaction")
    ordered(g3_new, ["e.run_id=p_run_id AND e.writer_xid=v_xid",
                     "e.writer_pid=pg_catalog.pg_backend_pid()", "e.writer_login=SESSION_USER"],
            "G3 new-evidence current transaction")
    require(re.search(r"\bFOR\s+(?:NO\s+KEY\s+)?(?:UPDATE|(?:KEY\s+)?SHARE)\b|\bpg_advisory_", binder,
                      re.I) is None, "direct lock appeared in the pinned binder body")

    return {
        "head": HEAD, "bundle_sha256": bundle_sha, "exact_originals": originals,
        "stage13_requires_body": context_pin, "bundle_closed_context_body": refusal_sha,
        "stage10_writer_body": sha(writer.encode()), "stage08_evidence_body": sha(g3_new.encode()),
        "stage09_projected_function_bodies_matching_stage10_raw_pins": facts,
        "stage09_full_raw_verified": False, "stage12_full_raw_verified": False,
        "prelock_owner_handoff_for_state_consent_receipt_verified": False,
        "decision": "HOLD_NON_APPLY", "physical_pg17": "NOT_RUN", "authorizes_execution": False,
    }


if __name__ == "__main__":
    print(json.dumps(inspect(), indent=2, sort_keys=True))
