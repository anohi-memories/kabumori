import assert from "node:assert/strict";
import { createHttpHandler } from "../../postona-autopilot-api/http.ts";
import { createAutopilotDb } from "./db.ts";
import { TEMP_TERMS } from "./terms.ts";

const USER = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2026-12-23T05:00:00Z");
const BRAND = "sample-brand";
const TEXT = "synthetic test content";
const secretMarker = "synthetic-secret-marker";
const settings = { theme: TEXT, tone: "friendly", perDay: 2, start: "09:00", end: "18:00" };
const post = {
  ref: "a".repeat(32),
  provider: "x",
  at: "2026-12-23T09:00:00+09:00",
  state: "checking",
  reason: "LEASE_EXPIRED",
  body: TEXT,
  credential: secretMarker,
  reservation_id: USER,
};
const overview = {
  checkedAt: "2026-12-23T05:00:00Z",
  stopAll: false,
  providers: [{
    provider: "x",
    accountHandle: "@sample",
    state: "running",
    stopped: false,
    settings,
    settingsVersion: 2,
    slotTimes: ["09:00", "18:00"],
    token: secretMarker,
  }],
  xToday: null,
  credential: secretMarker,
  userId: USER,
};
const ownerRequests = [
  { action: "overview", brand: BRAND },
  { action: "posts", brand: BRAND, from: "2026-12-22T15:00:00Z", to: "2026-12-23T15:00:00Z" },
  {
    action: "save_with_consent",
    brand: BRAND,
    provider: "x",
    settings,
    expectedSettingsVersion: 2,
    termsVersion: TEMP_TERMS.version,
  },
  { action: "enable", brand: BRAND, provider: "x" },
  { action: "disable", brand: BRAND, provider: "threads" },
  { action: "pause", brand: BRAND, scope: "all" },
  { action: "resume", brand: BRAND, scope: "threads" },
];
function jwt(over: Record<string, unknown> = {}) {
  const claims = {
    sub: USER,
    role: "authenticated",
    session_id: SESSION,
    is_anonymous: false,
    exp: NOW / 1000 + 900,
    ...over,
  };
  return "e30." + btoa(JSON.stringify(claims)).replace(/=/g, "") + ".test";
}
function harness(
  options: {
    gates?: { viewStop: boolean; start: boolean };
    user?: Record<string, unknown>;
    raw?: unknown;
    sqlNull?: boolean;
    commitLost?: boolean;
    authStatus?: number;
  } = {},
) {
  const queries: { text: string; args?: unknown[] }[] = [];
  let released = 0, authCalls = 0, connections = 0;
  const env = {
    get: (name: string) =>
      ({
        SUPABASE_URL: "https://example.invalid",
        SUPABASE_ANON_KEY: "sb_publishable_dummy",
        POSTONA_AUTOPILOT_DATABASE_URL: "dummy-db",
      } as Record<string, string>)[name],
  };
  const connect = async () => {
    connections++;
    return {
      client: {
        queryArray: async (q: { text: string; args?: unknown[] }) => {
          queries.push(q);
          if (q.text === "COMMIT" && options.commitLost) throw new Error(secretMarker);
          if (q.text.startsWith("SELECT postona_ai.")) {
            let data: unknown;
            if (q.args?.[0] !== BRAND) data = { code: "NOT_OWNER" };
            else if (Object.hasOwn(options, "raw")) data = options.raw;
            else if (q.text.includes("ai_overview_v2")) data = overview;
            else if (q.text.includes("ai_posts_v2")) data = { posts: [post], truncated: false };
            else data = { code: "ok", consentId: USER, credential: secretMarker, epoch: 3 };
            return { rows: [[options.sqlNull ? null : JSON.stringify(data)]] };
          }
          return { rows: [] };
        },
      },
      release: async () => {
        released++;
      },
    };
  };
  const handler = createHttpHandler(env, {
    gates: options.gates ?? { viewStop: true, start: true },
    now: () => NOW,
    connect,
    fetch: async (input, init) => {
      authCalls++;
      assert.equal(input, "https://example.invalid/auth/v1/user");
      assert.equal(new Headers(init?.headers).get("apikey"), "sb_publishable_dummy");
      assert.match(new Headers(init?.headers).get("authorization") ?? "", /^Bearer /);
      return new Response(
        JSON.stringify({
          id: USER,
          role: "authenticated",
          aud: "authenticated",
          is_anonymous: false,
          ...options.user,
        }),
        { status: options.authStatus ?? 200 },
      );
    },
  });
  async function send(
    body: unknown,
    authorization: string | null = `Bearer ${jwt()}`,
    method = "POST",
  ) {
    const headers: Record<string, string> = {};
    if (authorization !== null) headers.authorization = authorization;
    const r = await handler(
      new Request("https://example.invalid/autopilot", {
        method,
        headers,
        ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
      }),
    );
    return { status: r.status, body: await r.json() };
  }
  return { send, queries, connect, counts: () => ({ released, authCalls, connections }) };
}
Deno.test("static gate is closed before environment, request body, Auth and DB", async () => {
  const handler = createHttpHandler({
    get: () => {
      throw Error("must not read");
    },
  });
  const res = await handler(
    new Request("https://example.invalid", { method: "POST", body: "invalid" }),
  );
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { ok: false, code: "NOT_AVAILABLE" });
});
Deno.test("missing login, anonymous, expired, wrong role and Auth rejection never reach DB", async () => {
  for (
    const authorization of [
      null,
      "Bearer invalid",
      `Bearer ${jwt({ is_anonymous: true })}`,
      `Bearer ${jwt({ is_anonymous: null })}`,
      `Bearer ${jwt({ exp: NOW / 1000 })}`,
      `Bearer ${jwt({ sub: SESSION })}`,
      `Bearer ${jwt({ role: "service_role" })}`,
    ]
  ) {
    const h = harness();
    assert.equal((await h.send(ownerRequests[0], authorization)).status, 401);
    assert.equal(h.counts().connections, 0);
  }
  for (const options of [{ user: { is_anonymous: true } }, { authStatus: 401 }]) {
    const h = harness(options);
    assert.equal((await h.send(ownerRequests[0])).status, 401);
    assert.equal(h.counts().connections, 0);
  }
});
Deno.test("only seven strict operations, validated window and no user-supplied role/function/hash", async () => {
  const h = harness();
  for (
    const data of [
      { action: "constructor", brand: BRAND },
      { action: "grant", brand: BRAND },
      { ...ownerRequests[0], role: "service_role" },
      { ...ownerRequests[0], functionName: "pg_catalog.pg_sleep" },
      { ...ownerRequests[0], brand: "'; DROP TABLE x" },
      { ...ownerRequests[1], to: "2027-01-01T00:00:00Z" },
      { ...ownerRequests[1], from: null },
      { ...ownerRequests[2], termsSha256: "a".repeat(64) },
      { ...ownerRequests[2], settings: { ...settings, credential: secretMarker } },
      { ...ownerRequests[2], settings: { ...settings, perDay: 5, end: "09:30" } },
      { ...ownerRequests[6], scope: "instagram" },
    ]
  ) assert.equal((await h.send(data)).status, 422, JSON.stringify(data));
  assert.equal((await h.send(ownerRequests[0], null, "GET")).status, 405);
  assert.deepEqual(h.counts(), { released: 0, authCalls: 0, connections: 0 });
});
Deno.test("other brand is refused by the owner RPC for all seven operations", async () => {
  const h = harness();
  for (const action of ownerRequests) {
    const answer = await h.send({ ...action, brand: "another-brand" });
    assert.deepEqual(answer, { status: 403, body: { ok: false, code: "NOT_OWNER" } });
  }
  assert.equal(h.counts().released, 7);
});
Deno.test("canonical terms hash generated on server, stale or client hash rejected", async () => {
  const h = harness();
  assert.deepEqual(await h.send({ ...ownerRequests[2], termsVersion: "obsolete" }), {
    status: 409,
    body: { ok: false, code: "TERMS_CHANGED" },
  });
  assert.equal(h.counts().connections, 0);
  assert.equal((await h.send({ ...ownerRequests[2], termsSha256: "a".repeat(64) })).status, 422);
  assert.equal(h.counts().connections, 0);
  const answer = await h.send(ownerRequests[2]);
  assert.deepEqual(answer, { status: 200, body: { ok: true } });
  const call = h.queries.find((q) => q.text.includes("update_settings_with_consent_v2"))!;
  const hash = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TEMP_TERMS.text)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  assert.deepEqual(call.args, [
    BRAND,
    "x",
    JSON.stringify({
      theme: TEXT,
      tone: "friendly",
      frequency: { perDay: 2 },
      posting_window: { start: "09:00", end: "18:00" },
    }),
    2,
    hash,
  ]);
  assert.ok(!call.text.includes(TEXT));
});
Deno.test("all DB calls fixed role, fixed function and bound values; projections exclude internal fields and logs", async () => {
  const h = harness();
  const original = {
    log: console.log,
    warn: console.warn,
    error: console.error,
    info: console.info,
  };
  const emitted: unknown[] = [];
  console.log =
    console.warn =
    console.error =
    console.info =
      (...args: unknown[]) => {
        emitted.push(args);
      };
  try {
    for (const input of ownerRequests) {
      const r = await h.send(input);
      assert.equal(r.status, 200);
      const serialized = JSON.stringify(r.body);
      assert.ok(!serialized.includes(secretMarker) && !serialized.includes(USER));
      if (input.action === "overview") {
        assert.equal(r.body.overview.xToday, null);
        assert.deepEqual(r.body.overview.terms, TEMP_TERMS);
      }
      if (input.action === "posts") {
        assert.deepEqual(r.body.posts, [{
          ref: post.ref,
          provider: "x",
          at: post.at,
          state: "checking",
          reason: "LEASE_EXPIRED",
          body: TEXT,
        }]);
      }
    }
  } finally {
    Object.assign(console, original);
  }
  assert.deepEqual(emitted, []);
  assert.equal(h.queries.filter((q) => q.text === "SET LOCAL ROLE authenticated").length, 7);
  assert.deepEqual(
    h.queries.filter((q) => q.text.startsWith("SELECT postona_ai.")).map((q) => q.text),
    [
      "SELECT postona_ai.ai_overview_v2($1::text)::text",
      "SELECT postona_ai.ai_posts_v2($1::text,$2::timestamptz,$3::timestamptz)::text",
      "SELECT postona_ai.update_settings_with_consent_v2($1::text,$2::text,$3::jsonb,$4::bigint,$5::text)::text",
      "SELECT postona_ai.set_enabled_v2($1::text,$2::text,$3::boolean)::text",
      "SELECT postona_ai.set_enabled_v2($1::text,$2::text,$3::boolean)::text",
      "SELECT postona_ai.stop_v2($1::text,$2::text,$3::boolean)::text",
      "SELECT postona_ai.stop_v2($1::text,$2::text,$3::boolean)::text",
    ],
  );
  for (const q of h.queries.filter((q) => q.text.startsWith("SELECT set_config"))) {
    assert.deepEqual(q.args, [
      JSON.stringify({
        sub: USER,
        role: "authenticated",
        session_id: SESSION,
        is_anonymous: false,
      }),
    ]);
  }
  assert.deepEqual(h.queries.filter((q) => q.text.includes("set_enabled_v2")).map((q) => q.args), [[
    BRAND,
    "x",
    true,
  ], [BRAND, "threads", false]]);
  assert.deepEqual(h.queries.filter((q) => q.text.includes("stop_v2")).map((q) => q.args), [[
    BRAND,
    "all",
    true,
  ], [BRAND, "threads", false]]);
  assert.equal(h.counts().released, 7);
});
Deno.test("invalid DB shape, unknown state and lost COMMIT fail closed without exposing raw errors", async () => {
  for (
    const raw of [
      { ...overview, providers: [{ ...overview.providers[0], state: "UNKNOWN" }] },
      { ...overview, xToday: { used: null, limit: 5 } },
      { code: secretMarker },
    ]
  ) {
    const h = harness({ raw });
    assert.deepEqual(await h.send(ownerRequests[0]), {
      status: 503,
      body: { ok: false, code: "STORE_UNAVAILABLE" },
    });
  }
  const h = harness({ commitLost: true });
  assert.deepEqual(await h.send(ownerRequests[3]), {
    status: 503,
    body: { ok: false, code: "STORE_UNAVAILABLE" },
  });
  assert.equal(h.queries.filter((q) => q.text.includes("set_enabled_v2")).length, 1);
  assert.equal(h.queries.at(-1)?.text, "ROLLBACK");
  assert.equal(h.counts().released, 1);
});
Deno.test("database adapter cannot dispatch arbitrary function names or wrong arity", async () => {
  const h = harness(), db = createAutopilotDb(h.connect);
  for (const [fn, args] of [["constructor", []], ["overview", []], ["pg_sleep", [1]]] as const) {
    await assert.rejects(
      db.call(fn as never, args, { userId: USER, sessionId: SESSION, isAnonymous: false }),
    );
  }
  assert.equal(h.counts().connections, 0);
});

Deno.test("secret configuration is refused before Auth or DB", async () => {
  for (
    const key of [
      "sb_secret_synthetic",
      "e30." + btoa(JSON.stringify({ role: "service_role" })).replace(/=/g, "") + ".test",
    ]
  ) {
    const handler = createHttpHandler({
      get: (name) =>
        ({
          SUPABASE_URL: "https://example.invalid",
          SUPABASE_ANON_KEY: key,
          POSTONA_AUTOPILOT_DATABASE_URL: "dummy",
        } as Record<string, string>)[name],
    }, {
      gates: { viewStop: true, start: true },
      fetch: () => {
        throw new Error("must not call Auth");
      },
      connect: () => {
        throw new Error("must not call DB");
      },
    });
    const response = await handler(
      new Request("https://example.invalid", {
        method: "POST",
        headers: { authorization: `Bearer ${jwt()}` },
        body: JSON.stringify(ownerRequests[0]),
      }),
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { ok: false, code: "NOT_CONFIGURED" });
  }
});

Deno.test("SQL NULL and JSON null return definite NOT_OWNER for each action", async () => {
  for (const options of [{ raw: null }, { sqlNull: true }]) {
    const h = harness(options);
    for (const action of ownerRequests) {
      assert.deepEqual(await h.send(action), {
        status: 403,
        body: { ok: false, code: "NOT_OWNER" },
      });
    }
    assert.equal(h.counts().released, 7);
  }
});
Deno.test("malformed single post becomes confirmation-only while valid rows remain visible", async () => {
  const good = { ...post, ref: "b".repeat(32), state: "posted", reason: null };
  const malformed = {
    ...post,
    provider: "bogus",
    at: "invalid",
    state: "posted",
    reason: "SEND_RESULT_UNKNOWN",
    body: secretMarker,
  };
  const h = harness({ raw: { posts: [post, malformed, good], truncated: false } });
  const response = await h.send(ownerRequests[1]);
  assert.equal(response.status, 200);
  assert.equal(response.body.posts.length, 3);
  assert.equal(response.body.posts[0].state, "checking");
  assert.deepEqual(response.body.posts[1], {
    ref: "unconfirmed:1",
    provider: null,
    at: null,
    state: "checking",
    reason: "PROVIDER_UNKNOWN",
    body: null,
  });
  assert.equal(response.body.posts[2].state, "posted");
  assert.ok(!JSON.stringify(response.body).includes(secretMarker));
});


Deno.test("overview projects only the explicit Threads reconnectSoon Boolean", async () => {
  for (const value of [undefined, null, "true", 1, {}, [], false, true]) {
    const x = { ...overview.providers[0], reconnectSoon: true };
    const threads = {
      ...overview.providers[0],
      provider: "threads",
      ...(value === undefined ? {} : { reconnectSoon: value }),
      expiresAt: secretMarker,
    };
    const h = harness({ raw: { ...overview, providers: [x, threads] } });
    const result = await h.send(ownerRequests[0]);
    assert.equal(result.status, 200);
    assert.equal(result.body.overview.providers[0].reconnectSoon, false);
    assert.equal(result.body.overview.providers[1].reconnectSoon, value === true);
    assert.equal(result.body.overview.providers[1].state, "running");
    assert.equal(result.body.overview.providers[1].settingsVersion, 2);
    assert.equal(JSON.stringify(result.body).includes(secretMarker), false);
    assert.equal("expiresAt" in result.body.overview.providers[1], false);
  }
});


Deno.test("view/stop and start: every operation under each gate combination", async () => {
  for (const viewStop of [false, true]) {
    for (const start of [false, true]) {
      const gates = { viewStop, start };
      let reads = 0;
      const guarded = createHttpHandler({
        get() {
          reads++;
          throw new Error("closed operation consulted configuration");
        },
      }, { gates });
      for (const input of ownerRequests) {
        const allowed = ["overview", "posts", "disable", "pause"].includes(input.action);
        const open = allowed ? viewStop : start;
        const h = harness({ gates });
        const result = await h.send(input);
        if (open) {
          assert.equal(result.status, 200, input.action);
          assert.equal(h.counts().authCalls, 1);
          assert.equal(h.counts().connections, 1);
        } else {
          assert.deepEqual(result, { status: 503, body: { ok: false, code: "NOT_AVAILABLE" } });
          assert.deepEqual(h.counts(), { released: 0, authCalls: 0, connections: 0 });
          const response = await guarded(new Request("https://example.invalid/api", {
            method: "POST", body: JSON.stringify(input),
          }));
          assert.equal(response.status, 503);
          assert.equal(reads, 0);
        }
      }
    }
  }
});
