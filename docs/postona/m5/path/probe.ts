// Local-only M5 end-to-end test: actual API/DB/ledger contracts, synthetic
// identities and provider adapters, one disposable Unix socket.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type { PgConnect } from "../../../../supabase/functions/_shared/postona_reservations/postgres_db.ts";
import { createAutopilotApi } from "../../../../supabase/functions/_shared/postona_autopilot_api/api.ts";
import { createAutopilotDb, type AutopilotDb } from "../../../../supabase/functions/_shared/postona_autopilot_api/db.ts";
import { TEMP_TERMS } from "../../../../supabase/functions/_shared/postona_autopilot_api/terms.ts";
import { createDbSession } from "../../../../supabase/functions/_shared/../../../supabase/functions/_shared/postona_autopilot/db.ts";
import { createGenerateHandler, createSendHandler, createMaintenanceHandler, WORKER_SECRET_HEADER } from "../../../../supabase/functions/_shared/../../../supabase/functions/_shared/postona_autopilot/worker_http.ts";
import { createGenerationContextReader } from "../../../../supabase/functions/_shared/../../../supabase/functions/_shared/postona_autopilot/generation_context_db.ts";
import { createGenerationLedgerBudget } from "../../../../supabase/functions/_shared/../../../supabase/functions/_shared/postona_autopilot/generation_ledger_db.ts";
import { createSyntheticAutopilotGenerator } from "../../../../supabase/functions/_shared/../../../supabase/functions/_shared/postona_autopilot/generator.ts";
import { listModelSpecs } from "../../../../supabase/functions/_shared/ai_provider/model_catalog.ts";
import { fakeEnv, jsonResponse, openAiBody, recordingFetch } from "../../../../supabase/functions/_shared/ai_provider/test_support.ts";
import type { Provider } from "../../../../supabase/functions/_shared/../../../supabase/functions/_shared/postona_autopilot/contracts.ts";

const [socketDir, portString, raw] = Deno.args;
assert(/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/u.test(socketDir));
const port = Number(portString);
assert.equal(port, 5432);
type Person = { user: string; brand: string; session: string; x: string; threads: string };
type Overview = { stopAll: boolean; providers: { provider: Provider; accountHandle: string | null; state: string; settingsVersion: number; stopped: boolean }[] };
type Post = { provider: Provider; state: string; body: string | null; reason: string | null };
const fixture = JSON.parse(raw) as Person & { stop: Person; aiLost: Person; threadsLost: Person };

function connect(user: string): PgConnect {
  return async () => {
    const client = new Client({
      hostname: socketDir, host_type: "socket", port, database: "postgres", user,
      connection: { attempts: 1 },
    });
    await client.connect();
    return { client, release: () => client.end() };
  };
}
async function query(text: string, args: unknown[] = [], role = "postgres"): Promise<unknown[][]> {
  const connection = await connect(role)();
  try { return (await connection.client.queryArray({ text, args })).rows; }
  finally { await connection.release(); }
}
async function scalar(text: string, args: unknown[] = [], role = "postgres"): Promise<unknown> {
  return (await query(text, args, role))[0][0];
}
async function rpc(text: string, args: unknown[], role: string): Promise<Record<string, unknown>> {
  return JSON.parse(String(await scalar(text, args, role)));
}

const database = createAutopilotDb(connect("h3_m2_person"));
const db = createDbSession({ daily: connect("h3_m2_daily"), worker: connect("h3_m2_worker") });
const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
const tokenOf = (p: Person) => [b64({ alg: "HS256", typ: "JWT" }),
  b64({ sub: p.user, role: "authenticated", session_id: p.session, is_anonymous: false, exp: Math.floor(Date.now() / 1_000) + 600 }),
  "c3ludGg"].join(".");
const people = [fixture, fixture.stop, fixture.aiLost, fixture.threadsLost];
const tokens = new Map(people.map(p => [tokenOf(p), p.user]));
const apiFor = (store: AutopilotDb) => createAutopilotApi({
  enabled: true,
  auth: { verify: (token: string) => Promise.resolve(tokens.has(token) ? { userId: tokens.get(token)! } : null) } as never,
  db: store,
});
const api = (action: string, extra: Record<string, unknown> = {}, who: Person = fixture, brand = who.brand, store = database) =>
  apiFor(store)({ method: "POST", authorization: "Bearer " + [...tokens].find(([, id]) => id === who.user)![0], body: JSON.stringify({ action, brand, ...extra }) });
async function overview(who: Person = fixture): Promise<Overview> {
  const answer = await api("overview", {}, who);
  assert.equal(answer.status, 200, "overview status");
  return answer.body.overview as Overview;
}
async function action(name: string, fields: Record<string, unknown>, who: Person = fixture) {
  const answer = await api(name, fields, who);
  assert.equal(answer.status, 200, `${name} status ${String(answer.body.code ?? "")}`);
}
async function posts(who: Person = fixture): Promise<Post[]> {
  const now = Date.now();
  const answer = await api("posts", { from: new Date(now - 86400000).toISOString(), to: new Date(now + 86400000).toISOString() }, who);
  assert.equal(answer.status, 200, "posts status");
  return answer.body.posts as Post[];
}

async function endService(who: Person) {
  const service = "h3_m2_service", owner = "kb_postona_rb41_owner";
  const begun = await rpc("SELECT public.begin_service_deletion($1::uuid,'x_autopost')::text", [who.user], service);
  assert.ok(["started", "in_progress"].includes(String(begun.status)));
  const claimed = await rpc("SELECT public.claim_service_deletion($1::uuid,'x_autopost',$2::uuid)::text", [who.user, begun.operation_id], service);
  const params = [who.user, begun.operation_id, claimed.lease];
  assert.equal((await rpc("SELECT public.cleanup_threads_provider_footprint($1::uuid)::text", [who.user], owner)).outcome, "local_removed_remote_unverified");
  const refs = await scalar("SELECT jsonb_build_array(jsonb_build_object('id',id,'access_sha256',public.social_mobile_account_deletion_fingerprint(vault_access_token_secret_id),'refresh_sha256',public.social_mobile_account_deletion_fingerprint(vault_refresh_token_secret_id)))::text FROM public.social_accounts WHERE id=$1", [who.x]);
  assert.equal((await rpc("SELECT public.acknowledge_owned_remote_unverified($1::uuid,'x_autopost',$2::uuid,$3::uuid,ARRAY['threads'])::text", params, service)).status, "recorded");
  assert.equal((await rpc("SELECT public.record_owned_service_deletion_provider_result($1::uuid,'x_autopost',$2::uuid,$3::uuid,'threads','local_removed_remote_unverified')::text", params, service)).status, "recorded");
  const acquire = await rpc("SELECT public.social_mobile_account_deletion_acquire($1::uuid,'social_only',false)::text", [who.user], service);
  assert.equal(acquire.status, "acquired");
  const xParams = [who.user, acquire.lease];
  assert.equal((await rpc("SELECT public.social_mobile_account_deletion_stop_x($1::uuid,$2::uuid)::text", xParams, service)).status, "stopped");
  assert.equal((await rpc("SELECT public.social_mobile_account_deletion_mark_x_revoked($1::uuid,$2::uuid,$3::jsonb)::text", [...xParams, refs], service)).status, "x_revoked");
  assert.equal((await rpc("SELECT public.social_mobile_account_deletion_stop_x($1::uuid,$2::uuid)::text", xParams, service)).status, "stopped");
  assert.equal((await rpc("SELECT public.social_mobile_account_deletion_purge($1::uuid,$2::uuid)::text", xParams, service)).status, "purged");
  assert.equal((await rpc("SELECT public.social_mobile_account_deletion_finalize($1::uuid,$2::uuid)::text", xParams, service)).status, "completed");
  assert.equal((await rpc("SELECT public.record_owned_service_deletion_provider_result($1::uuid,'x_autopost',$2::uuid,$3::uuid,'x','done')::text", params, service)).status, "recorded");
  assert.equal((await rpc("SELECT public.postona_ai_service_end_erase($1::uuid)::text", [who.user], service)).code, "ok");
  assert.equal((await rpc("SELECT public.finish_owned_service_deletion($1::uuid,'x_autopost',$2::uuid,$3::uuid)::text", params, service)).status, "ended");
}

const pass = (label: string) => console.log("M5_PATH_CASE " + label);
assert.deepEqual(await query("SELECT current_setting('listen_addresses')='', inet_server_addr() IS NULL"), [[true, true]]);
for (const who of people) assert.ok((await overview(who)).providers.every(p => p.state === "not_set_up"));
await query(`INSERT INTO ai_ledger.budget_policies (
  policy_key, scope_provider, scope_application, scope_feature, scope_logical_role,
  scope_subject_kind, per_user, period, max_estimated_usd, max_usd_per_call, max_calls
) VALUES
  ('postona.autopilot.all.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',false,'day',5,1,50),
  ('postona.autopilot.user.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',true,'day',5,1,50)`);

const slot = String(await scalar("SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Tokyo','HH24:MI')"));
async function enable(who: Person, providers: Provider[], theme: string) {
  for (const provider of providers) {
    await action("save_with_consent", { provider, settings: { theme, tone: "plain", perDay: 1, start: slot, end: slot },
      expectedSettingsVersion: 0, termsVersion: TEMP_TERMS.version }, who);
    await action("enable", { provider }, who);
  }
  // Only the synthetic fixture's original consent time is adjusted, to
  // make today's real due slot testable immediately with no mocked clock.
  await query("UPDATE postona_ai.consents_v2 SET granted_at=clock_timestamp()-interval '1 day' WHERE user_id=$1", [who.user]);
}
const model = listModelSpecs().find(s => s.provider === "openai")!;
const feature = { enabled: true, revision: "h1-path", provider: "openai", model: model.id,
  reasoningEffort: model.reasoningEfforts[0], maxOutputTokens: 1000, timeoutMs: 5000,
  maxAttempts: 2, maxCostUsdPerOperation: 1, maxInputBytes: 8000,
  entitlements: ["postona:x_autopost"] } as never;
const env = { get: () => "synthetic".repeat(5) };
const req = () => new Request("http://local.invalid/", { method: "POST", headers: { [WORKER_SECRET_HEADER]: env.get() } });
const gate = { enabled: true, realSendEnabled: true };
let stage: "normal" | "stop" | "aiLost" | "threadsLost" = "normal";
let aiCalls = 0, xCalls = 0, containers = 0, publishes = 0, readbacks = 0;
const ai = recordingFetch(async () => {
  aiCalls++;
  if (stage === "stop") {
    // A successful billable answer arrives after the user has stopped.
    await action("pause", { scope: "all" }, fixture.stop);
  }
  if (stage === "aiLost") throw new TypeError("SYNTHETIC_AI_REPLY_LOST");
  const posts = stage === "normal"
    ? [{ provider: "x", body: "今日やること\n1.AIを使う\n2.散歩" }, { provider: "threads", body: "夕方の空がきれいでした。" }]
    : stage === "threadsLost" ? [{ provider: "threads", body: "新しい一日を記録します。" }]
    : [{ provider: "x", body: "今日は穏やかな一日です。" }];
  return jsonResponse(200, openAiBody({ posts }, { model: model.id }));
});
const daily = connect("h3_m2_daily");
const generator = createSyntheticAutopilotGenerator({
  feature, context: createGenerationContextReader(daily), budgetForClaim: createGenerationLedgerBudget(daily),
  fakeReadEnv: fakeEnv().readEnv, fakeFetch: ai.fetch,
});
const generate = createGenerateHandler(env, { db: () => db, generator }, gate);
// Explicit fake provider transport with real X/Threads production adapters.
const fakeTransport = (async (input: unknown, init?: RequestInit) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  if (url.host === "api.x.com" || url.host === "api.twitter.com") {
    assert.equal(method, "POST"); xCalls++;
    return jsonResponse(201, { data: { id: "1900000000000000001", text: "synthetic" } });
  }
  assert.equal(url.host, "graph.threads.net");
  if (url.pathname.endsWith("/threads_publish")) {
    publishes++;
    if (stage === "threadsLost") throw new TypeError("SYNTHETIC_PUBLISH_REPLY_LOST");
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
const send = createSendHandler(env, { db: () => db, realTransport: () => fakeTransport }, gate);
async function run(handler: (req: Request) => Promise<Response>) {
  const answer = await handler(req());
  assert.equal(answer.status, 200);
  return await answer.json() as { processed: number; errors: number };
}
const ledger = (who: Person) => query("SELECT r.status,e.outcome,e.http_status::int,e.estimated_cost_usd::text FROM ai_ledger.reservations r JOIN ai_ledger.usage_events e ON e.reservation_id=r.id WHERE r.user_id=$1 ORDER BY r.attempt", [who.user]);
const claims = (who: Person) => query("SELECT state,reason_code FROM postona_ai.generation_claims_v2 WHERE user_id=$1", [who.user]);
const outcomes = (who: Person) => query("SELECT r.provider,s.outcome,s.provider_post_id FROM postona_ai.daily_starts_v2 s JOIN postona_ai.runs_v2 r ON r.reservation_id=s.reservation_id WHERE r.user_id=$1 ORDER BY 1", [who.user]);
const runs = async (who: Person) => Number(await scalar("SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id=$1", [who.user]));

// Use the existing provider fixture only: the real write guard must
// remain active. Its default placeholder handle is pending.
const providerHandles = await query("SELECT platform,handle FROM public.social_accounts WHERE id IN ($1,$2) ORDER BY platform", [fixture.x, fixture.threads]);
assert.ok(providerHandles.some(([, handle]) => handle === "pending"));
const display = (await overview()).providers;
for (const [platform, handle] of providerHandles) {
  assert.equal(display.find(p => p.provider === platform)?.accountHandle, handle === "pending" || handle === "" ? null : handle);
}
pass("pending_handle_hidden_by_real_reader");
await enable(fixture, ["x", "threads"], "normal path");
assert.deepEqual(await run(generate), { processed: 1, errors: 0 });
assert.equal(aiCalls, 1);
assert.equal((await claims(fixture))[0][0], "saved");
const charges = await ledger(fixture);
assert.equal(charges.length, 1);
assert.deepEqual(charges[0].slice(0, 3), ["settled", "succeeded", 200]);
assert.ok(Number(charges[0][3]) > 0);
assert.equal(await runs(fixture), 2);
assert.equal((await posts()).filter(p => p.state === "scheduled").length, 2);
assert.deepEqual(await run(send), { processed: 2, errors: 0 });
assert.deepEqual([xCalls, containers, publishes, readbacks], [1, 1, 1, 1]);
assert.deepEqual(await outcomes(fixture), [
  ["threads", "sent_confirmed", "17900000000000002"], ["x", "sent_confirmed", "1900000000000000001"],
]);
assert.equal((await posts()).filter(p => p.state === "posted").length, 2);
const prior = [aiCalls, xCalls, containers, publishes];
await run(generate); await run(send);
assert.deepEqual([aiCalls, xCalls, containers, publishes], prior);
assert.equal((await ledger(fixture)).length, 1);
pass("normal_real_entry_ledger_two_provider_receipts_and_zero_replay");

stage = "stop";
await enable(fixture.stop, ["x"], "stop during AI");
const stopped = await run(generate);
assert.equal(stopped.processed, 0);
assert.equal(aiCalls, 2);
assert.equal(await runs(fixture.stop), 0);
assert.equal((await ledger(fixture.stop)).length, 1);
assert.equal((await overview(fixture.stop)).stopAll, true);
await run(send);
assert.deepEqual([xCalls, publishes], [1, 1]);
pass("stop_during_AI_prevents_reservation_and_SNS");

stage = "aiLost";
await enable(fixture.aiLost, ["x"], "AI response lost");
const lostAi = await run(generate);
assert.equal(lostAi.processed, 0);
assert.equal(lostAi.errors, 1);
assert.equal(aiCalls, 3);
assert.equal((await claims(fixture.aiLost))[0][0], "failed");
assert.equal(await runs(fixture.aiLost), 0);
const unknownCharge = await ledger(fixture.aiLost);
assert.equal(unknownCharge.length, 1);
assert.equal(unknownCharge[0][1], "unknown");
await run(generate); await run(send);
assert.equal(aiCalls, 3);
assert.deepEqual([xCalls, publishes], [1, 1]);
pass("lost_AI_reply_keeps_one_charge_and_no_retry_or_post");

stage = "threadsLost";
await enable(fixture.threadsLost, ["threads"], "publish response lost");
assert.deepEqual(await run(generate), { processed: 1, errors: 0 });
assert.equal(aiCalls, 4);
assert.equal((await ledger(fixture.threadsLost)).length, 1);
assert.deepEqual(await run(send), { processed: 1, errors: 0 });
assert.deepEqual([xCalls, containers, publishes], [1, 2, 2]);
assert.deepEqual(await outcomes(fixture.threadsLost), [["threads", "unknown", null]]);
assert.ok((await posts(fixture.threadsLost)).some(p => p.provider === "threads" && p.state === "checking"));
await run(send);
assert.equal(publishes, 2);
const unknownReservation = await scalar("SELECT reservation_id::text FROM postona_ai.runs_v2 WHERE user_id=$1", [fixture.threadsLost.user]);
pass("Threads_publish_reply_lost_unknown_and_zero_republish");

const noDb = () => { throw new Error("unexpected DB call"); };
assert.equal((await createGenerateHandler(env, { db: noDb }, gate)(req())).status, 503);
for (const realSendEnabled of [true, false]) assert.equal((await createSendHandler(env, { db: noDb }, { ...gate, realSendEnabled })(req())).status, 503);
pass("missing_adapter_rejected_before_database");

for (const who of people) {
  await endService(who);
  for (const table of ["generation_claims_v2", "consents_v2", "settings_v2", "runs_v2", "daily_starts_v2"]) {
    assert.equal(Number(await scalar("SELECT count(*) FROM postona_ai." + table + " WHERE user_id=$1", [who.user])), 0, table);
  }
  assert.notEqual((await api("enable", { provider: "x" }, who)).status, 200);
}
assert.deepEqual(await query("SELECT provider,origin,expires_at-recorded_at=interval '90 days',subject_sha256=public.social_mobile_account_deletion_subject($1::uuid) FROM postona_ai.unconfirmed_posts_v2 WHERE reservation_id=$2::uuid", [fixture.threadsLost.user, unknownReservation]), [["threads", "ai", true, true]]);
assert.equal(Number(await scalar("SELECT count(*) FROM postona_ai.unconfirmed_posts_v2")), 1);
pass("service_end_preserves_minimal_unknown_witness_90_days");
assert.equal((await createMaintenanceHandler(env, { db: () => { throw new Error("DB should stay untouched"); } })(req())).status, 503);
// Only expired, wholly synthetic fixtures. The real unexpired witness
// created by the lost Threads publish must survive actual maintenance.
await query("INSERT INTO postona_ai.unconfirmed_posts_v2(reservation_id,provider,subject_sha256,origin,scheduled_at,outcome_code,recorded_at,expires_at) SELECT gen_random_uuid(),'threads',repeat('b',64),'ai',now(),'SEND_RESULT_UNKNOWN',now()-interval '91 days',now()-interval '1 day' FROM generate_series(1,250)");
const maintenance = createMaintenanceHandler(env, { db: () => db.maintenance }, true);
const cleaned = await run(maintenance);
assert.deepEqual(cleaned, { processed: 250, errors: 0 });
assert.deepEqual(await query("SELECT reservation_id::text FROM postona_ai.unconfirmed_posts_v2"), [[unknownReservation]]);
pass("maintenance_independent_gate_purges_250_preserves_live_witness");
await run(generate); await run(send);
assert.deepEqual([aiCalls, xCalls, containers, publishes], [4, 1, 2, 2]);
pass("real_service_end_erases_product_rows_and_refuses_further_work");
console.log("M5_PATH_PASS");
