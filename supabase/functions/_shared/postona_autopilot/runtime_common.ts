import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import type { createDriverConnect } from "../postona_reservations/postgres_driver.ts";
import { abortable, until } from "./contracts.ts";

export const DAILY_DATABASE_URL = "POSTONA_AUTOPILOT_DAILY_DATABASE_URL";
export type RuntimeEnv = { get(name: string): string | undefined };
export type RuntimeOptions = Readonly<{
  connectFactory?: typeof createDriverConnect;
  fetch?: typeof fetch;
  timeoutMs?: number;
}>;

export const unavailable = () => new Error("AUTOPILOT_RUNTIME_UNAVAILABLE");
export const unusedConnection: PgConnect = () => Promise.reject(unavailable());

// The connection factory itself is lazy. Verify the URL shape before a test
// substitution or the existing production factory can construct a connector.
export function databaseUrl(env: RuntimeEnv, name: string): string {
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

export function guarded<T>(work: () => T): T {
  try {
    return work();
  } catch {
    throw unavailable();
  }
}

// The native driver and fetch are selected only when an authenticated factory calls a port.
export function runtimePorts(options: RuntimeOptions) {
  return {
    connect(databaseUrl: string): PgConnect {
      if (options.connectFactory) {
        return options.connectFactory({ databaseUrl });
      }
      let connector: PgConnect | undefined;
      return async () => {
        // The driver's platform dependency can read environment options at import.
        // Load it only when an authenticated lane actually opens a connection.
        if (!connector) {
          const { createDriverConnect } = await import(
            "../postona_reservations/postgres_driver.ts"
          );
          connector ??= createDriverConnect({ databaseUrl });
        }
        return await connector();
      };
    },
    transport: (origins: readonly string[], timeoutMs: number) =>
      restrictedFetch(
        options.fetch ?? globalThis.fetch,
        origins,
        Math.min(options.timeoutMs ?? timeoutMs, timeoutMs),
      ),
  };
}
