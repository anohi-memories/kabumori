// Local-only M4 end-to-end test: actual API/DB/lane contracts, synthetic
// identities and provider adapters, one disposable Unix socket.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import { createAutopilotApi } from "../postona_autopilot_api/api.ts";
import { createAutopilotDb, type AutopilotDb } from "../postona_autopilot_api/db.ts";
import { TEMP_TERMS } from "../postona_autopilot_api/terms.ts";
import { createDbSession } from "./db.ts";
import { generationLane } from "./generation_lane.ts";
import { sendLane } from "./send_lane.ts";
import { mockGenerator, mockThreadsSender, mockXSender } from "./fakes.ts";
import type { DbSession, Provider } from "./contracts.ts";

const [socketDir, portString, raw] = Deno.args;
assert(/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/u.test(socketDir));
const port = Number(portString);
assert.equal(port, 5432);
type Person = { user: string; brand: string; session: string; x: string; threads: string };
type Overview = { stopAll: boolean; providers: { provider: Provider; state: string; settingsVersion: number; stopped: boolean }[] };
type Post = { provider: Provider; state: string; body: string | null; reason: string | null };
const fixture = JSON.parse(raw) as Person & { other: Person };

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
const tokens = new Map([[tokenOf(fixture), fixture.user], [tokenOf(fixture.other), fixture.other.user]]);
const apiFor = (store: AutopilotDb) => createAutopilotApi({
  gates: { viewStop: true, start: true },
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
const ok = (name: string) => console.log("M4_PASS " + name);
assert.deepEqual(await query("SELECT current_setting('listen_addresses')='', inet_server_addr() IS NULL"), [[true, true]]);
assert.ok((await overview()).providers.every(p => p.state === "not_set_up"));
ok("unconfigured_overview");

const slotMs = Number(await scalar("SELECT (extract(epoch FROM date_trunc('minute',clock_timestamp()+interval '20 seconds')+interval '1 minute')*1000)::bigint::text"));
const slot = String(await scalar("SELECT to_char(to_timestamp($1::double precision/1000) AT TIME ZONE 'Asia/Tokyo','HH24:MI')", [slotMs]));
const settings = (theme: string) => ({ theme, tone: "plain", perDay: 1, start: slot, end: slot });
const saveFields = (provider: Provider, theme: string) => ({ provider, settings: settings(theme), expectedSettingsVersion: 0, termsVersion: TEMP_TERMS.version });

// Lost reply after the real API DB commit; read back rather than resend.
let apiSaves = 0;
const lostApiReply: AutopilotDb = { async call(fn, args, subject) {
  const result = await database.call(fn, args, subject);
  if (fn === "save_with_consent") { apiSaves++; throw new Error("SYNTHETIC_LOST_REPLY"); }
  return result;
} };
const uncertain = await api("save_with_consent", saveFields("x", "primary"), fixture, fixture.brand, lostApiReply);
assert.equal(uncertain.status, 503);
assert.equal(apiSaves, 1);
assert.equal((await overview()).providers.find(p => p.provider === "x")!.settingsVersion, 1);
await action("save_with_consent", saveFields("threads", "primary"));
for (const provider of ["x", "threads"]) await action("enable", { provider });
assert.ok((await overview()).providers.every(p => p.state === "running"));
ok("api_save_consent_enable_lost_reply_readback");

const original = await overview();
const otherRead = await api("overview", {}, fixture.other, fixture.brand);
assert.ok(otherRead.status === 403 || otherRead.status === 503);
assert.equal(otherRead.body.overview, undefined);
// Fixed H5 still returns 503 for a SQL NULL. Record that observation without
// treating it as successful owner authorization or overwriting the product.
console.log("M4_OBS cross_owner_read_status=" + otherRead.status);
const otherWrite = await api("pause", { scope: "all" }, fixture.other, fixture.brand);
assert.notEqual(otherWrite.status, 200);
assert.deepEqual({ ...await overview(), checkedAt: null }, { ...original, checkedAt: null });
ok("other_owner_read_write_denied");

for (const provider of ["x", "threads"] as const) {
  await action("save_with_consent", saveFields(provider, "secondary"), fixture.other);
  await action("enable", { provider }, fixture.other);
}
// Both claims are genuinely acquired by generation_claim_v2; no reservation
// or claim row is pre-planted. Stop X for the second user mid-generation.
const generated = new Map<string, number>();
let saveLoss = 0;
const replay: DbSession = { ...db, async save(id, bodies, final) {
  const out = await db.save(id, bodies, final);
  if (out.code === "ok" && saveLoss === 0) { saveLoss++; throw new Error("SYNTHETIC_SAVE_REPLY_LOST"); }
  return out;
} };
const gen = await generationLane(replay, {
  async generate(claim, signal) {
    generated.set(claim.claimId, (generated.get(claim.claimId) ?? 0) + 1);
    if (claim.items.some(i => i.theme === "secondary")) await action("pause", { scope: "x" }, fixture.other);
    return mockGenerator().generate(claim, signal);
  },
});
assert.deepEqual(gen, { processed: 2, errors: 0 });
assert.equal(saveLoss, 1);
assert.equal(generated.size, 2);
assert.ok([...generated.values()].every(v => v === 1));
assert.equal(Number(await scalar("SELECT count(*) FROM postona_ai.generation_claims_v2 WHERE user_id=$1 AND state='saved'", [fixture.user])), 1);
assert.equal(Number(await scalar("SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id=$1", [fixture.user])), 2);
assert.equal(Number(await scalar("SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id=$1", [fixture.other.user])), 1);
assert.ok((await posts(fixture.other)).some(p => p.provider === "x" && p.state === "skipped"));
assert.equal((await posts()).filter(p => p.state === "scheduled").length, 2);
ok("real_claim_generation_save_replay_partial_stop");

// Wait until the slot chosen via the real API is due, independent of
// synthetic credential timestamps.
const wait = Math.max(0, slotMs - Date.now() + 500);
assert.ok(wait <= 125_000);
await new Promise(resolve => setTimeout(resolve, wait));
const xs = mockXSender(), ts = mockThreadsSender();
let xCalls = 0, containers = 0, publications = 0, completeLoss = 0;
const completionReplay: DbSession = { ...db, async complete(id, attempt, result) {
  const out = await db.complete(id, attempt, result);
  if (out.code === "ok" && completeLoss === 0) { completeLoss++; throw new Error("SYNTHETIC_COMPLETE_REPLY_LOST"); }
  return out;
} };
const sent = await sendLane(completionReplay, {
  send(input, signal) { xCalls++; return xs.send(input, signal); },
}, {
  async create(input, signal) {
    containers++;
    if (input.body.includes("secondary")) await action("pause", { scope: "threads" }, fixture.other);
    return ts.create(input, signal);
  },
  publish(input, signal) { publications++; return ts.publish(input, signal); },
});
assert.deepEqual(sent, { processed: 3, errors: 0 });
assert.deepEqual([xCalls, containers, publications, completeLoss], [1, 2, 1, 1]);
const history = await posts();
assert.equal(history.filter(p => p.state === "posted").length, 2);
assert.ok(history.filter(p => p.state === "posted").every(p => p.body?.includes("primary")));
const secondary = await posts(fixture.other);
assert.ok(secondary.some(p => p.provider === "threads" && p.state === "failed"));
let unexpectedSends = 0;
await sendLane(db, { send() { unexpectedSends++; throw new Error("unexpected X resend"); } }, {
  create() { unexpectedSends++; throw new Error("unexpected Threads resend"); },
  publish() { unexpectedSends++; throw new Error("unexpected Threads republish"); },
});
assert.equal(unexpectedSends, 0);
assert.equal(Number(await scalar("SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE user_id=$1", [fixture.user])), 2);
ok("due_send_history_publish_fence_lost_completion_no_resend");

// Drive the actual deletion saga using the isolated service actor. Provider
// remote revocation remains synthetic, matching the existing H3 test contract.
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
await endService(fixture);
for (const table of ["generation_claims_v2", "consents_v2", "settings_v2", "runs_v2", "daily_starts_v2"]) {
  assert.equal(Number(await scalar(`SELECT count(*) FROM postona_ai.${table} WHERE user_id=$1`, [fixture.user])), 0, table);
}
const afterDelete = await api("overview");
if (afterDelete.status === 200) {
  assert.ok((afterDelete.body.overview as Overview).providers.every(p => p.state === "unavailable"));
} else {
  assert.ok([403, 503].includes(afterDelete.status));
  assert.equal(afterDelete.body.overview, undefined);
}
assert.notEqual((await api("enable", { provider: "x" })).status, 200);
assert.ok((await overview(fixture.other)).providers.length === 2);
ok("service_deletion_erase_readback_other_untouched");
await endService(fixture.other);
console.log("M4_INTEGRATION_PASS");
