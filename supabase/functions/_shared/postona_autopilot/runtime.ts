import { REFRESH_TIMEOUT_MS } from "../social/threads_token_refresh.ts";
import { xOAuthClientRegistryFromEnv } from "../x_v2_account_refresh.ts";
import type { DbSession } from "./contracts.ts";
import { createDbSession } from "./db.ts";
import {
  DAILY_DATABASE_URL,
  databaseUrl,
  guarded,
  type RuntimeEnv,
  type RuntimeOptions,
  runtimePorts,
  unavailable,
  unusedConnection,
} from "./runtime_common.ts";
import { createThreadsRefreshDb } from "./threads_refresh_db.ts";
import type { createThreadsRefreshHandler } from "./threads_refresh_http.ts";
import type { ThreadsRefreshDb } from "./threads_refresh_lane.ts";
import type {
  createMaintenanceHandler,
  createRefreshHandler,
  createSendHandler,
} from "./worker_http.ts";

export const AUTOPILOT_RUNTIME_ENV = Object.freeze({
  daily: DAILY_DATABASE_URL,
  send: "POSTONA_AUTOPILOT_SEND_DATABASE_URL",
  xRefresh: "POSTONA_AUTOPILOT_X_REFRESH_DATABASE_URL",
  threadsRefresh: "POSTONA_AUTOPILOT_THREADS_REFRESH_DATABASE_URL",
});

type RuntimeParts = {
  send: NonNullable<Parameters<typeof createSendHandler>[1]>;
  xRefresh: NonNullable<Parameters<typeof createRefreshHandler>[1]>;
  threadsRefresh: NonNullable<
    Parameters<typeof createThreadsRefreshHandler>[1]
  >;
  maintenance: NonNullable<Parameters<typeof createMaintenanceHandler>[1]>;
};

/** Assemble lazy dependencies. The handlers only call them after their gates
 * and worker authentication. Assembly does not consult the environment.
 */
export function createAutopilotRuntimeParts(
  env: RuntimeEnv,
  options: RuntimeOptions = {},
): RuntimeParts {
  const { connect, transport } = runtimePorts(options);
  let sendDb: DbSession | undefined;
  let threadsRefreshDb: ThreadsRefreshDb | undefined;
  return {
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
    threadsRefresh: {
      transport() {
        threadsRefreshDb = undefined;
        return guarded(() => {
          const url = databaseUrl(env, AUTOPILOT_RUNTIME_ENV.threadsRefresh);
          const fetchImpl = transport(
            ["https://graph.threads.net"],
            REFRESH_TIMEOUT_MS,
          );
          threadsRefreshDb = createThreadsRefreshDb(connect(url));
          return fetchImpl;
        });
      },
      db() {
        const db = threadsRefreshDb;
        threadsRefreshDb = undefined;
        if (!db) throw unavailable();
        return db;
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
