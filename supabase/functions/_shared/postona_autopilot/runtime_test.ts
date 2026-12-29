import assert from "node:assert/strict";
import { listModelSpecs } from "../ai_provider/model_catalog.ts";
import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import {
  type AutopilotGeneratorOptions,
  createAutopilotGenerator,
  POSTONA_AUTOPILOT_GENERATION_ENABLED,
} from "./generator.ts";
import {
  AUTOPILOT_RUNTIME_ENV,
  createAutopilotRuntimeParts,
} from "./runtime.ts";
import {
  AUTOPILOT_GENERATE_ENV,
  createAutopilotGenerateRuntime,
} from "./runtime_generate.ts";
import {
  createThreadsRefreshHandler,
  POSTONA_AUTOPILOT_THREADS_REFRESH_ENABLED,
} from "./threads_refresh_http.ts";
import {
  createGenerateHandler,
  createMaintenanceHandler,
  createRefreshHandler,
  createSendHandler,
  POSTONA_AUTOPILOT_GENERATION_JOB_ENABLED,
  POSTONA_AUTOPILOT_MAINTENANCE_ENABLED,
  POSTONA_AUTOPILOT_X_SEND_ENABLED, POSTONA_AUTOPILOT_THREADS_SEND_ENABLED, POSTONA_AUTOPILOT_X_REFRESH_ENABLED,
  WORKER_SECRET_HEADER,
  WORKER_SECRET_NAME,
} from "./worker_http.ts";

const names = { ...AUTOPILOT_RUNTIME_ENV, ...AUTOPILOT_GENERATE_ENV };
const secret = "synthetic-worker-secret-long-enough";
const key = "synthetic-provider-key-only-000000";
const database = (lane: string) =>
  `postgresql://synthetic:synthetic@db-${lane}.example.invalid/db`;
const model = listModelSpecs().find((entry) => entry.provider === "openai")!;
const feature = {
  enabled: true,
  revision: "synthetic-test",
  provider: "openai",
  model: model.id,
  reasoningEffort: model.reasoningEfforts[0],
  maxOutputTokens: 1000,
  timeoutMs: 1000,
  maxAttempts: 2,
  maxCostUsdPerOperation: 1,
  maxInputBytes: 8000,
  entitlements: ["postona:x_autopost"],
};

const enabled = true;
const both = { x: true, threads: true };
const disabled = false;

function request(given = secret, method = "POST") {
  return new Request("https://fixture.invalid", {
    method,
    headers: { [WORKER_SECRET_HEADER]: given },
  });
}

async function refused(response: Response, status = 503) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { processed: 0, errors: 1 });
}

type Options = NonNullable<
  Parameters<typeof createAutopilotGenerateRuntime>[1]
>;
function fixture(options: Options = {}, queueInstalled = true) {
  const values: Record<string, string | undefined> = {
    [WORKER_SECRET_NAME]: secret,
    [names.daily]: database("daily"),
    [names.send]: database("send"),
    [names.xRefresh]: database("refresh"),
    [names.threadsRefresh]: database("threads-refresh"),
    [names.feature]: JSON.stringify(feature),
    [names.openai]: key,
    X_CLIENT_ID: "synthetic-client",
    X_CLIENT_SECRET: "synthetic-client-secret",
  };
  const reads: string[] = [];
  const constructed: string[] = [];
  const connected: string[] = [];
  const queries: { url: string; sql: string }[] = [];
  const generators: (AutopilotGeneratorOptions | undefined)[] = [];
  const requests: { input: string; init?: RequestInit }[] = [];
  const env = {
    get(name: string) {
      reads.push(name);
      return values[name];
    },
  };
  const fakes: Options = {
    connectFactory({ databaseUrl }): PgConnect {
      constructed.push(databaseUrl);
      return async () => {
        connected.push(databaseUrl);
        return {
          client: {
            queryArray({ text }) {
              queries.push({ url: databaseUrl, sql: text });
              let rows: unknown[][] = [];
              if (text.includes("generation_ledger_recover_v2")) {
                rows = [[JSON.stringify({ code: "ok", released: 0, unknown: 0 })]];
              } else if (text.includes("generation_claim_v2")) {
                rows = [[JSON.stringify({ code: "ok", claims: [] })]];
              } else if (
                text.includes("generation_sweep_v2") ||
                text.includes("unconfirmed_purge_v2")
              ) rows = [["0"]];
              else if (text.includes("postona_ai.sweep_v2")) {
                rows = [[JSON.stringify({ code: "ok", processed: 0 })]];
              } else if (text.includes("due_provider_runs_v2")) {
                if (!queueInstalled) throw new Error("missing candidate routine");
                rows = [["[]"]];
              }
              else if (text.includes("x_refresh_sweep_v2")) rows = [[0]];
              else if (text.includes("threads_refresh_sweep_v2")) {
                rows = [["0"]];
              } else if (text.includes("threads_refresh_candidates_v2")) {
                rows = [["[]"]];
              }
              return Promise.resolve({ rows });
            },
          },
          release: () => Promise.resolve(),
        };
      };
    },
    generatorFactory(config) {
      generators.push(config);
      return createAutopilotGenerator(config);
    },
    fetch(input, init) {
      requests.push({ input: String(input), init });
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    },
    ...options,
  };
  const parts = {
    ...createAutopilotRuntimeParts(env, fakes),
    generate: createAutopilotGenerateRuntime(env, fakes),
  };
  return {
    values,
    reads,
    constructed,
    connected,
    queries,
    generators,
    requests,
    parts,
    handlers: [
      createGenerateHandler(env, parts.generate, enabled),
      createSendHandler(env, parts.send, both),
      createRefreshHandler(env, parts.xRefresh, enabled),
      createMaintenanceHandler(env, parts.maintenance, true),
      createThreadsRefreshHandler(env, parts.threadsRefresh, true),
    ],
    env,
  };
}

Deno.test("assembly and all five shipped static gates read no runtime settings", async () => {
  const f = fixture();
  assert.deepEqual(f.reads, []);
  assert.deepEqual(f.constructed, []);
  assert.equal(POSTONA_AUTOPILOT_GENERATION_JOB_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_X_SEND_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_THREADS_SEND_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_X_REFRESH_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_MAINTENANCE_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_GENERATION_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_THREADS_REFRESH_ENABLED, false);
  for (
    const handler of [
      createGenerateHandler(f.env, f.parts.generate),
      createSendHandler(f.env, f.parts.send),
      createRefreshHandler(f.env, f.parts.xRefresh),
      createMaintenanceHandler(f.env, f.parts.maintenance),
      createThreadsRefreshHandler(f.env, f.parts.threadsRefresh),
      createSendHandler(f.env, f.parts.send, { x: false, threads: false }),
    ]
  ) {
    await refused(await handler(request()));
  }
  assert.deepEqual(f.reads, []);
  assert.deepEqual(f.constructed, []);
  assert.deepEqual(f.requests, []);
});

Deno.test("production generator gate still off cannot claim even with the worker test gate on", async () => {
  const f = fixture();
  const generate = createAutopilotGenerateRuntime(f.env, {
    connectFactory: () => {
      throw new Error("unexpected connector");
    },
    get fetch(): typeof fetch {
      throw new Error("unexpected transport");
    },
  });
  await refused(
    await createGenerateHandler(f.env, generate, enabled)(request()),
  );
  assert.deepEqual(f.reads, [WORKER_SECRET_NAME]);
  assert.deepEqual(f.connected, []);
});

Deno.test("all five actual handlers reject method and auth before any runtime config", async () => {
  const f = fixture();
  for (const handler of f.handlers) {
    await refused(await handler(request(secret, "GET")), 405);
    await refused(await handler(request("wrong")), 401);
    await refused(await handler(request("")), 401);
  }
  assert.deepEqual(f.reads, Array(10).fill(WORKER_SECRET_NAME));
  assert.deepEqual(f.constructed, []);
  assert.deepEqual(f.connected, []);
  assert.deepEqual(f.generators, []);
});

Deno.test("closed send and refresh gates refuse before configuration", async () => {
  const f = fixture();
  const parts = createAutopilotRuntimeParts(f.env, {
    get fetch(): typeof fetch {
      throw new Error("unexpected transport acquisition");
    },
    connectFactory: () => {
      throw new Error("unexpected connector");
    },
  });
  for (
    const handler of [
      createSendHandler(f.env, parts.send, { x: false, threads: false }),
      createRefreshHandler(f.env, parts.xRefresh, false),
    ]
  ) await refused(await handler(request()));
  assert.deepEqual(f.reads, []);
  assert.deepEqual(f.constructed, []);
  assert.deepEqual(f.connected, []);
});

const required = [
  [names.daily, names.feature, names.openai],
  [names.send],
  [names.xRefresh, "X_CLIENT_ID", "X_CLIENT_SECRET"],
  [names.daily, names.send],
  [names.threadsRefresh],
];
for (let lane = 0; lane < required.length; lane++) {
  for (const name of required[lane]) {
    Deno.test(`lane ${lane}: missing required setting ${name} refuses before any DB or transport`, async () => {
      const f = fixture();
      f.values[name] = undefined;
      await refused(await f.handlers[lane](request()));
      assert.deepEqual(f.constructed, []);
      assert.deepEqual(f.connected, []);
      assert.deepEqual(f.generators, []);
      assert.deepEqual(f.requests, []);
    });
  }
}

Deno.test("all runtime settings absent: every entrance refuses with fixed response", async () => {
  const f = fixture();
  for (const name of Object.keys(f.values)) {
    if (name !== WORKER_SECRET_NAME) f.values[name] = undefined;
  }
  for (const handler of f.handlers) await refused(await handler(request()));
  assert.deepEqual(f.constructed, []);
  assert.deepEqual(f.connected, []);
  assert.deepEqual(f.requests, []);
});

Deno.test("malformed DSNs fail before even the injected factory", async () => {
  for (
    const raw of [
      "https://secret.example.invalid/db",
      "postgresql://user:pass@/db",
      "postgresql://user@host/db",
      "postgresql://user:pass@host/",
      "postgresql://user:pass@host/db?sslmode=disable",
      "postgresql://user:%XX@host/db",
      "postgresql://user:pass@host/db\n",
      "postgresql://user:pass@host:0/db",
    ]
  ) {
    const f = fixture();
    f.values[names.daily] =
      f.values[names.send] =
      f.values[names.xRefresh] =
      f.values[names.threadsRefresh] =
        raw;
    for (const handler of f.handlers) await refused(await handler(request()));
    assert.deepEqual(f.constructed, []);
    assert.deepEqual(f.connected, []);
    assert.deepEqual(f.requests, []);
  }
});

Deno.test("feature shape, model, policy and key failures refuse generation before DB", async () => {
  for (
    const raw of [
      "{",
      "null",
      "[]",
      JSON.stringify({ ...feature, unexpected: true }),
      JSON.stringify({ ...feature, enabled: false }),
      JSON.stringify({ ...feature, provider: "anthropic" }),
      JSON.stringify({ ...feature, model: "unknown" }),
      JSON.stringify({ ...feature, timeoutMs: 0 }),
      JSON.stringify({ ...feature, maxCostUsdPerOperation: 0 }),
      JSON.stringify({ ...feature, entitlements: [] }),
      JSON.stringify({ ...feature, reasoningEffort: "invalid" }),
    ]
  ) {
    const f = fixture();
    f.values[names.feature] = raw;
    await refused(await f.handlers[0](request()));
    assert.deepEqual(f.constructed, []);
    assert.deepEqual(f.connected, []);
    assert.deepEqual(f.generators, []);
  }
  for (const raw of [" ", "abc", "synthetic-key with space-00000000"]) {
    const f = fixture();
    f.values[names.openai] = raw;
    await refused(await f.handlers[0](request()));
    assert.deepEqual(f.constructed, []);
  }
});

Deno.test("handler rejects both old counterexample and just below real cost bound before connection, claim or egress", async () => {
  for (const cost of [0.060677, 0.065079]) {
    const f = fixture();
    f.values[names.feature] = JSON.stringify({
      ...feature,
      maxCostUsdPerOperation: cost,
    });
    await refused(await f.handlers[0](request()));
    assert.deepEqual(f.constructed, []);
    assert.deepEqual(f.connected, []);
    assert.deepEqual(f.queries, []);
    assert.deepEqual(f.generators, []);
    assert.deepEqual(f.requests, []);
  }
});

Deno.test("handler accepts just above actual generation cost boundary", async () => {
  const f = fixture();
  f.values[names.feature] = JSON.stringify({
    ...feature,
    maxCostUsdPerOperation: 0.065081,
  });
  const response = await f.handlers[0](request());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { processed: 0, errors: 0 });
  assert.ok(f.queries.some(({ sql }) => sql.includes("generation_claim_v2")));
  assert.equal(f.generators.length, 2);
  assert.deepEqual(f.requests, []);
});

Deno.test("malformed default OAuth pair and unknown named clients fail closed", async () => {
  const f = fixture();
  f.values.X_CLIENT_SECRET = "invalid secret";
  await refused(await f.handlers[2](request()));
  assert.deepEqual(f.constructed, []);
  f.values.X_CLIENT_SECRET = "synthetic-secret";
  const deps = f.parts.xRefresh.real!();
  assert.equal(deps.resolveClient("unknown"), null);
  f.values.X_OAUTH_CLIENT_OTHER_ID = "synthetic-other";
  f.values.X_OAUTH_CLIENT_OTHER_SECRET = "synthetic-other-secret";
  assert.deepEqual(deps.resolveClient("other"), {
    clientId: "synthetic-other",
    clientSecret: "synthetic-other-secret",
  });
  assert.deepEqual(f.connected, []);
});

Deno.test("authenticated generation, send, X refresh, Threads refresh and maintenance use only their assigned login", async () => {
  const f = fixture();
  for (const handler of f.handlers) {
    const response = await handler(request());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { processed: 0, errors: 0 });
  }
  assert.equal(f.generators.length, 2); // worker_http reads the getter twice
  assert.equal(typeof f.generators[1]?.context.read, "function");
  assert.equal(typeof f.generators[1]?.budgetForClaim, "function");
  assert.equal(f.generators[1]?.readEnv(names.openai), key);
  assert.equal(f.generators[1]?.readEnv(names.send), undefined);
  assert.deepEqual(
    f.queries.filter(({ sql }) => sql.includes("generation_ledger_recover_v2")).map(({ url }) => url),
    [database("daily")],
  );
  for (const { url, sql } of f.queries) {
    if (/generation_|daily_runner/u.test(sql)) {
      assert.equal(url, database("daily"));
    }
    if (
      /due_provider_runs_v2|unconfirmed_purge_v2|postona_ai\.sweep_v2|postona_resv_worker/u
        .test(sql)
    ) assert.equal(url, database("send"));
    if (/x_refresh_|postona_x_refresh/u.test(sql)) {
      assert.equal(url, database("refresh"));
    }
    if (/threads_refresh_/u.test(sql)) {
      assert.equal(url, database("threads-refresh"));
    }
  }
  assert.deepEqual(
    new Set(f.connected),
    new Set([
      database("daily"),
      database("send"),
      database("refresh"),
      database("threads-refresh"),
    ]),
  );
  assert.deepEqual(f.requests, []);
  assert.equal(
    f.reads.filter((name) => name === names.threadsRefresh).length,
    1,
  );
});

Deno.test("SQL 25 absence stops provider selection without a legacy lookup", async () => {
  const f = fixture({}, false);
  f.parts.send.realTransport!(both);
  const db = f.parts.send.db();
  await assert.rejects(() => db.due(50, ["threads"]), /AUTOPILOT_DB_OUTCOME_UNKNOWN/u);
  assert.equal(f.queries.filter(q => q.sql.includes("due_provider_runs_v2")).length, 1);
  assert.ok(f.queries.every(q => !/due_runs_v2|start_v2|credential_for_ai_start/u.test(q.sql)));
  assert.deepEqual(f.requests, []);
});

Deno.test("daily and worker dependency objects cannot borrow the other role", async () => {
  const f = fixture();
  assert.ok(f.parts.generate.generator);
  const daily = f.parts.generate.db();
  await assert.rejects(() => daily.due(1, ["x"]), /AUTOPILOT_DB_UNAVAILABLE/u);
  f.parts.send.realTransport!(both);
  const worker = f.parts.send.db();
  await assert.rejects(() => worker.claim(1), /AUTOPILOT_DB_UNAVAILABLE/u);
  assert.deepEqual(f.connected, []);
  assert.deepEqual(f.requests, []);
});

Deno.test("simultaneous warm requests and configuration rotation cannot reuse previous login", async () => {
  const f = fixture();
  const first = await Promise.all([
    f.handlers[0](request()),
    f.handlers[1](request()),
  ]);
  for (const response of first) assert.equal(response.status, 200);
  f.connected.length = 0;
  f.values[names.daily] = database("daily-next");
  f.values[names.send] = database("send-next");
  const second = await Promise.all([
    f.handlers[1](request()),
    f.handlers[0](request()),
  ]);
  for (const response of second) assert.equal(response.status, 200);
  assert.deepEqual(
    new Set(f.connected),
    new Set([database("daily-next"), database("send-next")]),
  );
  f.values[names.daily] = undefined;
  await refused(await f.handlers[0](request()));
  assert.ok(!f.connected.includes(database("daily")));
});

Deno.test("transport permits only official HTTPS origins and forces redirect error", async () => {
  const f = fixture();
  const send = f.parts.send.realTransport!(both);
  const refresh = f.parts.xRefresh.real!().fetchImpl;
  for (
    const url of [
      "https://api.x.com/2/tweets",
      "https://graph.threads.net/v1.0/123/threads",
    ]
  ) {
    const response = await send(url, { redirect: "follow" });
    assert.deepEqual(await response.json(), { ok: true });
  }
  assert.ok(f.requests.every((r) => r.init?.redirect === "error"));
  assert.equal((await refresh("https://api.x.com/2/oauth2/token")).status, 200);
  const before = f.requests.length;
  for (
    const url of [
      "https://api.x.com.evil.invalid/2/tweets",
      "http://api.x.com/2/tweets",
      "https://api.x.com:444/2/tweets",
      "https://api.x.com@evil.invalid/2/tweets",
      "https://secret@api.x.com/2/tweets",
      "https://api.x.com./2/tweets",
      "https://api.openai.com/v1/responses",
      "file:///tmp/no",
    ]
  ) {
    await assert.rejects(
      () => send(url),
      /^Error: AUTOPILOT_RUNTIME_UNAVAILABLE$/u,
    );
  }
  await assert.rejects(
    () => refresh("https://graph.threads.net/v1.0/token"),
    /AUTOPILOT_RUNTIME_UNAVAILABLE/u,
  );
  assert.equal(f.requests.length, before);
});

Deno.test("redirect and already redirected responses are refused without exposing headers or body", async () => {
  let attempts = 0;
  const f = fixture({
    fetch: () => {
      attempts++;
      if (attempts === 1) {
        return Promise.resolve(
          new Response("private marker", {
            status: 302,
            headers: { location: "https://evil.invalid/private" },
          }),
        );
      }
      const response = new Response("private marker");
      Object.defineProperty(response, "redirected", { value: true });
      return Promise.resolve(response);
    },
  });
  const send = f.parts.send.realTransport!(both);
  for (let i = 0; i < 2; i++) {
    await assert.rejects(
      () => send("https://api.x.com/2/tweets"),
      /^Error: AUTOPILOT_RUNTIME_UNAVAILABLE$/u,
    );
  }
  assert.equal(attempts, 2);
});

Deno.test("timeouts bound stuck headers and body even when fake transport ignores abort", async () => {
  let attempts = 0;
  let signal: AbortSignal | undefined;
  const f = fixture({
    timeoutMs: 20,
    fetch(_input, init) {
      signal = init?.signal ?? undefined;
      attempts++;
      if (attempts === 1) return new Promise(() => {});
      return Promise.resolve(new Response(new ReadableStream({ start() {} })));
    },
  });
  const send = f.parts.send.realTransport!(both);
  for (let i = 0; i < 2; i++) {
    const start = performance.now();
    await assert.rejects(
      () => send("https://api.x.com/2/tweets"),
      /AUTOPILOT_RUNTIME_UNAVAILABLE/u,
    );
    assert.ok(performance.now() - start < 1000);
    assert.equal(signal?.aborted, true);
  }
});

Deno.test("aborted caller and thrown transport secrets are redacted", async () => {
  let attempts = 0;
  const f = fixture({
    fetch() {
      attempts++;
      throw new Error("synthetic-secret-in-provider-error");
    },
  });
  const send = f.parts.send.realTransport!(both);
  const controller = new AbortController();
  controller.abort("synthetic-secret-in-abort");
  await assert.rejects(
    () => send("https://api.x.com/2/tweets", { signal: controller.signal }),
    /^Error: AUTOPILOT_RUNTIME_UNAVAILABLE$/u,
  );
  assert.equal(attempts, 0);
  await assert.rejects(
    () => send("https://api.x.com/2/tweets"),
    /^Error: AUTOPILOT_RUNTIME_UNAVAILABLE$/u,
  );
  assert.equal(attempts, 1);
});

Deno.test("configuration access or connector throwing secrets gives only the fixed HTTP refusal", async () => {
  const f = fixture({
    connectFactory: () => {
      throw new Error("sensitive fixture DSN");
    },
  });
  for (const handler of f.handlers) await refused(await handler(request()));
  assert.deepEqual(f.connected, []);
  const env = {
    get(name: string) {
      if (name === WORKER_SECRET_NAME) return secret;
      throw new Error("sensitive fixture setting");
    },
  };
  const generate = createAutopilotGenerateRuntime(env, {
    generatorFactory: createAutopilotGenerator,
  });
  await refused(
    await createGenerateHandler(env, generate, enabled)(request()),
  );
});

Deno.test("Threads refresh permits only its official origin, and forces redirect error", async () => {
  const f = fixture();
  const transport = f.parts.threadsRefresh.transport();
  const url =
    "https://graph.threads.net/refresh_access_token?access_token=synthetic-fixture";
  const response = await transport(url, { redirect: "follow" });
  assert.equal(response.status, 200);
  assert.equal(f.requests[0].init?.redirect, "error");
  for (
    const untrusted of [
      "https://graph.threads.net.evil.invalid",
      "http://graph.threads.net",
      "https://api.x.com",
      "https://graph.threads.net:444",
    ]
  ) {
    await assert.rejects(
      () =>
        transport(
          untrusted + "/refresh_access_token?access_token=synthetic-fixture",
          {},
        ),
      /^Error: AUTOPILOT_RUNTIME_UNAVAILABLE$/u,
    );
  }
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.connected, []);
});

Deno.test("Threads refresh rejects redirects and redacts the URL query in errors", async () => {
  let calls = 0;
  const f = fixture({
    fetch(input) {
      if (++calls === 1) {
        return Promise.resolve(
          new Response(null, {
            status: 302,
            headers: {
              location:
                "https://untrusted.invalid/?access_token=synthetic-fixture",
            },
          }),
        );
      }
      throw new Error(String(input));
    },
  });
  const transport = f.parts.threadsRefresh.transport();
  const url =
    "https://graph.threads.net/refresh_access_token?access_token=synthetic-fixture";
  for (let i = 0; i < 2; i++) {
    await assert.rejects(
      () => transport(url, {}),
      /^Error: AUTOPILOT_RUNTIME_UNAVAILABLE$/u,
    );
  }
  assert.equal(calls, 2);
});

Deno.test("Threads refresh timeout stops waiting even when native fetch ignores abort", async () => {
  let signal: AbortSignal | null | undefined;
  const f = fixture({
    timeoutMs: 15,
    fetch(_input, init) {
      signal = init?.signal;
      return new Promise(() => {});
    },
  });
  const transport = f.parts.threadsRefresh.transport();
  await assert.rejects(
    () =>
      transport(
        "https://graph.threads.net/refresh_access_token?access_token=synthetic-fixture",
        {},
      ),
    /^Error: AUTOPILOT_RUNTIME_UNAVAILABLE$/u,
  );
  assert.equal(signal?.aborted, true);
});
