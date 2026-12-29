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

export const POSTONA_AUTOPILOT_GENERATION_JOB_ENABLED = false as const;
export const POSTONA_AUTOPILOT_X_SEND_ENABLED = false as const;
export const POSTONA_AUTOPILOT_THREADS_SEND_ENABLED = false as const;
export const POSTONA_AUTOPILOT_X_REFRESH_ENABLED = false as const;
export const POSTONA_AUTOPILOT_MAINTENANCE_ENABLED = false as const;
export const WORKER_SECRET_HEADER = "x-postona-autopilot-worker-secret";
export const WORKER_SECRET_NAME = "POSTONA_AUTOPILOT_WORKER_SECRET";

type Env = { get(name: string): string | undefined };
export type SendGates = Readonly<{ x: boolean; threads: boolean }>;
const sendDefaults: SendGates = { x: POSTONA_AUTOPILOT_X_SEND_ENABLED, threads: POSTONA_AUTOPILOT_THREADS_SEND_ENABLED };
type Job = () => Promise<LaneResult>;
type Factory = () => Job | undefined;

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
 * Closed entries must not even read configuration.
 * Overrides are local dependency injection, not HTTP input or runtime flags.
 */
export function createWorkerHandler(env: Env, factory: Factory, enabled: boolean) {
  return async (request: Request): Promise<Response> => {
    if (enabled !== true) return refused(503);
    if (request.method !== "POST") return refused(405);
    try {
      const secret = env.get(WORKER_SECRET_NAME) ?? "";
      if (secret.length < 32) return refused(503);
      if (!(await sameSecret(request.headers.get(WORKER_SECRET_HEADER) ?? "", secret))) return refused(401);
      if (request.signal.aborted) return refused(503);
      const job = factory();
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
}, enabled: boolean = POSTONA_AUTOPILOT_GENERATION_JOB_ENABLED) {
  return createWorkerHandler(env, () => {
    if (typeof deps?.generator?.generate !== "function") return undefined;
    const generator = deps.generator;
    const db = deps.db();
    return () => generationLane(db, generator);
  }, enabled);
}

export function createSendHandler(env: Env, deps?: {
  db: () => DbSession;
  realTransport?: (providers: SendGates) => FetchLike;
}, gates: SendGates = sendDefaults) {
  const x = gates.x === true;
  const threads = gates.threads === true;
  return createWorkerHandler(env, () => {
    if (!deps?.realTransport) return undefined;
    const transport = deps.realTransport({ x, threads });
    if (typeof transport !== "function") return undefined;
    const xSender = x ? createXSender(transport) : undefined;
    const threadsSender = threads ? createThreadsSender(transport) : undefined;
    const db = deps.db();
    return () => sendLane(db, xSender, threadsSender);
  }, x || threads);
}

type RefreshDeps = { connect: PgConnect; resolveClient: XOAuthClientResolver; fetchImpl: typeof fetch };
export function createRefreshHandler(env: Env, deps?: {
  real?: () => RefreshDeps;
}, enabled: boolean = POSTONA_AUTOPILOT_X_REFRESH_ENABLED) {
  return createWorkerHandler(env, () => {
    const runtime = deps?.real?.();
    return runtime ? () => refreshLane(runtime) : undefined;
  }, enabled);
}

/** Independent static gate. This entrance cannot create AI or SNS adapters. */
export function createMaintenanceHandler(env: Env, deps?: {
  db: () => MaintenanceDb;
}, enabled: boolean = POSTONA_AUTOPILOT_MAINTENANCE_ENABLED) {
  return createWorkerHandler(env, () => {
    if (!deps) return undefined;
    const db = deps.db();
    return () => maintenanceLane(db);
  }, enabled);
}
