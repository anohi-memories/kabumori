// Offline isolated runner, pinned to the 541fc5ca SQL start ABI.
// The ordinary PgSession exposes rows only. It cannot prove a COMMIT tag.
import type { PgSession } from "../../functions/_shared/postona_reservations/postgres_db.ts";
import { isDailyWriterXid } from "./personal-daily-receipt.NON_APPLY.ts";

const A_SOCKET = "/private/tmp/postona-pg17-native.GWd7BltG/A/socket";
const A_PORT = 56471;
const A_SYSTEM_ID = "7715567018853104910";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const BEGIN = "BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE";
const PROBE = "SELECT pg_catalog.pg_backend_pid(), " +
  "pg_catalog.pg_current_xact_id()::text, pg_catalog.inet_server_addr(), " +
  "ctl.system_identifier::text FROM pg_catalog.pg_control_system() AS ctl";
const START =
  "SELECT private.postona_ai_pg17_x_start_v1($1::uuid, $2::uuid)::text, " +
  "pg_catalog.pg_backend_pid(), pg_catalog.pg_current_xact_id_if_assigned()::text";

type Tx = Readonly<{ backendPid: number; xid: string }>;

type StartLease =
  & PgSession
  & Readonly<{
    socketDirectory: string;
    port: number;
    readyForQuery: string;
    discard(): Promise<void>;
    // On this same physical lease, send COMMIT once and observe the actual
    // CommandComplete and ReadyForQuery for it. Correlate them with the
    // immediately preceding open transaction; never look up an attempt here.
    commitWithAck(text: "COMMIT"): Promise<
      Readonly<{
        commandTag: string;
        readyForQuery: string;
        transaction: Tx;
      }> | null
    >;
  }>;

export type IsolatedPg17MockStart = Readonly<{
  mode: "simulated";
  borrow(): Promise<StartLease>;
  mockX(
    start: Readonly<{ reservationId: string; attemptId: string }>,
  ): Promise<void>;
}>;

export async function runIsolatedPg17MockX(
  request: Readonly<{ reservationId: string; requestId: string }>,
  port: IsolatedPg17MockStart | null = null,
): Promise<"mock_called" | "refused" | "unknown"> {
  if (
    port?.mode !== "simulated" || !UUID.test(request.reservationId) ||
    !UUID.test(request.requestId)
  ) return "refused";

  const { reservationId, requestId } = request;
  let lease: StartLease;
  try {
    lease = await port.borrow();
  } catch {
    return "unknown";
  }

  let opened = false;
  let commitSent = false;
  let released = false;
  let attemptId: string;
  try {
    if (
      lease.socketDirectory !== A_SOCKET || lease.port !== A_PORT ||
      lease.readyForQuery !== "I"
    ) {
      return "refused";
    }
    await lease.client.queryArray({ text: BEGIN });
    opened = true;
    const observed = (await lease.client.queryArray({ text: PROBE })).rows;
    const [backendPid, xid, tcpAddress, systemId] = observed[0] ?? [];
    if (
      observed.length !== 1 || observed[0].length !== 4 ||
      typeof backendPid !== "number" || !Number.isSafeInteger(backendPid) ||
      backendPid <= 0 ||
      !isDailyWriterXid(xid) || tcpAddress !== null || systemId !== A_SYSTEM_ID
    ) return "refused";

    const result = (await lease.client.queryArray({
      text: START,
      args: [reservationId, requestId],
    })).rows;
    const [freshAttemptId, observedPid, observedXid] = result[0] ?? [];
    if (
      result.length !== 1 || result[0].length !== 3 ||
      observedPid !== backendPid || observedXid !== xid
    ) return "unknown";
    // The fixed function returns NULL for an already recorded or refused start.
    if (freshAttemptId === null) return "refused";
    if (typeof freshAttemptId !== "string" || !UUID.test(freshAttemptId)) {
      return "unknown";
    }
    attemptId = freshAttemptId;

    commitSent = true;
    const ack = await lease.commitWithAck("COMMIT");
    if (
      ack?.commandTag !== "COMMIT" || ack.readyForQuery !== "I" ||
      ack.transaction?.backendPid !== backendPid || ack.transaction.xid !== xid
    ) return "unknown";
    await lease.release();
    released = true;
  } catch {
    return "unknown";
  } finally {
    if (!released) {
      if (opened && !commitSent) {
        await lease.client.queryArray({ text: "ROLLBACK" }).catch(() =>
          undefined
        );
      }
      await lease.discard().catch(() => undefined);
    }
  }

  // No eligible attempt leaves this frame. No retry if the mock loses its
  // own reply. A restart can only enter through SQL again and receive NULL.
  try {
    await port.mockX(Object.freeze({ reservationId, attemptId }));
    return "mock_called";
  } catch {
    return "unknown";
  }
}
