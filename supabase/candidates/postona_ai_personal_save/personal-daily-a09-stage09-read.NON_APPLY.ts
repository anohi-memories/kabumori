import type { PgSession } from "../../functions/_shared/postona_reservations/postgres_db.ts";
import type { BoundA09XClaim } from "./personal-daily-a09-worker.NON_APPLY.ts";

type ReadArgs = Parameters<NonNullable<BoundA09XClaim["readCommittedOnce"]>>;
type ReadLease = Readonly<
  Pick<PgSession, "client"> & {
    readyForQuery: string;
    discard(): Promise<void>;
  }
>;

export type A09Stage09ProjectionTransport = Readonly<{
  mode: "offline-projection";
  systemIdentifier: string;
  clusterSha256: string;
  borrow(): Promise<ReadLease>;
}>;

export type Stage09ReadDisposition =
  | "transport_unbound"
  | "reader_refused"
  | "no_row"
  | "invalid_projection"
  | "persisted_claim_xid_unavailable"
  | "read_failed";

const BEGIN = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";
// Check the reader and the expected claim XID inside the statement that can
// invoke the owner function. That function accepts only the schedule UUID.
const READ = `
WITH admission AS MATERIALIZED (
  SELECT (
    SESSION_USER::text = $3::text AND CURRENT_USER = SESSION_USER
    AND d.oid = $4::oid
    AND pg_catalog.pg_backend_pid() <> $5::integer
    AND (a.pid::text || ':' ||
         ((EXTRACT(EPOCH FROM a.backend_start) * 1000000)::bigint)::text) <> $6::text
    AND s.system_identifier::text = $7::text
    AND pg_catalog.inet_server_addr() IS NULL AND NOT pg_catalog.pg_is_in_recovery()
    AND pg_catalog.current_setting('transaction_isolation') = 'repeatable read'
    AND pg_catalog.current_setting('transaction_read_only') = 'on'
    AND pg_catalog.pg_current_xact_id_if_assigned() IS NULL
    AND pg_catalog.pg_xact_status($2::xid8) = 'committed'
    AND pg_catalog.pg_visible_in_snapshot($2::xid8, pg_catalog.pg_current_snapshot())
  ) IS TRUE AS admitted
  FROM pg_catalog.pg_stat_activity a
  CROSS JOIN pg_catalog.pg_database d
  CROSS JOIN pg_catalog.pg_control_system() s
  WHERE a.pid = pg_catalog.pg_backend_pid() AND d.datname = pg_catalog.current_database()
)
SELECT admitted, CASE WHEN admitted
  THEN private.postona_x_claim_committed_read_v1($1::uuid)::text
  END
FROM admission`;

const columns = [
  "outcome",
  "run",
  "occurrence",
  "scheduledAt",
  "consent",
  "settingsVersion",
  "revocationVersion",
  "budgetSlot",
];

function inspectProjection(rows: unknown[][]): Stage09ReadDisposition {
  const row = rows[0];
  if (rows.length !== 1 || row.length !== 2 || row[0] !== true) {
    return "reader_refused";
  }
  if (row[1] === null) return "no_row";
  if (typeof row[1] !== "string") return "invalid_projection";
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(row[1]);
  } catch {
    return "invalid_projection";
  }
  if (
    !value || typeof value !== "object" ||
    Object.keys(value).length !== columns.length ||
    !columns.every((column) => Object.hasOwn(value, column)) ||
    value.outcome !== "existing" ||
    !columns.slice(1, -1).every((column) =>
      typeof value[column] === "string" && value[column] !== ""
    ) ||
    typeof value.budgetSlot !== "number" ||
    !Number.isInteger(value.budgetSlot) ||
    value.budgetSlot < 1 || value.budgetSlot > 2147483647
  ) return "invalid_projection";
  // The status probe establishes visibility of the requested XID. The
  // eight-column projection cannot establish the stored run's write XID.
  return "persisted_claim_xid_unavailable";
}

/** Exercise the verified projection's transport contract without adopting it. */
export async function inspectA09Stage09ProjectionOnce(
  key: ReadArgs[0],
  writer: ReadArgs[1],
  readerLogin: string,
  transport: A09Stage09ProjectionTransport | null,
): Promise<Stage09ReadDisposition> {
  if (
    transport?.mode !== "offline-projection" ||
    transport.clusterSha256 !== writer.clusterSha256 ||
    !/^[1-9][0-9]{0,19}$/u.test(transport.systemIdentifier)
  ) return "transport_unbound";
  if (
    !readerLogin || readerLogin === writer.writerLogin ||
    !/^[1-9][0-9]{0,9}:[1-9][0-9]{0,19}$/u.test(writer.writerConnectionId) ||
    !writer.writerConnectionId.startsWith(`${writer.backendPid}:`) ||
    writer.backendPid > 2147483647
  ) return "reader_refused";
  const bindings = [
    key.scheduleBindingId,
    writer.claimXid,
    readerLogin,
    writer.databaseOid,
    writer.backendPid,
    writer.writerConnectionId,
    transport.systemIdentifier,
  ];
  try {
    const lease = await transport.borrow();
    try {
      if (lease.readyForQuery !== "I") return "reader_refused";
      await lease.client.queryArray({ text: BEGIN });
      try {
        const { rows } = await lease.client.queryArray({
          text: READ,
          args: bindings,
        });
        return inspectProjection(rows);
      } finally {
        await lease.client.queryArray({ text: "ROLLBACK" });
      }
    } finally {
      await lease.discard();
    }
  } catch {
    return "read_failed";
  }
}
