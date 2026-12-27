import type { DbSession, LaneResult, TextGenerator, ThreadsSender, XSender } from "./contracts.ts";
import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import type { XOAuthClientResolver } from "../x_v2_account_refresh.ts";
import type { FetchLike } from "../social/threads_publish_contract.ts";
import { generationLane } from "./generation_lane.ts";
import { sendLane } from "./send_lane.ts";
import { refreshLane } from "./refresh_lane.ts";
import { createXSender } from "./x_sender.ts";
import { createThreadsSender } from "./threads_sender.ts";
import { maintenanceLane, type MaintenanceDb } from "./maintenance_lane.ts";

export const POSTONA_AUTOPILOT_ENABLED = false as const;
export const POSTONA_AUTOPILOT_REAL_SEND_ENABLED = false as const;
export const POSTONA_AUTOPILOT_MAINTENANCE_ENABLED = false as const;
export const WORKER_SECRET_HEADER = "x-postona-autopilot-worker-secret";
export const WORKER_SECRET_NAME = "POSTONA_AUTOPILOT_WORKER_SECRET";

type Env = { get(name: string): string | undefined };
type Gate = Readonly<{ enabled: boolean; realSendEnabled: boolean }>;
type Job = () => Promise<LaneResult>;
type Factory = (realSend: boolean) => Job | undefined;

const reply = (status: number, body: { processed: number; errors: number }) =>
  new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const refused = (status: number) => reply(status, { processed: 0, errors: 1 });

/** Hash both inputs before comparing all fixed-length digest bytes. */
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = (value: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  const left = new Uint8Array(a), right = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

/** Factory invocation occurs only after gates and server-side authentication.
 * The shipped entries have neither live connectors nor provider transports.
 * Overrides are local dependency injection, not HTTP input or runtime flags.
 */
export function createWorkerHandler(env: Env, factory: Factory, gate: Gate = {
  enabled: POSTONA_AUTOPILOT_ENABLED, realSendEnabled: POSTONA_AUTOPILOT_REAL_SEND_ENABLED,
}) {
  return async (request: Request): Promise<Response> => {
    if (gate.enabled !== true) return refused(503);
    if (request.method !== "POST") return refused(405);
    try {
      const secret = env.get(WORKER_SECRET_NAME) ?? "";
      if (secret.length < 32) return refused(503);
      if (!(await sameSecret(request.headers.get(WORKER_SECRET_HEADER) ?? "", secret))) return refused(401);
      if (request.signal.aborted) return refused(503);
      const job = factory(gate.enabled === true && gate.realSendEnabled === true);
      if (!job) return refused(503);
      const result = await job();
      // Select known numeric fields, even if the supplied job returns more.
      if (!Number.isSafeInteger(result.processed) || result.processed < 0 ||
        !Number.isSafeInteger(result.errors) || result.errors < 0) return refused(503);
      return reply(200, { processed: result.processed, errors: result.errors });
    } catch {
      return refused(503);
    }
  };
}

export function createGenerateHandler(env: Env, deps?: {
  db: () => DbSession;
  generator?: TextGenerator;
}, gate?: Gate) {
  return createWorkerHandler(env, () => {
    if (typeof deps?.generator?.generate !== "function") return undefined;
    const generator = deps.generator;
    const db = deps.db();
    return () => generationLane(db, generator);
  }, gate);
}

export function createSendHandler(env: Env, deps?: {
  db: () => DbSession;
  /** Explicitly injected mock senders or a future separately approved transport. */
  simulated?: () => { x: XSender; threads: ThreadsSender };
  realTransport?: () => FetchLike;
}, gate?: Gate) {
  return createWorkerHandler(env, (realSend) => {
    if (!deps) return undefined;
    let senders: { x: XSender; threads: ThreadsSender };
    if (realSend) {
      if (!deps.realTransport) return undefined;
      const transport = deps.realTransport();
      if (typeof transport !== "function") return undefined;
      senders = { x: createXSender(transport), threads: createThreadsSender(transport) };
    } else {
      if (!deps.simulated) return undefined;
      senders = deps.simulated();
      if (typeof senders?.x?.send !== "function" || typeof senders.threads?.create !== "function" ||
        typeof senders.threads?.publish !== "function") return undefined;
    }
    const db = deps.db();
    return () => sendLane(db, senders.x, senders.threads);
  }, gate);
}

type RefreshDeps = { connect: PgConnect; resolveClient: XOAuthClientResolver; fetchImpl: typeof fetch };
export function createRefreshHandler(env: Env, deps?: {
  simulated?: () => RefreshDeps;
  real?: () => RefreshDeps;
}, gate?: Gate) {
  return createWorkerHandler(env, (realSend) => {
    const runtime = realSend ? deps?.real?.() : deps?.simulated?.();
    return runtime ? () => refreshLane(runtime) : undefined;
  }, gate);
}

/** Independent static gate. This entrance cannot create AI or SNS adapters. */
export function createMaintenanceHandler(env: Env, deps?: {
  db: () => MaintenanceDb;
}, enabled: boolean = POSTONA_AUTOPILOT_MAINTENANCE_ENABLED) {
  return createWorkerHandler(env, () => {
    if (!deps) return undefined;
    const db = deps.db();
    return () => maintenanceLane(db);
  }, { enabled, realSendEnabled: false });
}
