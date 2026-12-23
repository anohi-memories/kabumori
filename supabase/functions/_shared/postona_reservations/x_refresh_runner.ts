// POSTONA M2g source candidate. No Edge entry or real connection is wired here.
import {
  runXTokenRefresh,
  type XOAuthClientResolver,
  XRefreshLease,
  type XTokenRefreshOutcome,
  type XTokenRefreshPort,
} from "../x_v2_account_refresh.ts";
import type { PgConnect, PgQueryClient } from "./postgres_db.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const ACCOUNT = /^[a-z][a-z0-9_]{1,80}$/u;
const TOKEN = /^[!-~]{16,4096}$/u;
const CLIENT_REF = /^[a-zA-Z0-9_-]{1,80}$/u;
const BEGIN_CODES = new Set([
  "INVALID_ARGUMENT", "X_REFRESH_NOT_NEEDED", "X_REFRESH_OP_USED", "X_SEND_IN_FLIGHT",
  "X_REFRESH_PRECHECK_REFUSED", "X_REFRESH_BACKOFF", "X_REFRESH_CREDENTIAL_UNAVAILABLE",
  "X_REFRESH_BUSY", "X_REFRESH_UNAVAILABLE", "X_ACCOUNT_NOT_FOUND", "X_ACCOUNT_NOT_X",
  "X_ACCOUNT_NOT_VERIFIED", "X_ACCOUNT_PUBLISH_DISABLED", "X_REFRESH_CLIENT_NOT_CONFIGURED",
  "X_REFRESH_CREDENTIAL_NOT_CONFIGURED", "X_REFRESH_SECRET_REF_SHARED", "X_REFRESH_IN_PROGRESS",
  "X_REFRESH_BLOCKED_UNCERTAIN", "X_REFRESH_REAUTH_REQUIRED", "X_REFRESH_ROLLOUT_OFF",
  "X_REFRESH_PILOT_EXPIRED", "X_REFRESH_PILOT_LIMIT_REACHED", "X_REFRESH_PILOT_BLOCKED_BY_ERROR",
]);
const MAX_COMMIT_RETRIES = 3;

type Query = { text: string; args?: unknown[] };

function scalar(rows: unknown[][]): unknown {
  if (rows.length !== 1 || rows[0].length !== 1) throw new Error("X_REFRESH_UNAVAILABLE");
  return rows[0][0];
}

/** All calls use a new transaction, a constant role and parameterized SQL. Results are usable only after COMMIT. */
async function transact<T>(connect: PgConnect, query: Query, parse: (rows: unknown[][]) => T, statementTimeoutMs = 15_000): Promise<T> {
  if (!Number.isSafeInteger(statementTimeoutMs) || statementTimeoutMs < 1 || statementTimeoutMs > 15_000) {
    throw new Error("X_REFRESH_REQUEST_INVALID");
  }
  let client: PgQueryClient | undefined;
  let release: (() => Promise<void>) | undefined;
  try {
    const session = await connect();
    client = session.client;
    release = () => session.release();
    await client.queryArray({ text: "BEGIN ISOLATION LEVEL READ COMMITTED" });
    await client.queryArray({ text: "SET LOCAL ROLE postona_x_refresh_runner" });
    await client.queryArray({ text: statementTimeoutMs === 15_000 ? "SET LOCAL statement_timeout = '15s'" : "SET LOCAL statement_timeout = '" + statementTimeoutMs + "ms'" });
    const result = parse((await client.queryArray(query)).rows);
    await client.queryArray({ text: "COMMIT" });
    return result;
  } catch {
    await client?.queryArray({ text: "ROLLBACK" }).catch(() => undefined);
    throw new Error("X_REFRESH_UNAVAILABLE");
  } finally {
    await release?.().catch(() => undefined);
  }
}

export function createPostonaXRefreshPort(connect: PgConnect, socialAccountId: string, opId: string, statementTimeoutMs = 15_000): XTokenRefreshPort {
  if (!ACCOUNT.test(socialAccountId) || !UUID.test(opId)) throw new Error("X_REFRESH_REQUEST_INVALID");

  async function readOperation(): Promise<unknown> {
    return await transact(connect, {
      text: "SELECT postona_ai.x_refresh_op_v2($1::uuid)",
      args: [opId],
    }, scalar, statementTimeoutMs);
  }

  return {
    async begin() {
      const result = await transact(connect, {
        text: "SELECT code,lease_token,oauth_client_ref,refresh_token FROM postona_ai.x_refresh_begin_v2($1::text,$2::uuid)",
        args: [socialAccountId, opId],
      }, (rows) => {
        if (rows.length !== 1 || rows[0].length !== 4) throw new Error("X_REFRESH_UNAVAILABLE");
        const [code, lease, client, token] = rows[0];
        if (code !== "ok") {
          if (lease !== null || client !== null || token !== null) throw new Error("X_REFRESH_UNAVAILABLE");
          return { code: typeof code === "string" && BEGIN_CODES.has(code) ? code : "X_REFRESH_UNAVAILABLE" };
        }
        if (typeof lease !== "string" || !UUID.test(lease) || typeof client !== "string" || !CLIENT_REF.test(client) ||
            typeof token !== "string" || !TOKEN.test(token)) throw new Error("X_REFRESH_UNAVAILABLE");
        return { lease: new XRefreshLease(lease, client, token) };
      }, statementTimeoutMs);
      if (result.lease) return result.lease;
      throw new Error(result.code);
    },
    async commit(lease, accessToken, refreshToken, expiresIn) {
      const query = {
        text: "SELECT postona_ai.x_refresh_commit_v2($1::uuid,$2::uuid,$3::text,$4::text,$5::int)",
        args: [opId, lease.leaseToken, accessToken, refreshToken, expiresIn],
      };
      for (let attempt = 0; attempt <= MAX_COMMIT_RETRIES; attempt++) {
        let answer: unknown;
        try {
          answer = await transact(connect, query, scalar, statementTimeoutMs);
        } catch {
          // The database COMMIT may already have succeeded. Always read back before a retry.
        }
        if (answer === "committed" || answer === "account_changed" || answer === "lease_lost") return answer;
        if (answer !== undefined && answer !== "X_REFRESH_BUSY") throw new Error("X_REFRESH_PERSIST_FAILED");
        let state: unknown;
        try {
          state = await readOperation();
        } catch {
          throw new Error("X_REFRESH_PERSIST_FAILED");
        }
        if (state === "refreshed") return "committed";
        if (state !== "started") return "lease_lost";
        // Only the identical database write is retried. Never replay the provider request.
      }
      throw new Error("X_REFRESH_PERSIST_FAILED");
    },
    async release(lease, outcome, code) {
      const result = await transact(connect, {
        text: "SELECT postona_ai.x_refresh_release_v2($1::uuid,$2::uuid,$3::text,$4::text)",
        args: [opId, lease.leaseToken, outcome, code],
      }, scalar, statementTimeoutMs);
      if (result !== outcome && result !== "lease_lost") throw new Error("X_REFRESH_UNAVAILABLE");
      return result === "lease_lost" ? result : outcome;
    },
  };
}

export async function runPostonaXRefresh(deps: {
  connect: PgConnect;
  resolveClient: XOAuthClientResolver;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  limit?: number;
  operationId?: () => string;
  statementTimeoutMs?: number;
}): Promise<{ swept: number; outcomes: XTokenRefreshOutcome[] }> {
  const limit = deps.limit ?? 20;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("X_REFRESH_REQUEST_INVALID");
  const swept = await transact(deps.connect, { text: "SELECT postona_ai.x_refresh_sweep_v2()" }, (rows) => {
    const value = scalar(rows);
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("X_REFRESH_UNAVAILABLE");
    return value;
  }, deps.statementTimeoutMs);
  const accounts = await transact(deps.connect, {
    text: "SELECT social_account_id FROM postona_ai.x_refresh_candidates_v2($1::int)", args: [limit],
  }, (rows) => {
    if (rows.length > limit || rows.some((r) => r.length !== 1 || typeof r[0] !== "string" || !ACCOUNT.test(r[0]))) {
      throw new Error("X_REFRESH_UNAVAILABLE");
    }
    return [...new Set(rows.map((r) => r[0] as string))];
  }, deps.statementTimeoutMs);

  const outcomes: XTokenRefreshOutcome[] = [];
  for (const account of accounts) {
    const opId = (deps.operationId ?? crypto.randomUUID.bind(crypto))();
    const port = createPostonaXRefreshPort(deps.connect, account, opId, deps.statementTimeoutMs);
    outcomes.push(await runXTokenRefresh(port, deps.resolveClient, { fetchImpl: deps.fetchImpl, timeoutMs: deps.timeoutMs }));
  }
  return { swept, outcomes };
}
