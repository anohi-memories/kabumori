import {
  buildAppPolicySet,
  type FeatureConfig,
} from "../ai_gateway/app_policies.ts";
import { parseFeatureConfig } from "../ai_gateway/postona_post_assist_edge.ts";
import { resolveProviderApiKey } from "../ai_provider/secrets.ts";
import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import { createDriverConnect } from "../postona_reservations/postgres_driver.ts";
import { xOAuthClientRegistryFromEnv } from "../x_v2_account_refresh.ts";
import {
  abortable,
  type DbSession,
  type TextGenerator,
  until,
} from "./contracts.ts";
import { createDbSession } from "./db.ts";
import { createGenerationContextReader } from "./generation_context_db.ts";
import { createGenerationLedgerBudget } from "./generation_ledger_db.ts";
import {
  createAutopilotGenerator,
  POSTONA_AUTOPILOT_GENERATION_ENABLED,
} from "./generator.ts";
import type {
  createGenerateHandler,
  createMaintenanceHandler,
  createRefreshHandler,
  createSendHandler,
} from "./worker_http.ts";

export const AUTOPILOT_RUNTIME_ENV = Object.freeze({
  daily: "POSTONA_AUTOPILOT_DAILY_DATABASE_URL",
  send: "POSTONA_AUTOPILOT_SEND_DATABASE_URL",
  xRefresh: "POSTONA_AUTOPILOT_X_REFRESH_DATABASE_URL",
  feature: "POSTONA_AUTOPILOT_GENERATION_FEATURE",
  openai: "OPENAI_API_KEY",
  // Reserved for the later Threads refresh task.
  threadsRefresh: "POSTONA_AUTOPILOT_THREADS_REFRESH_DATABASE_URL",
});

type Env = { get(name: string): string | undefined };
type RuntimeOptions = Readonly<{
  connectFactory?: typeof createDriverConnect;
  generatorFactory?: typeof createAutopilotGenerator;
  fetch?: typeof fetch;
  timeoutMs?: number;
}>;
type RuntimeParts = {
  generate: NonNullable<Parameters<typeof createGenerateHandler>[1]>;
  send: NonNullable<Parameters<typeof createSendHandler>[1]>;
  xRefresh: NonNullable<Parameters<typeof createRefreshHandler>[1]>;
  maintenance: NonNullable<Parameters<typeof createMaintenanceHandler>[1]>;
};

const unavailable = () => new Error("AUTOPILOT_RUNTIME_UNAVAILABLE");
const unusedConnection: PgConnect = () => Promise.reject(unavailable());

// The connection factory itself is lazy. Verify the URL shape before a test
// substitution or the existing production factory can construct a connector.
function databaseUrl(env: Env, name: string): string {
  const raw = env.get(name);
  if (!raw || /[\s\x00-\x1f\x7f]/u.test(raw)) throw unavailable();
  const url = new URL(raw);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname ||
    !url.username || !url.password || url.pathname.length < 2 ||
    url.search || url.hash || (url.port && Number(url.port) < 1)
  ) throw unavailable();
  // The driver decodes these components. Reject bad escapes before any factory.
  for (const part of [url.username, url.password, url.pathname]) {
    if (/[\x00-\x1f\x7f]/u.test(decodeURIComponent(part))) throw unavailable();
  }
  return raw;
}

const FEATURE = "postona:post_generation";

// Preflight the settings with the shared policy registry. The small schema
// is only a config probe, never a generation schema or a provider request.
// The generator checks the final cost bound with its own prompt and schema.
function generationFeature(env: Env): FeatureConfig {
  const feature = parseFeatureConfig(env.get(AUTOPILOT_RUNTIME_ENV.feature));
  if (!feature) throw unavailable();
  const policy = buildAppPolicySet({ [FEATURE]: feature }, {
    [FEATURE]: {
      systemInstructions: "config",
      schema: {
        name: "config_check",
        schema: {
          type: "object",
          properties: { ok: { type: "boolean" } },
          required: ["ok"],
          additionalProperties: false,
        },
      },
      validate: () => false,
    },
  }).registry.get(FEATURE);
  if (!policy || policy.provider !== "openai") throw unavailable();
  return feature;
}

/** Allow only the specified official HTTPS origins. Never follow a redirect,
 * and bound both headers and body even if the underlying fetch ignores abort.
 */
function restrictedFetch(
  transport: typeof fetch,
  origins: readonly string[],
  timeoutMs: number,
): typeof fetch {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw unavailable();
  return async (input, init) => {
    try {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (
        !origins.includes(url.origin) || url.username || url.password ||
        url.hash
      ) throw unavailable();
      return await until(timeoutMs, (deadline) => {
        const signals = [deadline];
        if (input instanceof Request) signals.push(input.signal);
        if (init?.signal) signals.push(init.signal);
        const signal = AbortSignal.any(signals);
        return abortable(signal, async () => {
          const response = await transport(input, {
            ...init,
            redirect: "error",
            signal,
          });
          if (
            response.redirected || response.type === "opaqueredirect" ||
            (response.status >= 300 && response.status < 400)
          ) {
            void response.body?.cancel().catch(() => undefined);
            throw unavailable();
          }
          signal.throwIfAborted();
          const body = response.body === null
            ? null
            : await response.arrayBuffer();
          signal.throwIfAborted();
          return new Response(body, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
          });
        });
      });
    } catch {
      throw unavailable();
    }
  };
}

function guarded<T>(work: () => T): T {
  try {
    return work();
  } catch {
    throw unavailable();
  }
}

/** Assembly only. Property access/callbacks are invoked by worker_http's
 * synchronous factory after its gate and authentication. No settings, DB
 * connections, or native transports are acquired while creating the parts.
 */
export function createAutopilotRuntimeParts(
  env: Env,
  options: RuntimeOptions = {},
): RuntimeParts {
  const connect = (databaseUrl: string) =>
    (options.connectFactory ?? createDriverConnect)({ databaseUrl });
  const transport = (origins: readonly string[], timeoutMs: number) =>
    restrictedFetch(
      options.fetch ?? globalThis.fetch,
      origins,
      options.timeoutMs ?? timeoutMs,
    );

  let generationDb: DbSession | undefined;
  let sendDb: DbSession | undefined;

  return {
    generate: {
      // worker_http reads generator twice before calling db(), without an
      // await. Each access replaces the snapshot; db() consumes the latest
      // one, so no earlier request can supply its settings to a later one.
      get generator(): TextGenerator | undefined {
        generationDb = undefined;
        // Do not claim and fail work while the production generator's own
        // static gate is still off. Synthetic factories are explicit test seams.
        if (
          !POSTONA_AUTOPILOT_GENERATION_ENABLED && !options.generatorFactory
        ) {
          return undefined;
        }
        return guarded(() => {
          const url = databaseUrl(env, AUTOPILOT_RUNTIME_ENV.daily);
          const feature = generationFeature(env);
          const key = resolveProviderApiKey("openai", (name) => env.get(name));
          if (!key.ok) throw unavailable();
          const daily = connect(url);
          const generator =
            (options.generatorFactory ?? createAutopilotGenerator)({
              feature,
              context: createGenerationContextReader(daily),
              budgetForClaim: createGenerationLedgerBudget(daily),
              readEnv: (name) =>
                name === AUTOPILOT_RUNTIME_ENV.openai
                  ? key.key.reveal()
                  : undefined,
              fetch: transport(["https://api.openai.com"], feature.timeoutMs),
            });
          generationDb = createDbSession({ daily, worker: unusedConnection });
          return generator;
        });
      },
      db() {
        const db = generationDb;
        generationDb = undefined;
        if (!db) throw unavailable();
        return db;
      },
    },
    send: {
      // No simulated callback. With the real-send gate off worker_http
      // returns 503 without touching either accessor.
      realTransport() {
        sendDb = undefined;
        return guarded(() => {
          const url = databaseUrl(env, AUTOPILOT_RUNTIME_ENV.send);
          const worker = connect(url);
          const fetchImpl = transport([
            "https://api.x.com",
            "https://graph.threads.net",
          ], 10_000);
          sendDb = createDbSession({ daily: unusedConnection, worker });
          return fetchImpl;
        });
      },
      db() {
        const db = sendDb;
        sendDb = undefined;
        if (!db) throw unavailable();
        return db;
      },
    },
    xRefresh: {
      real() {
        return guarded(() => {
          const url = databaseUrl(env, AUTOPILOT_RUNTIME_ENV.xRefresh);
          const registry = xOAuthClientRegistryFromEnv((name) => env.get(name));
          const resolve = (ref: string) => {
            const client = registry(ref);
            if (
              !client ||
              /[\s\x00-\x1f\x7f]/u.test(client.clientId + client.clientSecret)
            ) return null;
            return client;
          };
          const defaultClient = resolve("default");
          if (!defaultClient) throw unavailable();
          return {
            connect: connect(url),
            resolveClient: (ref: string) =>
              ref === "default" ? defaultClient : guarded(() => resolve(ref)),
            fetchImpl: transport(["https://api.x.com"], 5_000),
          };
        });
      },
    },
    maintenance: {
      db() {
        return guarded(() => {
          const dailyUrl = databaseUrl(env, AUTOPILOT_RUNTIME_ENV.daily);
          const workerUrl = databaseUrl(env, AUTOPILOT_RUNTIME_ENV.send);
          return createDbSession({
            daily: connect(dailyUrl),
            worker: connect(workerUrl),
          }).maintenance;
        });
      },
    },
  };
}
