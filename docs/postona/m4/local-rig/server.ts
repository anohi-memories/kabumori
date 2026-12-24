// H1-only local rig. No real identity, remote provider, or production routing.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type { PgConnect } from "../../../../supabase/functions/_shared/postona_reservations/postgres_db.ts";
import { createAutopilotApi } from "../../../../supabase/functions/_shared/postona_autopilot_api/api.ts";
import { createAutopilotDb } from "../../../../supabase/functions/_shared/postona_autopilot_api/db.ts";
import { createDbSession } from "../../../../supabase/functions/_shared/postona_autopilot/db.ts";
import { createGenerateHandler, createSendHandler, WORKER_SECRET_HEADER } from "../../../../supabase/functions/_shared/postona_autopilot/worker_http.ts";
import { createGenerationContextReader } from "../../../../supabase/functions/_shared/postona_autopilot/generation_context_db.ts";
import { createGenerationLedgerBudget } from "../../../../supabase/functions/_shared/postona_autopilot/generation_ledger_db.ts";
import { createSyntheticAutopilotGenerator } from "../../../../supabase/functions/_shared/postona_autopilot/generator.ts";
import { listModelSpecs } from "../../../../supabase/functions/_shared/ai_provider/model_catalog.ts";
import { fakeEnv, jsonResponse, openAiBody, recordingFetch } from "../../../../supabase/functions/_shared/ai_provider/test_support.ts";

const [socketDir, raw] = Deno.args;
assert(/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/u.test(socketDir));
const fixture = JSON.parse(raw) as { user: string; session: string; brand: string };
const PORT = 18781;
function connect(user: string): PgConnect {
  return async () => {
    const client = new Client({ hostname: socketDir, host_type: "socket", port: 5432, database: "postgres", user, connection: { attempts: 1 } });
    await client.connect();
    return { client, release: () => client.end() };
  };
}
async function query(text: string, args: unknown[] = []) {
  const s = await connect("postgres")();
  try { return (await s.client.queryArray({ text, args })).rows; }
  finally { await s.release(); }
}
assert.deepEqual(await query("SELECT current_setting('listen_addresses')='', inet_server_addr() IS NULL"), [[true, true]]);
const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
const token = [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: fixture.user, role: "authenticated", session_id: fixture.session, is_anonymous: false, exp: Math.floor(Date.now() / 1_000) + 3600 }), "c3ludGg"].join(".");
const api = createAutopilotApi({
  enabled: true,
  auth: { verify: (t: string) => Promise.resolve(t === token ? { userId: fixture.user } : null) } as never,
  db: createAutopilotDb(connect("h3_m2_person")),
});
const db = createDbSession({ daily: connect("h3_m2_daily"), worker: connect("h3_m2_worker") });
let loseSave = false;
let generated = 0, xSent = 0, containers = 0, threadsSent = 0;
let readbacks = 0;
let sequence = 0;

await query("INSERT INTO ai_ledger.budget_policies(policy_key,scope_provider,scope_application,scope_feature,scope_subject_kind,per_user,period,max_estimated_usd,max_usd_per_call,max_calls) VALUES('h1.rig','openai','postona','post_generation','user',true,'day',5,1,50)");
const daily = connect("h3_m2_daily");
const model = listModelSpecs().find(s => s.provider === "openai")!;
const feature = { enabled: true, revision: "h1-local-rig", provider: "openai", model: model.id,
  reasoningEffort: model.reasoningEfforts[0], maxOutputTokens: 1000, timeoutMs: 5000,
  maxAttempts: 2, maxCostUsdPerOperation: 1, maxInputBytes: 8000,
  entitlements: ["postona:x_autopost"] } as never;
const ai = recordingFetch(call => {
  assert.equal(call.url, "https://api.openai.com/v1/responses");
  assert.equal(call.method, "POST");
  const body = call.body as { input: string };
  const input = JSON.parse(body.input) as { materials: { provider: "x" | "threads" }[] };
  assert.ok(input.materials.length > 0 && input.materials.length <= 2);
  generated++;
  return jsonResponse(200, openAiBody({ posts: input.materials.map(item => ({
    provider: item.provider, body: item.provider === "x" ? "今日やること\n1.AIを使う\n2.散歩" : "夕方の空がきれいでした。",
  })) }, { model: model.id }));
});
const generator = createSyntheticAutopilotGenerator({
  feature, context: createGenerationContextReader(daily),
  budgetForClaim: createGenerationLedgerBudget(daily),
  fakeReadEnv: fakeEnv().readEnv, fakeFetch: ai.fetch,
});
const workerEnv = { get: () => "synthetic-local-rig-worker".repeat(2) };
const workerRequest = () => new Request("http://local.invalid/", { method: "POST", headers: { [WORKER_SECRET_HEADER]: workerEnv.get() } });
const gate = { enabled: true, realSendEnabled: true };
const generate = createGenerateHandler(workerEnv, { db: () => db, generator }, gate);
const fakeTransport = (async (input: unknown, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  if (url.host === "api.x.com" || url.host === "api.twitter.com") {
    assert.equal(method, "POST"); xSent++;
    return jsonResponse(201, { data: { id: "1900000000000000001", text: "synthetic" } });
  }
  assert.equal(url.host, "graph.threads.net");
  if (url.pathname.endsWith("/threads_publish") && method === "POST") {
    threadsSent++;
    return jsonResponse(200, { id: "17900000000000002" });
  }
  if (url.pathname.endsWith("/threads") && method === "POST") {
    containers++;
    return jsonResponse(200, { id: "17900000000000001" });
  }
  if ((url.searchParams.get("fields") ?? "").includes("status")) {
    return jsonResponse(200, { id: "17900000000000001", status: "FINISHED" });
  }
  readbacks++;
  return jsonResponse(500, { error: { message: "synthetic readback unavailable" } });
}) as never;
const send = createSendHandler(workerEnv, { db: () => db, realTransport: () => fakeTransport }, gate);
async function invoke(handler: (request: Request) => Promise<Response>) {
  const answer = await handler(workerRequest());
  assert.equal(answer.status, 200);
  return await answer.json();
}
async function snapshot(label: string, detail: unknown = null) {
  const state = (await query(
    `SELECT jsonb_build_object(
      'settings',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',provider,'enabled',enabled,'version',settings_version,'theme',theme,'tone',tone,'frequency',frequency,'window',posting_window) ORDER BY provider) FROM postona_ai.settings_v2 WHERE user_id=$1),'[]'),
      'consent',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',provider,'revoked',revoked_at IS NOT NULL,'version',settings_version) ORDER BY provider,granted_at) FROM postona_ai.consents_v2 WHERE user_id=$1),'[]'),
      'controls',coalesce((SELECT jsonb_agg(to_jsonb(c)-'user_id'-'brand_id') FROM postona_ai.controls_v2 c WHERE user_id=$1),'[]'),
       'ledger',coalesce((SELECT jsonb_agg(jsonb_build_object('status',r.status,'outcome',e.outcome,'http_status',e.http_status,'cost',e.estimated_cost_usd::text) ORDER BY r.attempt) FROM ai_ledger.reservations r LEFT JOIN ai_ledger.usage_events e ON e.reservation_id=r.id WHERE r.user_id=$1),'[]'),
      'delivery',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',r.provider,'outcome',s.outcome,'post_id',s.provider_post_id) ORDER BY r.provider) FROM postona_ai.daily_starts_v2 s JOIN postona_ai.runs_v2 r ON r.reservation_id=s.reservation_id WHERE r.user_id=$1),'[]'),
      'claims',coalesce((SELECT jsonb_agg(jsonb_build_object('state',state,'slot',slot_at,'reason',reason_code) ORDER BY slot_at) FROM postona_ai.generation_claims_v2 WHERE user_id=$1),'[]'),
      'reservations',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',p,'state',status,'at',scheduled_at,'reason',outcome_code) ORDER BY p,scheduled_at) FROM (
          SELECT 'x' p,status,scheduled_at,outcome_code FROM postona_x_resv.reservations WHERE user_id=$1 AND ai_run_id IS NOT NULL
          UNION ALL SELECT 'threads',status,scheduled_at,outcome_code FROM postona_threads_resv.reservations WHERE user_id=$1 AND ai_run_id IS NOT NULL
      ) r),'[]'))::text`, [fixture.user],
  ))[0][0];
  const record = { sequence: ++sequence, label, detail, db: JSON.parse(String(state)), fakeCalls: { generated, xSent, containers, threadsSent, readbacks } };
  console.log("RIG_STATE " + JSON.stringify(record));
  return record;
}
function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

const server = Deno.serve({ hostname: "127.0.0.1", port: PORT, onListen({ hostname, port }) {
  console.log(`RIG_READY ${hostname}:${port}`);
} }, async request => {
  const url = new URL(request.url);
  if (url.pathname === "/qa/bootstrap" && request.method === "GET") {
    const slot = String((await query("SELECT to_char((date_trunc('minute',clock_timestamp())+interval '3 minutes') AT TIME ZONE 'Asia/Tokyo','HH24:MI')"))[0][0]);
    await snapshot("bootstrap");
    return json({ brand: fixture.brand, token, slot });
  }
  if (request.headers.get("authorization") !== "Bearer " + token || request.method !== "POST") return json({ error: "TEST_AUTH_REQUIRED" }, 401);
  if (url.pathname === "/api") {
    const body = await request.text();
    const action = (JSON.parse(body) as { action?: string }).action ?? "unknown";
    const answer = await api({ method: "POST", authorization: request.headers.get("authorization"), body });
    await snapshot("api:" + action, { status: answer.status, lostReply: loseSave && action === "save_with_consent" && answer.status === 200 });
    if (loseSave && action === "save_with_consent" && answer.status === 200) {
      loseSave = false;
      // Commit has already completed. An errored HTTP response body simulates
      // a lost reply and exercises the real client's one-read/no-retry path.
      return new Response(new ReadableStream({ start(controller) { controller.error(new Error("SYNTHETIC_LOST_REPLY")); } }), { status: 200 });
    }
    return json(answer.body, answer.status);
  }
  if (url.pathname !== "/qa/control") return json({ error: "NOT_FOUND" }, 404);
  const { action } = await request.json();
  let result: unknown;
  try {
    switch (action) {
      case "generate": result = await invoke(generate); break;
      case "send": result = await invoke(send); break;
      case "lose-next-save": loseSave = true; result = { armed: true }; break;
      case "checkpoint": result = { ok: true }; break;
      case "stop":
        await snapshot("server-stop");
        setTimeout(() => { void server.shutdown(); }, 100);
        return json({ ok: true });
      default: return json({ error: "INVALID_ACTION" }, 422);
    }
    const record = await snapshot("control:" + action, result);
    return json(record);
  } catch {
    return json({ error: "RIG_ACTION_FAILED" }, 500);
  }
});
await server.finished;
await snapshot("server-stopped");
console.log("RIG_STOPPED");
