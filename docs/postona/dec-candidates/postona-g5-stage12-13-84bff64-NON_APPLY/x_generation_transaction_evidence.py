"""Static checks of the pinned G5 receipt and the stage 12 transaction projection."""
import re

from verify_g3_restore_inputs import require, sha
from verify_g5_forward12_daily_dependencies import body, ordered

CAPACITY_WRITER = "postona_ai_mock_capacity_claim_v1"
OBSERVER = "postona_ai_pg17_a09_observe_live"
CONSENT_WRAPPER = "postona_ai_daily_consent_observe_v5"
FIXTURE_LOCK = "postona_ai_pg17_a09_locked"
RECEIPT = "private.postona_ai_mock_capacity_receipt_v1"
G3_WRITE = "private.postona_x_daily_claim_write_v1"


def check_receipt_and_observer(capacity, observer):
    """Verify what the original issuer and A observer actually attest."""
    writer = body(capacity, CAPACITY_WRITER)
    pins = {}
    for name, signature in ((CONSENT_WRAPPER, "uuid"), (OBSERVER, "uuid"),
                            (FIXTURE_LOCK, "uuid,text,text")):
        pin = sha(body(observer, name).encode())
        require(f"('private.{name}({signature})', '{pin}')" in writer,
                f"capacity issuer's A observer body pin differs: {name}")
        pins[f"private.{name}({signature})"] = pin
    ordered(capacity, [f"CREATE TABLE {RECEIPT} (", "singleton boolean PRIMARY KEY",
                       "receipt_id uuid NOT NULL UNIQUE", "generation_run_id uuid NOT NULL UNIQUE",
                       "issuer_xid xid8 NOT NULL", "BEFORE UPDATE OR DELETE OR TRUNCATE",
                       "ENABLE ALWAYS TRIGGER mock_generation_receipt_immutable;"],
            "capacity receipt identity")
    ordered(writer, ["v_xid := pg_catalog.pg_current_xact_id_if_assigned();",
                     "v_request.writer_xid IS DISTINCT FROM v_xid",
                     "v_request.writer_pid IS DISTINCT FROM pg_catalog.pg_backend_pid()",
                     "account_lifecycle_service_state_refusal(v_request.owner_id,'x_autopost')",
                     f"FROM private.{CONSENT_WRAPPER}(v_request.owner_id)",
                     f"FROM {RECEIPT} r WHERE r.singleton FOR UPDATE OF r;",
                     "RETURN QUERY SELECT 'existing'::text", "RETURN;",
                     f"INSERT INTO {RECEIPT} AS r (", "receipt_id,generation_run_id,issuer_xid",
                     "pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),v_xid",
                     "RETURN QUERY SELECT 'inserted_pending_commit'::text"], "capacity writer")
    ordered(capacity, ["p.oid = pg_catalog.to_regprocedure('private.account_lifecycle_service_state_refusal(uuid,text)')",
                       "LANGUAGE plpgsql VOLATILE SECURITY DEFINER", "v_owner CONSTANT name := NULL",
                       "CURRENT_USER IS DISTINCT FROM v_owner", "SESSION_USER IS DISTINCT FROM v_login",
                       "p.proowner IS DISTINCT FROM pg_catalog.to_regrole(v_owner)::oid",
                       "p.prosecdef IS DISTINCT FROM false"], "relative G5 owner and A observer pin")
    live = body(observer, OBSERVER)
    ordered(body(observer, CONSENT_WRAPPER), [f"FROM private.{OBSERVER}(p_owner_id)"], "A consent wrapper")
    ordered(live, ["FROM postona_common_stop.controls AS c", "FOR UPDATE OF c;",
                   "postona_g4_x_oauth.lock_workspace(v_workspace);",
                   "JOIN postona_g4_x_oauth.connections AS g4", "FOR SHARE OF sa, g4;",
                   "FROM private.postona_ai_durable_state_v1 AS d", "FOR SHARE OF d;",
                   "FROM private.postona_ai_durable_consents_v1 AS a", "FOR SHARE OF a;"],
            "A fixture observer's direct locks")
    return {
        "issuer": f"private.{CAPACITY_WRITER}(uuid)",
        "issuer_xid": "xid8 assigned by server in issuing transaction; inserted_pending_commit is provisional",
        "receipt": RECEIPT, "receipt_mutation": "immutable singleton; unique receipt and generation IDs",
        "observer_prosrc_pins": pins,
        "observer_cross_owner_direct_locks": [
            "postona_common_stop.controls FOR UPDATE", "postona_g4_x_oauth workspace",
            "public.social_accounts and postona_g4_x_oauth.connections FOR SHARE",
        ],
        "observer_role": "A-specific INVOKER under the issuer's pinned owner; no stage 12 handoff or COMMIT proof",
    }


def check_transaction_branches(review_body):
    """Trace the distinct existing and new branches in the fixed review projection."""
    ordered(review_body, [
        "SESSION_USER IS DISTINCT FROM v_claim_login",
        "pg_catalog.current_setting('transaction_isolation') <> 'read committed'",
        "pg_catalog.current_setting('transaction_read_only') <> 'off'",
        "v_xid := pg_catalog.pg_current_xact_id();",
        "postona_x_generation_schedule_binding_v1(p_schedule_binding_id)",
        "account_lifecycle_service_state_refusal(s.owner_id,'x_autopost')",
        f"FROM {RECEIPT} mr",
        "mr.receipt_id=s.receipt_id FOR NO KEY UPDATE OF mr;",
        "ap.consent_id=r.consent_id FOR KEY SHARE OF ap;",
        "r.issuer_xid=v_xid OR a.approval_xid=v_xid",
        "pg_catalog.pg_xact_status(r.issuer_xid) IS DISTINCT FROM 'committed'",
        "pg_catalog.pg_xact_status(a.approval_xid) IS DISTINCT FROM 'committed'",
        "pg_catalog.pg_visible_in_snapshot(r.issuer_xid,pg_catalog.pg_current_snapshot()) IS NOT TRUE",
        "pg_catalog.pg_visible_in_snapshot(a.approval_xid,pg_catalog.pg_current_snapshot()) IS NOT TRUE",
        "l.issued_xid=v_xid OR pg_catalog.pg_xact_status(l.issued_xid) IS DISTINCT FROM 'committed'",
        "pg_catalog.pg_visible_in_snapshot(l.issued_xid,pg_catalog.pg_current_snapshot()) IS NOT TRUE",
        "IF l.provider_run_id IS NOT NULL THEN",
        "v_result := private.postona_x_claim_committed_read_v1(s.schedule_binding_id);",
        "POSTONA_X_FINAL_EXISTING_UNPROVEN", "RETURN v_result;",
        "'generationRunId',r.generation_run_id", "'receiptXid',r.issuer_xid::text",
        "INSERT INTO private.postona_x_claim_g5_witness_v1(schedule_id,writer_xid,writer_pid,writer_login,payload)",
        "VALUES (s.schedule_binding_id,v_xid,pg_catalog.pg_backend_pid(),SESSION_USER,v_parent);",
        "postona_common_stop.x_daily_claim_lock_v1(s.schedule_binding_id)",
        "(s.schedule_binding_id::text,v_xid::text,pg_catalog.pg_backend_pid()::text,SESSION_USER::text)",
        "'x-claim-g4-observation-v1'", "v_observed->>'generation' IS DISTINCT FROM s.connection_generation",
        "v_observed->>'parentSha256'", "FOR SHARE OF ds;", "FOR SHARE OF dc;",
        "v_locked_terms IS DISTINCT FROM v_terms", "IF pg_catalog.clock_timestamp()>=s.closes_before THEN",
        "SET payload=v_parent || pg_catalog.jsonb_build_object('verifiedG4',v_observed)",
        "AND w.writer_pid=pg_catalog.pg_backend_pid() AND w.writer_login=SESSION_USER",
        f"v_result := {G3_WRITE}(s.schedule_binding_id);",
        "v_result->>'outcome' IS DISTINCT FROM 'inserted_pending_commit'",
        "v_result->>'occurrence' IS DISTINCT FROM s.slot_id::text",
        "DELETE FROM private.postona_x_claim_g5_witness_v1",
        "IF pg_catalog.clock_timestamp()>=s.closes_before THEN", "RETURN v_result;",
    ], "G5 stage 12 branch and transaction order")
    forbidden = (CAPACITY_WRITER, "postona_ai_mock_capacity_first_delivery_v1", OBSERVER, CONSENT_WRAPPER)
    require(not any(re.search(r"\b" + name + r"\s*\(", review_body) for name in forbidden),
            "stage 12 must not call the shared issuer or the cross-owner A fixture observer")
    tail = review_body.split(f"v_result := {G3_WRITE}(s.schedule_binding_id);", 1)[1]
    calls = set(re.findall(r"\b(?:[a-z0-9_]+\.)[a-z0-9_]+(?=\()", tail))
    require(calls == {"pg_catalog.pg_backend_pid", "pg_catalog.clock_timestamp"}
            and re.search(r"\bFOR\s+(?:NO\s+KEY\s+)?(?:UPDATE|(?:KEY\s+)?SHARE)\b", tail, re.I) is None,
            "a new call or row lock appears after the G3 write")
    require(re.search(r"\bEXCEPTION\s+WHEN\b", review_body, re.I) is None,
            "stage 12 must propagate a failed G3 write/bind")
    return {
        "existing": "committed visible receipt, approval and provider link; return through existing reader before witness",
        "existing_call_context": "explicit same claim LOGIN, READ COMMITTED and read-write, not independent ACK recovery",
        "new": "G5 witness keyed by schedule/top XID/backend/LOGIN; sealed G4 proof before G3 write",
        "post_g3": "same witness cleanup and final clock; direct call set checked on this projection only",
        "bind_atomicity": "G3 stage 10 and G5 stage 09 raw bodies and installed behavior still required",
    }
