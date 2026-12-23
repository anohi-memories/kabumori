import { budget, abortable, type LaneResult } from "./contracts.ts";
import { buildRefreshUrl, parseRefreshResponse, REFRESH_TIMEOUT_MS } from "../social/threads_token_refresh.ts";

export type RefreshResultCode = "THREADS_REFRESH_TOKEN_INVALID" | "THREADS_REFRESH_REJECTED" |
  "THREADS_REFRESH_UNAVAILABLE" | "THREADS_REFRESH_RESPONSE_MALFORMED";
export type ThreadsRefreshClaim = { code: "ok"; lease: string; accessToken: string } |
  { code: "busy" | "not_due" | "unavailable" | "credential_unavailable" | "INVALID_ARGUMENT" };
export interface ThreadsRefreshDb {
  sweep(): Promise<number>;
  candidates(limit: number): Promise<string[]>;
  begin(account: string, operation: string): Promise<ThreadsRefreshClaim>;
  commit(operation: string, lease: string, token: string, expiresAt: number): Promise<string>;
  release(operation: string, lease: string, code: RefreshResultCode): Promise<string>;
  outcome(operation: string): Promise<string | null>;
}
export type ThreadsRefreshTransport = (url: string, init: RequestInit) => Promise<Response>;

/** One request per successful, observed claim. The credential only crosses the
 * explicitly injected transport and commit port; no response content is logged. */
export async function threadsRefreshLane(db: ThreadsRefreshDb, transport: ThreadsRefreshTransport,
  now: () => number = Date.now, newId: () => string = () => crypto.randomUUID()): Promise<LaneResult> {
  const time = budget(now);
  const result = { processed: 0, errors: 0 };
  try { await time.run(() => db.sweep(), 0, 5_000); } catch { result.errors++; }
  let accounts: string[];
  try { accounts = await time.run(() => db.candidates(5), 0, 5_000); }
  catch { return { ...result, errors: result.errors + 1 }; }
  if (accounts.length > 5 || new Set(accounts).size !== accounts.length) return { ...result, errors: result.errors + 1 };
  for (const account of accounts) {
    if (time.remaining() < 17_000) break;
    const operation = newId();
    let claim: ThreadsRefreshClaim;
    try { claim = await time.run(() => db.begin(account, operation), 12_000, 5_000); }
    catch { result.errors++; continue; } // Lost begin reply: never send.
    if (claim.code !== "ok") {
      if (claim.code !== "busy" && claim.code !== "not_due") result.errors++;
      continue;
    }
    result.processed++;
    let received: ReturnType<typeof parseRefreshResponse>;
    try {
      const url = buildRefreshUrl(claim.accessToken);
      const requestedAt = now();
      received = await time.run(async signal => {
        const response = await abortable(signal, () => transport(url, { method: "GET", redirect: "error", signal }));
        if (response.redirected) return { kind: "uncertain", code: "THREADS_REFRESH_UNAVAILABLE" } as const;
        const body = await abortable(signal, () => response.text());
        return parseRefreshResponse(response.status, body, requestedAt);
      }, 5_000, REFRESH_TIMEOUT_MS);
    } catch {
      received = { kind: "uncertain", code: "THREADS_REFRESH_UNAVAILABLE" };
    }
    if (received.kind === "refreshed") {
      const next = received;
      const save = () => db.commit(operation, claim.lease, next.accessToken, next.expiresAt);
      let committed = false;
      for (let attempt = 0; attempt < 2 && time.remaining() > 0; attempt++) {
        try {
          const saved = await time.run(save, 0, 5_000);
          if (saved === "committed") { committed = true; break; }
          if (saved !== "busy") break;
        } catch {
          // An ambiguous COMMIT must be read back before another write.
          // Only a known started operation permits the same save again.
          let outcome;
          try { outcome = await time.run(() => db.outcome(operation), 0, 3_000); }
          catch { break; }
          if (outcome === "refreshed") { committed = true; break; }
          if (outcome !== "started") break;
        }
      }
      if (!committed) result.errors++;
    } else {
      const code = received.code;
      result.errors++;
      // The release outcome is best effort. If lost, the 60 s expiry/sweep
      // resolves it; the same operation is never sent again.
      try { await time.run(() => db.release(operation, claim.lease, code), 0, 5_000); } catch { /* already counted */ }
    }
  }
  return result;
}
