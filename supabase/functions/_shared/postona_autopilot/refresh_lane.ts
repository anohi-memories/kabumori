import { runPostonaXRefresh } from "../postona_reservations/x_refresh_runner.ts";
import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import type { XOAuthClientResolver } from "../x_v2_account_refresh.ts";
import { budget, type LaneResult } from "./contracts.ts";

// The existing M2g runner performs sweep before selection. Bound each
// invocation to one account; provider transport must be explicitly injected.
export async function refreshLane(
  deps: { connect: PgConnect; resolveClient: XOAuthClientResolver; fetchImpl: typeof fetch },
  now: () => number = Date.now,
): Promise<LaneResult> {
  const time = budget(now);
  // The M2g runner has multiple database-only reconciliation calls. Bound
  // each statement and refuse new sessions once the lane budget is exhausted.
  const connect: PgConnect = async () => {
    if (time.remaining() < 4_000) throw new Error("REFRESH_BUDGET_EXHAUSTED");
    const session = await deps.connect();
    return {
      client: {
        queryArray(query) {
          if (query.text === "SET LOCAL statement_timeout = '15s'") {
            return session.client.queryArray({ text: "SET LOCAL statement_timeout = '3s'" });
          }
          return session.client.queryArray(query);
        },
      },
      release: () => session.release(),
    };
  };
  const result = await runPostonaXRefresh({
    connect,
    resolveClient: deps.resolveClient,
    fetchImpl: (input, init) => {
      if (time.remaining() < 5_000) return Promise.reject(new Error("REFRESH_BUDGET_EXHAUSTED"));
      const signal = init?.signal ? AbortSignal.any([init.signal, time.signal()]) : time.signal();
      return deps.fetchImpl(input, { ...init, signal });
    },
    timeoutMs: 5_000,
    limit: 1,
  });
  return { processed: result.outcomes.length, errors: result.outcomes.filter((r) => r.kind !== "refreshed").length };
}
