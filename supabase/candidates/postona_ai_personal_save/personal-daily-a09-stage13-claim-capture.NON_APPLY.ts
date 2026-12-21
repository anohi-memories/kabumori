import type { PgSession } from "../../functions/_shared/postona_reservations/postgres_db.ts";
import type { BoundA09XClaim } from "./personal-daily-a09-worker.NON_APPLY.ts";
import { isDailyWriterXid } from "./personal-daily-receipt.NON_APPLY.ts";

type ClaimKey = Parameters<BoundA09XClaim["claimOnce"]>[0];

// These are admission pins, not observed evidence.
type Target = Readonly<{
  login: string;
  databaseOid: number;
  systemIdentifier: string;
  postmasterStartedAtUs: string;
}>;

export type A09Stage13CaptureTransport = Readonly<{
  mode: "offline-stage13-capture" | "offline-stage13-scope";
  target: Target;
  borrow(): Promise<
    Readonly<
      Pick<PgSession, "client"> & {
        readyForQuery: string;
        discard(): Promise<void>;
      }
    >
  >;
}>;

type ObservedTransaction =
  & Target
  & Readonly<{
    backendPid: number;
    connectionId: string;
    topXid: string;
  }>;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const POSITIVE_TEXT = /^[1-9][0-9]{0,19}$/u;
const BEGIN = "BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE";
const CLAIM_BODY =
  "5319155370ac040fd64c8410b7178c235f40f8591b8ed23b69513e907156e540";

const PEER = `
WITH peer AS MATERIALIZED (
  SELECT SESSION_USER::text AS login, d.oid::bigint AS db_oid,
    s.system_identifier::text AS system_id, pg_catalog.pg_backend_pid() AS pid,
    a.pid::text || ':' ||
      ((EXTRACT(EPOCH FROM a.backend_start) * 1000000)::bigint)::text AS connection_id,
    ((EXTRACT(EPOCH FROM pg_catalog.pg_postmaster_start_time()) * 1000000)::bigint)::text AS started_us
  FROM pg_catalog.pg_stat_activity a
  CROSS JOIN pg_catalog.pg_database d
  CROSS JOIN pg_catalog.pg_control_system() s
  WHERE a.pid = pg_catalog.pg_backend_pid() AND d.datname = pg_catalog.current_database()
    AND CURRENT_USER = SESSION_USER
    AND pg_catalog.current_setting('server_version_num')::integer / 10000 = 17
    AND pg_catalog.current_setting('transaction_isolation') = 'read committed'
    AND pg_catalog.current_setting('transaction_read_only') = 'off'
    AND pg_catalog.current_setting('row_security') = 'on'
    AND NOT pg_catalog.pg_is_in_recovery() AND pg_catalog.inet_server_addr() IS NULL
    AND EXISTS (
      SELECT FROM pg_catalog.pg_roles r WHERE r.rolname = SESSION_USER AND r.rolcanlogin
        AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole)
    )
)`;

const PROBE = PEER + `
SELECT login, db_oid, system_id, started_us, pid, connection_id,
       pg_catalog.pg_current_xact_id()::text
FROM peer
WHERE login = $1::text AND db_oid = $2::oid::bigint
  AND system_id = $3::text AND started_us = $4::text
  AND pg_catalog.pg_current_xact_id_if_assigned() IS NULL`;

const CLAIM = PEER + `
, same_writer AS MATERIALIZED (
  SELECT peer.*, $8::uuid AS requested_schedule,
         pg_catalog.pg_current_xact_id_if_assigned()::text AS top_xid
  FROM peer
  WHERE login = $1::text AND db_oid = $2::oid::bigint
    AND system_id = $3::text AND started_us = $4::text
    AND pid = $5::integer AND connection_id = $6::text
    AND pg_catalog.pg_current_xact_id_if_assigned() = $7::xid8
    AND EXISTS (
      SELECT FROM pg_catalog.pg_proc p
      WHERE p.oid = pg_catalog.to_regprocedure('private.postona_ai_personal_daily_claim_v1(uuid)')
        AND NOT p.prosecdef AND p.provolatile = 'v' AND p.proretset
        AND p.proconfig = ARRAY['search_path=""']::text[]
        AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc, 'UTF8')), 'hex') = '${CLAIM_BODY}'
    )
)
SELECT w.login, w.db_oid, w.system_id, w.started_us, w.pid, w.connection_id, w.top_xid,
       c.outcome, c.run_id::text, c.occurrence_id::text, c.scheduled_at,
       c.consent_id::text, c.settings_version, c.revocation_version, c.budget_slot
FROM same_writer w
CROSS JOIN LATERAL private.postona_ai_personal_daily_claim_v1(w.requested_schedule) c`;

// A separate statement sees the claim's completed writes in this transaction.
// Ledger privileges stay inside each owner. Neither function is a recovery reader.
const SCOPE = PEER + `
, same_writer AS MATERIALIZED (
  SELECT peer.*, pg_catalog.pg_current_xact_id_if_assigned()::text AS top_xid
  FROM peer
  WHERE login = $1::text AND db_oid = $2::oid::bigint
    AND system_id = $3::text AND started_us = $4::text
    AND pid = $5::integer AND connection_id = $6::text
    AND pg_catalog.pg_current_xact_id_if_assigned() = $7::xid8
)
SELECT w.login, w.db_oid, w.system_id, w.started_us, w.pid, w.connection_id, w.top_xid,
       private.postona_x_pending_claim_g3_scope_v1($8::uuid,$9::uuid,w.top_xid::xid8)::text,
       private.postona_x_pending_claim_g5_scope_v1($9::uuid,w.top_xid::xid8)::text
FROM same_writer w`;

function objectFromText(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string") return null;
  const parsed: unknown = JSON.parse(value);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : null;
}

function matchScope(
  g3Text: unknown,
  g5Text: unknown,
  expected: Readonly<{
    scheduleBindingId: string;
    runId: string;
    occurrenceId: string;
    consentId: string;
    claimXid: string;
  }>,
) {
  const g3 = objectFromText(g3Text);
  const g5 = objectFromText(g5Text);
  if (!g3 || !g5 || g3.scheduleBindingId !== expected.scheduleBindingId) {
    return null;
  }
  const { scheduleBindingId, ...identity } = expected;
  const {
    ownerId,
    workspaceId,
    accountId,
    providerUserId,
    connectionGeneration,
    receiptId,
    receiptXid,
    approvalId,
  } = g3;
  if (
    typeof ownerId !== "string" || !UUID.test(ownerId) ||
    typeof receiptId !== "string" || !UUID.test(receiptId) ||
    typeof approvalId !== "string" || !UUID.test(approvalId) ||
    ![workspaceId, accountId, providerUserId].every((value) =>
      typeof value === "string" && value.trim().length !== 0
    ) ||
    typeof connectionGeneration !== "string" ||
    !/^[0-9a-f]{64}$/u.test(connectionGeneration) ||
    !isDailyWriterXid(receiptXid) || receiptXid === identity.claimXid
  ) return null;
  const agreed = {
    ...identity,
    ownerId,
    workspaceId,
    accountId,
    providerUserId,
    connectionGeneration,
    receiptId,
    receiptXid,
    approvalId,
  };
  if (
    Object.keys(g5).length !== Object.keys(agreed).length ||
    Object.keys(g3).length !== Object.keys(agreed).length + 1 ||
    !Object.entries(agreed).every(([field, value]) =>
      g3[field] === value && g5[field] === value
    )
  ) {
    return null;
  }
  return Object.freeze({ scheduleBindingId, ...agreed });
}

function transaction(
  columns: unknown[],
  target: Target,
): ObservedTransaction | null {
  const [
    login,
    databaseOid,
    systemIdentifier,
    postmasterStartedAtUs,
    backendPid,
    connectionId,
    topXid,
  ] = columns;
  if (
    !(typeof login === "string" && login === target.login &&
      typeof databaseOid === "number" && databaseOid === target.databaseOid &&
      typeof systemIdentifier === "string" &&
      systemIdentifier === target.systemIdentifier &&
      typeof postmasterStartedAtUs === "string" &&
      postmasterStartedAtUs === target.postmasterStartedAtUs &&
      typeof backendPid === "number" && Number.isInteger(backendPid) &&
      backendPid > 0 && backendPid <= 2147483647 &&
      typeof connectionId === "string" &&
      connectionId.startsWith(`${backendPid}:`) &&
      POSITIVE_TEXT.test(connectionId.slice(String(backendPid).length + 1)) &&
      isDailyWriterXid(topXid))
  ) return null;
  return Object.freeze({
    login,
    databaseOid,
    systemIdentifier,
    postmasterStartedAtUs,
    backendPid,
    connectionId,
    topXid,
  });
}

/** Rollback-only capture of the fixed stage 13 ABI, with no live transport binding. */
export async function captureA09Stage13Claim(
  key: ClaimKey,
  transport: A09Stage13CaptureTransport | null,
) {
  if (
    (transport?.mode !== "offline-stage13-capture" &&
      transport?.mode !== "offline-stage13-scope") ||
    typeof key.scheduleBindingId !== "string" ||
    !UUID.test(key.scheduleBindingId)
  ) return null;
  const target = Object.freeze({ ...transport.target });
  if (
    typeof target.login !== "string" || !target.login ||
    !Number.isInteger(target.databaseOid) ||
    target.databaseOid <= 0 || target.databaseOid > 4294967295 ||
    typeof target.systemIdentifier !== "string" ||
    !POSITIVE_TEXT.test(target.systemIdentifier) ||
    typeof target.postmasterStartedAtUs !== "string" ||
    !POSITIVE_TEXT.test(target.postmasterStartedAtUs)
  ) return null;
  const requestedKey = Object.freeze({
    scheduleBindingId: key.scheduleBindingId,
  });
  const admission = [
    target.login,
    target.databaseOid,
    target.systemIdentifier,
    target.postmasterStartedAtUs,
  ];
  const lease = await transport.borrow();
  try {
    if (lease.readyForQuery !== "I") return null;
    await lease.client.queryArray({ text: BEGIN });
    try {
      const probe = await lease.client.queryArray({
        text: PROBE,
        args: admission,
      });
      if (probe.rows.length !== 1 || probe.rows[0].length !== 7) return null;
      const before = transaction(probe.rows[0], target);
      if (!before) return null;
      const claim = await lease.client.queryArray({
        text: CLAIM,
        args: [
          ...admission,
          before.backendPid,
          before.connectionId,
          before.topXid,
          requestedKey.scheduleBindingId,
        ],
      });
      if (claim.rows.length !== 1 || claim.rows[0].length !== 15) {
        throw new Error("A09_STAGE13_RESULT_UNBOUND");
      }
      const columns = claim.rows[0];
      const observed = transaction(columns, target);
      if (
        !observed || observed.backendPid !== before.backendPid ||
        observed.connectionId !== before.connectionId ||
        observed.topXid !== before.topXid
      ) throw new Error("A09_STAGE13_TRANSACTION_CHANGED");
      const [
        outcome,
        runId,
        occurrenceId,
        scheduledAt,
        consentId,
        settingsVersion,
        revocationVersion,
        budgetSlot,
      ] = columns.slice(7);
      if (
        !((outcome === "existing" || outcome === "inserted_pending_commit") &&
          typeof runId === "string" && UUID.test(runId) &&
          typeof occurrenceId === "string" && UUID.test(occurrenceId) &&
          runId !== occurrenceId &&
          typeof scheduledAt === "string" &&
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(scheduledAt) &&
          typeof consentId === "string" && UUID.test(consentId) &&
          typeof settingsVersion === "string" && settingsVersion.length > 0 &&
          typeof revocationVersion === "string" &&
          revocationVersion.length > 0 &&
          typeof budgetSlot === "number" && Number.isInteger(budgetSlot) &&
          budgetSlot >= 1 && budgetSlot <= 2147483647)
      ) throw new Error("A09_STAGE13_ROW_INVALID");
      let pendingScope = null;
      if (
        outcome === "inserted_pending_commit" &&
        transport.mode === "offline-stage13-scope"
      ) {
        const scope = await lease.client.queryArray({
          text: SCOPE,
          args: [
            ...admission,
            observed.backendPid,
            observed.connectionId,
            observed.topXid,
            requestedKey.scheduleBindingId,
            runId,
          ],
        });
        if (scope.rows.length !== 1 || scope.rows[0].length !== 9) {
          throw new Error("A09_STAGE13_SCOPE_UNBOUND");
        }
        const scopeWriter = transaction(scope.rows[0], target);
        if (
          !scopeWriter || scopeWriter.backendPid !== observed.backendPid ||
          scopeWriter.connectionId !== observed.connectionId ||
          scopeWriter.topXid !== observed.topXid
        ) {
          throw new Error("A09_STAGE13_SCOPE_TRANSACTION_CHANGED");
        }
        pendingScope = matchScope(scope.rows[0][7], scope.rows[0][8], {
          scheduleBindingId: requestedKey.scheduleBindingId,
          runId,
          occurrenceId,
          consentId,
          claimXid: observed.topXid,
        });
        if (!pendingScope) throw new Error("A09_STAGE13_SCOPE_MISMATCH");
      }
      return {
        outcome,
        requestedKey,
        observed,
        pendingScope,
        row: Object.freeze({
          runId,
          occurrenceId,
          scheduledAt,
          consentId,
          settingsVersion,
          revocationVersion,
          budgetSlot,
        }),
      };
    } finally {
      await lease.client.queryArray({ text: "ROLLBACK" });
    }
  } finally {
    await lease.discard();
  }
}

export function bindA09Stage13ClaimCapture(
  transport: A09Stage13CaptureTransport | null = null,
): BoundA09XClaim["claimOnce"] {
  return async (key) => {
    const capture = await captureA09Stage13Claim(key, transport);
    if (!capture) return { kind: "refused" };
    if (capture.outcome === "existing") {
      return { kind: "existing", key: capture.requestedKey, row: capture.row };
    }
    // The capture lease is rollback-only, even with matching pending scope.
    // There is no COMMIT or recovery observation at this boundary.
    throw new Error(
      capture.pendingScope
        ? "A09_STAGE13_CAPTURE_ROLLBACK_ONLY"
        : "A09_STAGE13_SCOPE_SOURCE_UNBOUND",
    );
  };
}
