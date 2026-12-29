/** Candidate only. No scheduler. The release gate precedes all environment and database access. */
import type { PgConnect } from "./postgres_db.ts";
import { runThreadsReservationDelivery, type ThreadsCredentialPort, type ThreadsSendPort } from "./threads_dispatch.ts";
import { createPostgresThreadsDispatchStore } from "./threads_worker_store.ts";

export const THREADS_RESERVATION_WORKER_ENABLED = false as const;
export const THREADS_WORKER_NAME = "postona-threads-worker";
const RUN_BUDGET_MS = 45_000;
const SECRET_HEADER = "x-postona-worker-secret";

/** Missing wiring is always unavailable, including in local tests. */
export const THREADS_CREDENTIALS_NOT_CONNECTED: ThreadsCredentialPort = Object.freeze({
  available: false,
  credentialFor: () => Promise.resolve(null),
});
export const THREADS_SEND_NOT_CONNECTED: ThreadsSendPort = Object.freeze({
  available: false,
  transport: "simulated" as const,
  send: () => Promise.resolve({ kind: "not_written" as const, stage: "container" as const, code: "THREADS_SEND_NOT_CONNECTED" }),
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

/** Constant-time equality of two secrets (compares their SHA-256 digests byte by byte). */
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export type ThreadsWorkerHttpOverrides = {
  /** Tests only. Production uses THREADS_RESERVATION_WORKER_ENABLED (false). */
  enabled?: boolean;
  connect?: PgConnect;
  createConnect?: (databaseUrl: string) => PgConnect;
  credentials?: ThreadsCredentialPort;
  createCredentials?: (connect: PgConnect) => ThreadsCredentialPort;
  sender?: ThreadsSendPort;
  now?: () => number;
  runBudgetMs?: number;
  leaseSeconds?: number;
  limit?: number;
};

const NOT_AVAILABLE_REPORT = Object.freeze({
  claimed: 0, published: 0, failedBeforeSend: 0, uncertain: 0, released: 0, skipped: 0, sends: 0, prepublishRechecks: 0, prepublishRefused: 0,
  notAvailable: true, stopped: false,
});

export function createThreadsWorkerHandler(env: { get(name: string): string | undefined }, overrides: ThreadsWorkerHttpOverrides = {}) {
  const enabled = overrides.enabled ?? THREADS_RESERVATION_WORKER_ENABLED;
  const now = overrides.now ?? Date.now;
  return async (request: Request): Promise<Response> => {
    if (enabled !== true) return json(503, { ok: false, code: "NOT_AVAILABLE" });
    if (request.method !== "POST") return json(405, { ok: false, code: "METHOD_NOT_ALLOWED" });
    const secret = env.get("POSTONA_RESV_WORKER_SECRET") ?? "";
    const databaseUrl = env.get("POSTONA_RESV_WORKER_DATABASE_URL") ?? "";
    // Deliberately does not say which value is missing.
    if (secret.length < 32 || (!databaseUrl && !overrides.connect)) return json(503, { ok: false, code: "NOT_CONFIGURED" });
    if (!(await sameSecret(request.headers.get(SECRET_HEADER) ?? "", secret))) return json(401, { ok: false, code: "WORKER_AUTH_REQUIRED" });
    await request.body?.cancel().catch(() => undefined); // the run takes no input
    const credentials = overrides.credentials ?? THREADS_CREDENTIALS_NOT_CONNECTED;
    const sender = overrides.sender ?? THREADS_SEND_NOT_CONNECTED;
    // Refuse an incomplete configuration before opening a session.
    if ((!overrides.createCredentials && credentials.available !== true) || sender.available !== true) return json(200, { ok: true, report: NOT_AVAILABLE_REPORT });
    let connect: PgConnect;
    try {
      connect = overrides.connect ?? (overrides.createConnect ?? (() => { throw new Error("NO_DRIVER"); }))(databaseUrl);
    } catch {
      return json(503, { ok: false, code: "NOT_CONFIGURED" });
    }
    const deadline = now() + (overrides.runBudgetMs ?? RUN_BUDGET_MS);
    try {
      const report = await runThreadsReservationDelivery({
        enabled: true,
        store: createPostgresThreadsDispatchStore(connect),
        credentials: overrides.createCredentials?.(connect) ?? credentials,
        sender,
        worker: THREADS_WORKER_NAME,
        leaseSeconds: overrides.leaseSeconds,
        limit: overrides.limit,
        shouldStop: () => request.signal.aborted || now() >= deadline,
      });
      return json(200, { ok: true, report });
    } catch {
      // The claim itself could not be read: nothing was sent by this run.
      return json(503, { ok: false, code: "STORE_UNAVAILABLE" });
    }
  };
}
