import { runPostonaXRefresh } from "../postona_reservations/x_refresh_runner.ts";
import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import type { XOAuthClientResolver } from "../x_v2_account_refresh.ts";
import { boundedConnect } from "./db_connection.ts";
import { budget, type LaneResult } from "./contracts.ts";

// The existing M2g runner performs sweep before selection. Bound each
// invocation to one account; provider transport must be explicitly injected.
export async function refreshLane(
  deps: { connect: PgConnect; resolveClient: XOAuthClientResolver; fetchImpl: typeof fetch },
  now: () => number = Date.now,
): Promise<LaneResult> {
  const time = budget(now);
  const connect = boundedConnect(deps.connect, time.remaining);
  const result = await time.run(() => runPostonaXRefresh({
    connect,
    resolveClient: deps.resolveClient,
    fetchImpl: (input, init) => time.run((signal) => {
      const boundedSignal = init?.signal ? AbortSignal.any([init.signal, signal]) : signal;
      return deps.fetchImpl(input, { ...init, signal: boundedSignal });
    }, 5_000, 5_000),
    timeoutMs: 5_000,
    statementTimeoutMs: 3_000,
    limit: 1,
  }));
  return { processed: result.outcomes.length, errors: result.outcomes.filter((r) => r.kind !== "refreshed").length };
}
