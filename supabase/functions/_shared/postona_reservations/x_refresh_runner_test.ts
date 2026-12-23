import { deepStrictEqual, equal, ok } from "node:assert/strict";
import type { PgConnect } from "./postgres_db.ts";
import { runPostonaXRefresh } from "./x_refresh_runner.ts";

const account = "sa_synthetic";
const op = "00000000-0000-4000-8000-000000000001";
const lease = "00000000-0000-4000-8000-000000000002";
const oldRefresh = "synthetic-old-refresh-123";
const newAccess = "synthetic-new-access-123";
const newRefresh = "synthetic-new-refresh-123";
const client = { clientId: "fake-client", clientSecret: "synthetic-client-secret" };
const confirmed = () => Response.json({ access_token: newAccess, refresh_token: newRefresh, expires_in: 7200 });

type FakeOptions = {
  beginCode?: string;
  loseBegin?: boolean;
  commits?: ("busy" | "lost_committed" | "lost_started" | "committed" | "lease_lost")[];
  candidates?: string[];
};

function fakeDb(options: FakeOptions = {}) {
  const calls: { name: string; args: unknown[] }[] = [];
  let state = "started";
  let sessions = 0;
  let releases = 0;
  const attempts = [...(options.commits ?? ["committed"])];
  const connect: PgConnect = async () => {
    sessions++;
    let roleSet = false;
    let inTransaction = false;
    let lost = false;
    return {
      client: {
        async queryArray({ text, args = [] }) {
          if (text === "BEGIN ISOLATION LEVEL READ COMMITTED") {
            inTransaction = true;
            return { rows: [] };
          }
          if (text === "SET LOCAL ROLE postona_x_refresh_runner") {
            ok(inTransaction);
            roleSet = true;
            return { rows: [] };
          }
          if (text === "SET LOCAL statement_timeout = '15s'") return { rows: [] };
          if (text === "ROLLBACK") return { rows: [] };
          if (text === "COMMIT") {
            if (lost) throw new Error(oldRefresh);
            return { rows: [] };
          }
          ok(roleSet && inTransaction);
          const name = /postona_ai\.(x_refresh_\w+_v2)/u.exec(text)?.[1];
          ok(name);
          calls.push({ name, args });
          switch (name) {
            case "x_refresh_sweep_v2": return { rows: [[0]] };
            case "x_refresh_candidates_v2": return { rows: (options.candidates ?? [account]).map(id => [id]) };
            case "x_refresh_begin_v2":
              if (options.loseBegin) lost = true;
              return { rows: [options.beginCode ? [options.beginCode, null, null, null] : ["ok", lease, "x_default", oldRefresh]] };
            case "x_refresh_commit_v2": {
              const result = attempts.shift() ?? "busy";
              if (result === "busy") return { rows: [["X_REFRESH_BUSY"]] };
              if (result === "lost_committed" || result === "committed") state = "refreshed";
              if (result.startsWith("lost_")) lost = true;
              return { rows: [[result === "lease_lost" ? result : "committed"]] };
            }
            case "x_refresh_op_v2": return { rows: [[state]] };
            case "x_refresh_release_v2": return { rows: [[args[2]]] };
            default: throw new Error("unexpected query");
          }
        },
      },
      async release() { releases++; },
    };
  };
  return { connect, calls, assertClosed: () => equal(sessions, releases) };
}

async function scenario(options: FakeOptions, respond: (signal: AbortSignal) => Response | Promise<Response>, expectedKind: string, expectedRequests = 1) {
  const db = fakeDb(options);
  let requests = 0;
  const result = await runPostonaXRefresh({
    connect: db.connect,
    operationId: () => op,
    resolveClient: (reference) => {
      equal(reference, "x_default");
      return client;
    },
    timeoutMs: 5,
    fetchImpl: async (url, init) => {
      requests++;
      equal(url, "https://api.x.com/2/oauth2/token");
      equal(init?.method, "POST");
      equal(init?.redirect, "manual");
      ok(init?.body instanceof URLSearchParams);
      equal(init.body.get("grant_type"), "refresh_token");
      equal(init.body.get("refresh_token"), oldRefresh);
      return await respond(init.signal!);
    },
  });
  equal(requests, expectedRequests);
  equal(result.outcomes.length, 1);
  equal(result.outcomes[0].kind, expectedKind);
  equal(result.outcomes[0].tokenRequests, expectedRequests);
  for (const secret of [oldRefresh, newAccess, newRefresh, lease, client.clientSecret]) {
    equal(JSON.stringify(result).includes(secret), false);
  }
  db.assertClosed();
  return { ...db, result };
}

Deno.test("sweep, deduplicated account begin, confirmed provider and exact commit", async () => {
  const { calls } = await scenario({ candidates: [account, account] }, confirmed, "refreshed");
  deepStrictEqual(calls.map(c => c.name), ["x_refresh_sweep_v2", "x_refresh_candidates_v2", "x_refresh_begin_v2", "x_refresh_commit_v2"]);
  deepStrictEqual(calls[2].args, [account, op]);
  deepStrictEqual(calls[3].args, [op, lease, newAccess, newRefresh, 7200]);
});

for (const [status, body, kind, code] of [
  [429, {}, "not_rotated", "X_REFRESH_RATE_LIMITED"],
  [400, { error: "invalid_grant" }, "reauth_required", "X_REFRESH_GRANT_REJECTED"],
  [401, {}, "not_rotated", "X_REFRESH_CLIENT_REJECTED_401"],
  [503, {}, "uncertain", "X_REFRESH_HTTP_503"],
  [200, { access_token: 5 }, "uncertain", "X_REFRESH_RESPONSE_INVALID"],
] as const) {
  Deno.test("provider classification " + status, async () => {
    const { calls } = await scenario({}, () => Response.json(body, { status }), kind);
    deepStrictEqual(calls.at(-1)?.args, [op, lease, kind, code]);
    equal(calls.some(c => c.name === "x_refresh_commit_v2"), false);
  });
}

Deno.test("timeout settles uncertain without second provider request", async () => {
  const { calls } = await scenario({}, signal => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(new Error(oldRefresh)), { once: true });
  }), "uncertain");
  deepStrictEqual(calls.at(-1)?.args, [op, lease, "uncertain", "X_REFRESH_NETWORK_UNCERTAIN"]);
});

Deno.test("begin refusal and lost begin response cause zero provider requests", async () => {
  for (const opts of [{ beginCode: "X_REFRESH_BUSY" }, { loseBegin: true }]) {
    const { calls } = await scenario(opts, confirmed, "not_started", 0);
    equal(calls.at(-1)?.name, "x_refresh_begin_v2");
  }
});

Deno.test("commit lock timeout and lost uncommitted response read back then retry identical args", async () => {
  const { calls } = await scenario({ commits: ["busy", "lost_started", "busy", "committed"] }, confirmed, "refreshed");
  deepStrictEqual(calls.slice(3).map(c => c.name), [
    "x_refresh_commit_v2", "x_refresh_op_v2", "x_refresh_commit_v2", "x_refresh_op_v2",
    "x_refresh_commit_v2", "x_refresh_op_v2", "x_refresh_commit_v2",
  ]);
  for (const c of calls.filter(c => c.name === "x_refresh_commit_v2")) {
    deepStrictEqual(c.args, [op, lease, newAccess, newRefresh, 7200]);
  }
});

Deno.test("lost committed response is read back and never replayed", async () => {
  const { calls } = await scenario({ commits: ["lost_committed"] }, confirmed, "refreshed");
  deepStrictEqual(calls.slice(3).map(c => c.name), ["x_refresh_commit_v2", "x_refresh_op_v2"]);
});

Deno.test("commit retries capped and an exhausted operation is marked uncertain", async () => {
  const { calls } = await scenario({ commits: ["busy", "busy", "busy", "busy"] }, confirmed, "uncertain");
  equal(calls.filter(c => c.name === "x_refresh_commit_v2").length, 4);
  equal(calls.filter(c => c.name === "x_refresh_op_v2").length, 4);
  deepStrictEqual(calls.at(-1)?.args, [op, lease, "uncertain", "X_REFRESH_PERSIST_FAILED"]);
});
