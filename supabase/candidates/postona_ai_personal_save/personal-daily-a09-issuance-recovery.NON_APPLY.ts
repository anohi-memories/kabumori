import type { PgSession } from "../../functions/_shared/postona_reservations/postgres_db.ts";
import type { BoundA09XClaim } from "./personal-daily-a09-worker.NON_APPLY.ts";
import { isDailyWriterXid } from "./personal-daily-receipt.NON_APPLY.ts";

type ReadArgs = Parameters<NonNullable<BoundA09XClaim["readCommittedOnce"]>>;

// Captured by the claim adapter from the same pending owner transaction.
// A caller cannot supply this as a schedule or recovery argument.
export type A09IssuanceRecoveryOrigin = Readonly<{
  systemIdentifier: string;
  postmasterStartedAtUs: string;
  ownerId: string;
  workspaceId: string;
  accountId: string;
  providerUserId: string;
  connectionGeneration: string;
  receiptId: string;
}>;

export type A09IssuanceRecoveryTransport = Readonly<{
  mode: "offline-issuance-recovery";
  clusterSha256: string;
  borrow(): Promise<
    Readonly<
      Pick<PgSession, "client"> & {
        readyForQuery: string;
        discard(): Promise<void>;
      }
    >
  >;
}>;

const READER_LOGIN = "postona_x_issuance_recovery_reader";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const POSITIVE_TEXT = /^[1-9][0-9]{0,19}$/u;
const MAX_BIGINT = 9223372036854775807n;

function positiveIntegerText(value: unknown, max: bigint): value is string {
  return typeof value === "string" && POSITIVE_TEXT.test(value) &&
    BigInt(value) <= max;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

const BEGIN = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";

// Both owner functions are stable, read-only candidates. Their calls and
// the actual session/snapshot admission all reside in this one SQL statement.
const READ = `
WITH peer AS MATERIALIZED (
  SELECT SESSION_USER::text AS login, CURRENT_USER = SESSION_USER AS direct_login,
    pg_catalog.pg_backend_pid() AS pid,
    a.pid::text || ':' ||
      ((EXTRACT(EPOCH FROM a.backend_start) * 1000000)::bigint)::text AS connection_id,
    s.system_identifier::text AS system_identifier, d.oid::bigint AS database_oid,
    ((EXTRACT(EPOCH FROM pg_catalog.pg_postmaster_start_time()) * 1000000)::bigint)::text AS started_us,
    NOT pg_catalog.pg_is_in_recovery() AND pg_catalog.inet_server_addr() IS NULL AS local_primary,
    pg_catalog.current_setting('transaction_isolation') AS isolation,
    pg_catalog.current_setting('transaction_read_only') = 'on' AS read_only,
    pg_catalog.current_setting('row_security') = 'on' AS rls_enabled,
    pg_catalog.pg_current_xact_id_if_assigned()::text AS reader_xid,
    pg_catalog.pg_xact_status($2::xid8) AS claim_status,
    pg_catalog.pg_visible_in_snapshot($2::xid8, pg_catalog.pg_current_snapshot()) AS claim_visible
  FROM pg_catalog.pg_stat_activity a
  CROSS JOIN pg_catalog.pg_database d
  CROSS JOIN pg_catalog.pg_control_system() s
  WHERE a.pid = pg_catalog.pg_backend_pid() AND d.datname = pg_catalog.current_database()
), admission AS MATERIALIZED (
  SELECT peer.*, (
    login = $3::text AND direct_login AND database_oid = $4::oid::bigint
    AND pid <> $5::integer AND connection_id <> $6::text
    AND system_identifier = $7::text AND started_us = $8::text AND local_primary
    AND isolation = 'repeatable read' AND read_only AND rls_enabled AND reader_xid IS NULL
    AND claim_status = 'committed' AND claim_visible
  ) IS TRUE AS admitted
  FROM peer
)
SELECT admitted, pg_catalog.to_jsonb(admission)::text,
  CASE WHEN admitted THEN private.postona_x_issued_run_recovery_v1($1::uuid,$2::xid8)::text END,
  CASE WHEN admitted THEN private.postona_x_issued_run_evidence_read_v1($1::uuid,$2::xid8)::text END
FROM admission`;

function objectFromText(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string") return null;
  const parsed: unknown = JSON.parse(value);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : null;
}

/** Compare the two owner projections from one independent physical read transaction. */
export async function matchesA09IssuanceRecoveryOnce(
  key: ReadArgs[0],
  writer: ReadArgs[1],
  pending: Readonly<{ runId: string; occurrenceId: string; consentId: string }>,
  readerLogin: string,
  transport: A09IssuanceRecoveryTransport | null,
): Promise<boolean> {
  const { claimXid, writerLogin, databaseOid, backendPid, writerConnectionId } =
    writer;
  const { runId, occurrenceId, consentId } = pending;
  const { scheduleBindingId } = key;
  if (
    transport?.mode !== "offline-issuance-recovery" ||
    transport.clusterSha256 !== writer.clusterSha256 ||
    readerLogin !== READER_LOGIN || readerLogin === writerLogin ||
    backendPid > 2147483647 ||
    !/^[1-9][0-9]{0,9}:[1-9][0-9]{0,19}$/u.test(writerConnectionId) ||
    !writerConnectionId.startsWith(`${backendPid}:`)
  ) return false;

  const origin = writer.issuanceRecoveryOrigin;
  if (
    !origin ||
    // pg_control_system returns system_identifier as int8 in PG17.
    !positiveIntegerText(origin.systemIdentifier, MAX_BIGINT) ||
    !positiveIntegerText(origin.postmasterStartedAtUs, MAX_BIGINT) ||
    !isUuid(origin.ownerId) || !isUuid(origin.receiptId) ||
    typeof origin.connectionGeneration !== "string" ||
    !/^[0-9a-f]{64}$/u.test(origin.connectionGeneration) ||
    ![origin.workspaceId, origin.accountId, origin.providerUserId].every((s) =>
      typeof s === "string" && s.length > 0
    )
  ) return false;

  const { systemIdentifier, postmasterStartedAtUs } = origin;
  const bindings = [
    scheduleBindingId,
    claimXid,
    readerLogin,
    databaseOid,
    backendPid,
    writerConnectionId,
    systemIdentifier,
    postmasterStartedAtUs,
  ];
  // Capture these trusted pins before yielding to the driver.
  const expected = {
    scheduleBindingId,
    runId,
    occurrenceId,
    consentId,
    claimXid,
    receiptId: origin.receiptId,
    ownerId: origin.ownerId,
    workspaceId: origin.workspaceId,
    accountId: origin.accountId,
    providerUserId: origin.providerUserId,
    connectionGeneration: origin.connectionGeneration,
  };
  const lease = await transport.borrow();
  try {
    if (lease.readyForQuery !== "I") return false;
    await lease.client.queryArray({ text: BEGIN });
    try {
      const { rows } = await lease.client.queryArray({
        text: READ,
        args: bindings,
      });
      if (rows.length !== 1 || rows[0].length !== 4 || rows[0][0] !== true) {
        return false;
      }
      const [, peerJson, g5Json, g3Json] = rows[0];
      const peer = objectFromText(peerJson);
      if (
        !peer || peer.admitted !== true || peer.login !== readerLogin ||
        peer.direct_login !== true ||
        peer.database_oid !== databaseOid ||
        peer.system_identifier !== systemIdentifier ||
        peer.started_us !== postmasterStartedAtUs ||
        peer.local_primary !== true ||
        typeof peer.pid !== "number" || !Number.isInteger(peer.pid) ||
        peer.pid <= 0 || peer.pid > 2147483647 ||
        peer.pid === backendPid ||
        typeof peer.connection_id !== "string" ||
        !/^[1-9][0-9]{0,9}:[1-9][0-9]{0,19}$/u.test(peer.connection_id) ||
        !peer.connection_id.startsWith(`${peer.pid}:`) ||
        peer.connection_id === writerConnectionId ||
        peer.isolation !== "repeatable read" || peer.read_only !== true ||
        peer.rls_enabled !== true ||
        peer.reader_xid !== null || peer.claim_status !== "committed" ||
        peer.claim_visible !== true
      ) return false;

      const g5 = objectFromText(g5Json);
      const g3 = objectFromText(g3Json);
      if (
        !g5 || !g3 || g3.writerPid !== backendPid ||
        g3.writerLogin !== writerLogin ||
        !isDailyWriterXid(g5.receiptXid) || g5.receiptXid === claimXid ||
        [g5.receiptId, g5.generationRunId, g5.generationOccurrenceId].includes(
          runId,
        ) ||
        ![g5.generationRunId, g5.generationOccurrenceId, g5.approvalId].every(
          isUuid,
        ) ||
        !positiveIntegerText(g5.lifecycleVersion, MAX_BIGINT)
      ) return false;

      const shared = {
        ...expected,
        receiptXid: g5.receiptXid,
        generationRunId: g5.generationRunId,
        generationOccurrenceId: g5.generationOccurrenceId,
        approvalId: g5.approvalId,
        lifecycleVersion: g5.lifecycleVersion,
      };
      return Object.keys(g5).length === Object.keys(shared).length &&
        Object.keys(g3).length === Object.keys(shared).length + 2 &&
        Object.entries(shared).every(([field, value]) =>
          g5[field] === value && g3[field] === value
        );
    } finally {
      await lease.client.queryArray({ text: "ROLLBACK" });
    }
  } finally {
    await lease.discard();
  }
}
