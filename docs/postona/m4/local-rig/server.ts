// H1-only local rig. No real identity, remote provider, or production routing.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type { PgConnect } from "../../../../supabase/functions/_shared/postona_reservations/postgres_db.ts";
import { createAutopilotApi } from "../../../../supabase/functions/_shared/postona_autopilot_api/api.ts";
import { createAutopilotDb } from "../../../../supabase/functions/_shared/postona_autopilot_api/db.ts";
import { createThreadsRefreshDb } from "../../../../supabase/functions/_shared/postona_autopilot/threads_refresh_db.ts";
import { createThreadsRefreshHandler } from "../../../../supabase/functions/_shared/postona_autopilot/threads_refresh_http.ts";
import { createDbSession } from "../../../../supabase/functions/_shared/postona_autopilot/db.ts";
import { createGenerateHandler, createSendHandler, WORKER_SECRET_HEADER } from "../../../../supabase/functions/_shared/postona_autopilot/worker_http.ts";
import { createGenerationContextReader } from "../../../../supabase/functions/_shared/postona_autopilot/generation_context_db.ts";
import { createGenerationLedgerBudget } from "../../../../supabase/functions/_shared/postona_autopilot/generation_ledger_db.ts";
import { createSyntheticAutopilotGenerator } from "../../../../supabase/functions/_shared/postona_autopilot/generator.ts";
import { listModelSpecs } from "../../../../supabase/functions/_shared/ai_provider/model_catalog.ts";
import { fakeEnv, jsonResponse, openAiBody, recordingFetch } from "../../../../supabase/functions/_shared/ai_provider/test_support.ts";

const [socketDir, raw] = Deno.args;
assert(/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/u.test(socketDir));
const fixture = JSON.parse(raw) as { user: string; session: string; brand: string; threads: string };
assert.equal(fixture.threads, "th_" + fixture.user.replaceAll("-", ""));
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
let refreshCalls = 0;
let refreshMode: "success" | "invalid" = "success";

await query(`INSERT INTO ai_ledger.budget_policies (
  policy_key, scope_provider, scope_application, scope_feature, scope_logical_role,
  scope_subject_kind, per_user, period, max_estimated_usd, max_usd_per_call, max_calls
) VALUES
  ('postona.autopilot.all.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',false,'day',5,1,50),
  ('postona.autopilot.user.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',true,'day',5,1,50)`);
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
const refresh = createThreadsRefreshHandler(workerEnv, {
  db: () => createThreadsRefreshDb(connect("h1_m6_refresh")),
  transport: () => async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin + url.pathname, "https://graph.threads.net/refresh_access_token");
    assert.equal(url.searchParams.get("grant_type"), "th_refresh_token");
    assert.equal(init.method, "GET");
    refreshCalls++;
    return refreshMode === "success"
      ? jsonResponse(200, { access_token: "h1-synthetic-threads-renewed-00000001", token_type: "bearer", expires_in: 59 * 86400 })
      : jsonResponse(400, { error: { code: 190 } });
  },
}, true);

async function ownerTransaction(steps: { text: string; args?: unknown[] }[]) {
  const session = await connect("kb_postona_rb41_owner")();
  try {
    await session.client.queryArray({ text: "BEGIN" });
    for (const step of steps) await session.client.queryArray(step);
    await session.client.queryArray({ text: "COMMIT" });
  } catch (error) {
    await session.client.queryArray({ text: "ROLLBACK" }).catch(() => undefined);
    throw error;
  } finally { await session.release(); }
}

// Represent two elapsed days on the exact synthetic account after the successful refresh.
// The old attempt is retained, with its 60-second lease and completion chronology intact.
async function advanceFixtureToTenDays() {
  await ownerTransaction([
    { text: "UPDATE public.social_accounts SET verified_at=clock_timestamp()-interval '3 days' WHERE id=$1", args: [fixture.threads] },
    { text: "UPDATE public.threads_account_credential_custody SET recorded_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()+interval '10 days' WHERE social_account_id=$1", args: [fixture.threads] },
    { text: "UPDATE postona_ai.threads_refresh_ops_v2 SET started_at=started_at-interval '2 days',lease_expires_at=lease_expires_at-interval '2 days',finished_at=finished_at-interval '2 days' WHERE user_id=$1 AND social_account_id=$2 AND outcome='refreshed'", args: [fixture.user, fixture.threads] },
  ]);
}

// Model the same-account G4 reconnect with coherent, new, synthetic OAuth lineage.
// No live OAuth is performed; no consent row is touched by this fixture writer.
async function reconnectFixture() {
  const epoch = crypto.randomUUID();
  await ownerTransaction([
    { text: "SELECT id FROM public.social_accounts WHERE id=$1 FOR UPDATE", args: [fixture.threads] },
    { text: `INSERT INTO public.social_account_oauth_states(id,social_account_id,brand_id,state_hash,initiated_by_user_id,consumed_at)
       VALUES($1::uuid,$2,$3,encode(sha256(convert_to($1::text,'UTF8')),'hex'),$4::uuid,now())`, args: [epoch,fixture.threads,fixture.brand,fixture.user] },
    { text: `INSERT INTO postona_threads_binding.state_generations(oauth_state_id,initiated_by,brand_id,social_account_id,lifecycle_version,attested_at)
       SELECT $1::uuid,bound_by,brand_id,social_account_id,lifecycle_version,now() FROM postona_threads_binding.bindings WHERE social_account_id=$2`, args: [epoch,fixture.threads] },
    { text: "UPDATE vault.secrets SET secret='h1-synthetic-threads-reconnected-000001' WHERE id=(SELECT vault_secret_id FROM public.threads_account_credential_custody WHERE social_account_id=$1)", args: [fixture.threads] },
    { text: "UPDATE public.social_accounts SET verified_at=now(),updated_at=now() WHERE id=$1", args: [fixture.threads] },
    { text: "UPDATE postona_threads_binding.bindings SET oauth_state_id=$1::uuid,connect_proof=gen_random_uuid(),bound_at=now() WHERE social_account_id=$2", args: [epoch,fixture.threads] },
    { text: "UPDATE public.threads_account_credential_custody SET recorded_at=now(),expires_at=now()+interval '59 days' WHERE social_account_id=$1", args: [fixture.threads] },
  ]);
}
async function invoke(handler: (request: Request) => Promise<Response>) {
  const answer = await handler(workerRequest());
  assert.equal(answer.status, 200);
  return await answer.json();
}
async function snapshot(label: string, detail: unknown = null) {
  const state = (await query(
    `SELECT jsonb_build_object(
      'settings',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',provider,'enabled',enabled,'version',settings_version,'theme',theme,'tone',tone,'frequency',frequency,'window',posting_window) ORDER BY provider) FROM postona_ai.settings_v2 WHERE user_id=$1),'[]'),
      'consent',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',provider,'revoked',revoked_at IS NOT NULL,'version',settings_version,'consentGeneration',consent_generation,'credentialHash',md5(credential_generation)) ORDER BY provider,granted_at) FROM postona_ai.consents_v2 WHERE user_id=$1),'[]'),
      'threadsConnection',(SELECT jsonb_build_object('epochHash',md5(b.oauth_state_id::text),'generationHash',md5(postona_threads_resv.threads_credential_generation(b.social_account_id)),
        'expiresAt',c.expires_at,'withinSevenDays',c.expires_at<=clock_timestamp()+interval '7 days',
        'reconnectSoon',v.reconnect_soon,'connected',v.connected)
        FROM postona_threads_binding.bindings b JOIN public.threads_account_credential_custody c USING(social_account_id)
        CROSS JOIN LATERAL postona_ai.m4b_connection_v2($1::uuid,$3::text,'threads') v WHERE b.social_account_id=$2),
      'refreshOps',coalesce((SELECT jsonb_agg(jsonb_build_object('outcome',outcome,'code',outcome_code,'epochHash',md5(oauth_state_id::text)) ORDER BY started_at) FROM postona_ai.threads_refresh_ops_v2 WHERE user_id=$1),'[]'),
      'controls',coalesce((SELECT jsonb_agg(to_jsonb(c)-'user_id'-'brand_id') FROM postona_ai.controls_v2 c WHERE user_id=$1),'[]'),
       'ledger',coalesce((SELECT jsonb_agg(jsonb_build_object('status',r.status,'outcome',e.outcome,'http_status',e.http_status,'cost',e.estimated_cost_usd::text) ORDER BY r.attempt) FROM ai_ledger.reservations r LEFT JOIN ai_ledger.usage_events e ON e.reservation_id=r.id WHERE r.user_id=$1),'[]'),
      'delivery',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',r.provider,'outcome',s.outcome,'post_id',s.provider_post_id) ORDER BY r.provider) FROM postona_ai.daily_starts_v2 s JOIN postona_ai.runs_v2 r ON r.reservation_id=s.reservation_id WHERE r.user_id=$1),'[]'),
      'claims',coalesce((SELECT jsonb_agg(jsonb_build_object('state',state,'slot',slot_at,'reason',reason_code) ORDER BY slot_at) FROM postona_ai.generation_claims_v2 WHERE user_id=$1),'[]'),
      'reservations',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',p,'state',status,'at',scheduled_at,'reason',outcome_code) ORDER BY p,scheduled_at) FROM (
          SELECT 'x' p,status,scheduled_at,outcome_code FROM postona_x_resv.reservations WHERE user_id=$1 AND ai_run_id IS NOT NULL
          UNION ALL SELECT 'threads',status,scheduled_at,outcome_code FROM postona_threads_resv.reservations WHERE user_id=$1 AND ai_run_id IS NOT NULL
      ) r),'[]'))::text`, [fixture.user, fixture.threads, fixture.brand],
  ))[0][0];
  const record = { sequence: ++sequence, label, detail, db: JSON.parse(String(state)), fakeCalls: { generated, xSent, containers, threadsSent, readbacks, refreshCalls } };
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
    return json({ brand: fixture.brand, token, slot, autorun: true });
  }
  if (request.headers.get("authorization") !== "Bearer " + token || request.method !== "POST") return json({ error: "TEST_AUTH_REQUIRED" }, 401);
  if (url.pathname === "/api") {
    const body = await request.text();
    const action = (JSON.parse(body) as { action?: string }).action ?? "unknown";
    const answer = await api({ method: "POST", authorization: request.headers.get("authorization"), body });
    const overview = (answer.body as { overview?: { providers?: {provider: string; state: string; reconnectSoon: boolean; settingsVersion: number}[] } }).overview;
    const providers = overview?.providers?.map(({ provider, state, reconnectSoon, settingsVersion }) => ({ provider, state, reconnectSoon, settingsVersion }));
    await snapshot("api:" + action, { status: answer.status, providers, lostReply: loseSave && action === "save_with_consent" && answer.status === 200 });
    if (loseSave && action === "save_with_consent" && answer.status === 200) {
      loseSave = false;
      // Commit has already completed. An errored HTTP response body simulates
      // a lost reply and exercises the real client's one-read/no-retry path.
      return new Response(new ReadableStream({ start(controller) { controller.error(new Error("SYNTHETIC_LOST_REPLY")); } }), { status: 200 });
    }
    return json(answer.body, answer.status);
  }
  if (url.pathname !== "/qa/control") return json({ error: "NOT_FOUND" }, 404);
  const { action, phase } = await request.json();
  let result: unknown;
  try {
    switch (action) {
      case "generate": result = await invoke(generate); break;
      case "send": result = await invoke(send); break;
      case "refresh-success":
        refreshMode = "success";
        result = await invoke(refresh);
        break;
      case "refresh-invalid":
        await advanceFixtureToTenDays();
        await snapshot("control:before-invalid");
        refreshMode = "invalid";
        result = await invoke(refresh);
        break;
      case "reconnect":
        await reconnectFixture();
        result = { reconnected: true };
        break;
      case "lose-next-save": loseSave = true; result = { armed: true }; break;
      case "checkpoint":
        assert(typeof phase === "string" && /^(?:0[1-9]|10)-[a-z-]+$/u.test(phase));
        result = { phase };
        break;
      case "stop":
        await snapshot("server-stop");
        setTimeout(() => { void server.shutdown(); }, 100);
        return json({ ok: true });
      default: return json({ error: "INVALID_ACTION" }, 422);
    }
    const record = await snapshot("control:" + action, result);
    return json(record);
  } catch {
    console.log("RIG_ACTION_FAILED " + String(action));
    return json({ error: "RIG_ACTION_FAILED" }, 500);
  }
});
await server.finished;
await snapshot("server-stopped");
console.log("RIG_STOPPED");
