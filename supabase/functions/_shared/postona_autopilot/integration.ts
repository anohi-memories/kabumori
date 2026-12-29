// Disposable PG17 integration, invoked with a single Unix socket network permission.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import { createDbSession } from "./db.ts";
import { generationLane } from "./generation_lane.ts";
import { sendLane } from "./send_lane.ts";
import { createThreadsSender } from "./threads_sender.ts";
import { createGenerateHandler, createSendHandler, createMaintenanceHandler, WORKER_SECRET_HEADER } from "./worker_http.ts";
import { refreshLane } from "./refresh_lane.ts";
import { maintenanceLane } from "./maintenance_lane.ts";
import { mockGenerator, mockThreadsSender, mockXSender } from "./fakes.ts";
import type { DbSession, Body, Provider } from "./contracts.ts";

const [socketDir, portString, raw] = Deno.args;
assert(/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/u.test(socketDir), "only a disposable socket");
const port = Number(portString);
type Person = { user: string; brand: string; session: string; x: string; threads: string };
const fixture = JSON.parse(raw) as Person & { other: Person; parallel: Person };
function connect(user: string): PgConnect {
  return async () => {
    const client = new Client({
      hostname: socketDir,
      host_type: "socket",
      port,
      database: "postgres",
      user,
      connection: { attempts: 1 },
    });
    await client.connect();
    return { client, release: () => client.end() };
  };
}
async function query(sql: string, args: unknown[] = [], role = "postgres"): Promise<unknown[][]> {
  const session = await connect(role)();
  try {
    return (await session.client.queryArray({ text: sql, args })).rows;
  } finally {
    await session.release();
  }
}
const daily = connect("h3_m2_daily");
const worker = connect("h3_m2_worker");
const db = createDbSession({ daily, worker });
const cases: string[] = [];
function pass(name: string) { cases.push(name); console.log("PASS " + name); }
async function count(sql: string, args: unknown[] = []): Promise<number> {
  return Number((await query(sql, args))[0][0]);
}

assert.deepEqual(await query("SELECT postona_ai.slot_times_v2('{\"perDay\":3}'::jsonb,'{\"start\":\"09:00\",\"end\":\"21:00\"}'::jsonb)::text"),
  [["{09:00:00,15:00:00,21:00:00}"]]);
assert.equal((await query("SELECT postona_ai.slot_times_v2('{\"perDay\":2}'::jsonb,'{\"start\":\"09:00\",\"end\":\"09:29\"}'::jsonb) IS NULL"))[0][0], true);
pass("slot_times bounds");

for (const role of ["anon", "authenticated", "service_role", "postona_resv_worker", "postona_ai_daily_runner"]) {
  for (const privilege of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
    assert.equal((await query("SELECT has_table_privilege($1,'postona_ai.generation_claims_v2',$2)", [role, privilege]))[0][0], false);
  }
}
pass("claim ACL");

let generations = 0;
let xCount = 0;
let threadContainers = 0;
let threadPublishes = 0;
let loss = true;
const losingSave: DbSession = {
  ...db,
  async save(id, bodies) {
    const answer = await db.save(id, bodies);
    if (loss) { loss = false; throw new Error("synthetic committed save response loss"); }
    return answer;
  },
};
const generator = mockGenerator();
const lanes = await Promise.all([
  generationLane(losingSave, { async generate(c, signal) { generations++; return await generator.generate(c, signal); } }),
  generationLane(losingSave, { async generate(c, signal) { generations++; return await generator.generate(c, signal); } }),
]);
assert.equal(generations, 1);
assert.equal(lanes.reduce((sum, l) => sum + l.processed, 0), 1);
assert.equal(await count("SELECT count(*) FROM postona_ai.generation_claims_v2 WHERE state='saved'"), 1);
assert.equal(await count("SELECT count(*) FROM postona_ai.runs_v2"), 2);
pass("concurrent generation / committed save response loss, one AI and two provider reservations");

const claimId = String((await query("SELECT id FROM postona_ai.generation_claims_v2"))[0][0]);
const stored = (await query("SELECT provider,body FROM postona_ai.runs_v2 ORDER BY provider")).map(([provider,body])=>({provider:provider as Provider,body:String(body)}));
assert.equal((await db.save(claimId,stored)).code,"ok");
assert.equal((await db.save(claimId,stored.map((b)=>({...b,body:"different"})))).code,"CONFLICT");
pass("save replay body fence");

// Real M2g SQL + a synthetic provider response. The Deno process has no TCP permission.
await query("INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code) VALUES($1,'enabled','SYNTHETIC_LOCAL') ON CONFLICT(social_account_id) DO UPDATE SET mode='enabled',reason_code='SYNTHETIC_LOCAL'",[fixture.x]);
await query("UPDATE public.x_account_refresh_state_v2 SET last_refreshed_at=clock_timestamp(),access_expires_at=clock_timestamp()+interval '2 minutes' WHERE social_account_id=$1",[fixture.x]);
let refreshCalls=0;
const refreshed=await refreshLane({connect:connect("m3b_refresh"),resolveClient:()=>({clientId:"synthetic",clientSecret:"synthetic"}),
  fetchImpl: (_input,_init)=>{refreshCalls++;return Promise.resolve(Response.json({access_token:"synthetic-refresh-access-value",refresh_token:"synthetic-next-refresh-value",expires_in:3600}));}});
assert.deepEqual(refreshed,{processed:1,errors:0});
assert.equal(refreshCalls,1);
assert.equal(await count("SELECT count(*) FROM postona_ai.x_refresh_ops_v2 WHERE outcome='refreshed'"),1);
pass("refresh lane, real local M2g contract and one mock provider call");
const x = mockXSender();
const threads = mockThreadsSender();
let lostCompletion = true;
const losingComplete: DbSession = {
  ...db,
  async complete(id, attempt, result) {
    const answer = await db.complete(id, attempt, result);
    if (lostCompletion) { lostCompletion = false; throw new Error("synthetic committed complete response loss"); }
    return answer;
  },
};
const sent = await sendLane(losingComplete, {
  async send(input, signal) { xCount++; return await x.send(input, signal); },
}, {
  async create(input, signal) { threadContainers++; return await threads.create(input,signal); },
  async publish(input, signal) { threadPublishes++; return await threads.publish(input,signal); },
});
assert.equal(sent.processed,2, JSON.stringify(sent));
assert.deepEqual([xCount,threadContainers,threadPublishes],[1,1,1]);
assert.equal(await count("SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE outcome='sent_confirmed'"),2);
pass("X/Threads complete and lost completion response");

async function person(sql: string, args: unknown[], who: Person = fixture) {
  const session = await connect("h3_m2_person")();
  try {
    await session.client.queryArray({text:"BEGIN"});
    await session.client.queryArray({text:"SELECT set_config('request.jwt.claims',$1,true)",args:[JSON.stringify({sub:who.user,role:"authenticated",session_id:who.session,is_anonymous:false})]});
    const rows = await session.client.queryArray({text:sql,args});
    await session.client.queryArray({text:"COMMIT"});
    return rows.rows;
  } finally {
    await session.release();
  }
}
// Subsequent cases use synthetic claim rows with a valid due slot and fresh
// identifiers. They exercise the real save/start/credential/complete functions.
const minute = String((await query("SELECT date_trunc('minute',now())::text"))[0][0]);
let offset = 1;
async function additionalClaim(providers: Provider[] = ["x","threads"], expiry = false, who: Person = fixture) {
  const items = [];
  for (const p of providers) {
    const r = (await query("SELECT id,settings_version FROM postona_ai.consents_v2 WHERE user_id=$1 AND provider=$2 AND revoked_at IS NULL",[who.user,p]))[0];
    items.push({provider:p,runId:crypto.randomUUID(),reservationId:crypto.randomUUID(),consentId:String(r[0]),settingsVersion:Number(r[1])});
  }
  const id = crypto.randomUUID();
  await query("INSERT INTO postona_ai.generation_claims_v2(id,user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at) SELECT $1::uuid,$2::uuid,$3,$4::timestamptz-make_interval(mins=>$5::int),'claimed',$6::jsonb,t,t+interval '10 min' FROM (SELECT clock_timestamp()-($7::int*interval '1 minute') AS t) q",
    [id,who.user,who.brand,minute,offset++,JSON.stringify(items),expiry?11:0]);
  const bodies:Body[] = providers.map(provider=>({provider,body:"synthetic additional "+provider}));
  return {id,bodies,items};
}
const stale = await additionalClaim(["x"],true);
await db.generationSweep();
assert.equal((await db.save(stale.id,stale.bodies)).code,"GENERATION_RESULT_LOST");
assert.equal(await count("SELECT count(*) FROM postona_ai.generation_claims_v2 WHERE id=$1 AND state='failed' AND reason_code='GENERATION_RESULT_LOST'",[stale.id]),1);
pass("10 minute generation sweep never regenerates");

const change = await additionalClaim();
await person("SELECT postona_ai.update_settings_with_consent_v2($1,'x','{\"theme\":\"changed synthetic\"}',1,repeat('a',64))",[fixture.brand]);
assert.equal((await db.save(change.id,change.bodies)).code,"ok");
assert.equal(await count("SELECT count(*) FROM postona_ai.runs_v2 WHERE id=$1",[change.items[0].runId]),0);
assert.equal(await count("SELECT count(*) FROM postona_ai.runs_v2 WHERE id=$1",[change.items[1].runId]),1);
assert.equal(await count("SELECT count(*) FROM postona_ai.generation_claims_v2 WHERE id=$1 AND items @> '[{\"provider\":\"x\",\"skip\":\"CONSENT_CHANGED\"}]'::jsonb",[change.id]),1);
await sendLane(db, x, threads);
pass("consent change excludes changed provider and preserves other provider");

const startLost = await additionalClaim(["x"]);
assert.equal((await db.save(startLost.id,startLost.bodies)).code,"ok");
const fakeStart = { ...db, async start(runId:string, attempt:string) { await db.start(runId,attempt); throw new Error("lost start"); } };
let sends=0;
const noX = {async send() { sends++; throw new Error("must never send"); }};
await sendLane(fakeStart,noX,threads);
assert.equal(sends,0);
pass("lost start response no send");

const credentialLost = await additionalClaim(["x"]);
assert.equal((await db.save(credentialLost.id,credentialLost.bodies)).code,"ok");
const fakeCredential = {...db, async credential(p:Provider,id:string,attempt:string) {await db.credential(p,id,attempt);throw new Error("lost credential");}};
await sendLane(fakeCredential,noX,threads);
assert.equal(sends,0);
pass("lost credential response no send");

const stopped = await additionalClaim(["threads"]);
assert.equal((await db.save(stopped.id,stopped.bodies)).code,"ok");
let published=0;
const stop = await sendLane(db,noX,{
  async create(input,signal){
    const container = await threads.create(input,signal);
    await person("SELECT postona_ai.stop_v2($1,'threads',true)",[fixture.brand]);
    return container;
  },
  async publish(input,signal){published++;return await threads.publish(input,signal);}
});
assert.equal(published,0);
assert.equal(stop.processed,1);
assert.equal(await count("SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE reservation_id=$1 AND outcome_code='STOPPED_AFTER_START'",[stopped.items[0].reservationId]),1);
pass("Threads stop after container before publish");
// A large older queue for one user must not crowd out a second user.
await person("SELECT postona_ai.stop_v2($1,'threads',false)",[fixture.brand]);
for (let i=0;i<3;i++) {
  const c=await additionalClaim(["threads"]);
  assert.equal((await db.save(c.id,c.bodies)).code,"ok");
}
await person("SELECT postona_ai.set_enabled_v2($1,'threads',true)",[fixture.other.brand],fixture.other);
const other=await additionalClaim(["threads"],false,fixture.other);
assert.equal((await db.save(other.id,other.bodies)).code,"ok");
const firstTwo=await db.due(2, ["x","threads"]);
assert.equal(firstTwo.length,2);
assert.ok(firstTwo.some(row=>row.runId===other.items[0].runId));
pass("due selection interleaves users despite older reservations");
// Run new design-29 cases against the actual candidate SQL. All provider
// responses and the fault manipulations are synthetic.
async function claimInfo(id:string) {
  const [state,items,reason]=(await query("SELECT state,items,reason_code FROM postona_ai.generation_claims_v2 WHERE id=$1",[id]))[0];
  return {state:String(state),items:items as {provider:Provider;skip?:string;bodySha256?:string}[],reason};
}
async function verifyPartial(c:Awaited<ReturnType<typeof additionalClaim>>, skipped:Provider, reason:string) {
  const before=await db.save(c.id,c.bodies);
  assert.equal(before.code,"ok", skipped+" "+reason);
  const row=await claimInfo(c.id);
  assert.equal(row.state,"saved");
  const i=row.items.find(i=>i.provider===skipped);
  assert.equal(i?.skip,reason);
  assert.equal(row.items.find(i=>i.provider!==skipped)?.skip,undefined,"surviving provider must remain a saved item");
  assert.match(i?.bodySha256??"",/^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(i!).sort(),["bodySha256","provider","skip"]);
  assert.equal(await count("SELECT count(*) FROM postona_ai.runs_v2 WHERE id=$1",[c.items.find(i=>i.provider===skipped)!.runId]),0);
  assert.equal(await count("SELECT count(*) FROM postona_ai.runs_v2 WHERE id=$1",[c.items.find(i=>i.provider!==skipped)!.runId]),1);
  assert.deepEqual(await db.save(c.id,c.bodies,true),before);
  assert.equal((await db.save(c.id,c.bodies.map(b=>b.provider===skipped?{...b,body:"different skip text"}:b))).code,"CONFLICT");
}

// Avoid state from earlier send tests changing the intended eligibility.
// Use the independent synthetic person's settings and quota for these tests.
async function expireTestRows(who:Person) {
  const sess=await connect("postgres")();
  try {
    await sess.client.queryArray({text:"BEGIN"});
    await sess.client.queryArray({text:"SET LOCAL ROLE postona_ai_g3_owner"});
    await sess.client.queryArray({text:"UPDATE postona_x_resv.reservations SET status='expired',outcome_code='AI_SLOT_EXPIRED' WHERE user_id=$1 AND status='planned'",args:[who.user]});
    await sess.client.queryArray({text:"COMMIT"});
  } finally {await sess.release();}
}
const who=fixture.other;
await person("SELECT postona_ai.set_enabled_v2($1,'x',true)",[who.brand],who);
for (const provider of ["x","threads"] as const) {
  const c=await additionalClaim(["x","threads"],false,who);
  await person("SELECT postona_ai.stop_v2($1,$2,true)",[who.brand,provider],who);
  await verifyPartial(c,provider,"STOPPED");
  await person("SELECT postona_ai.stop_v2($1,$2,false)",[who.brand,provider],who);
  await expireTestRows(who);
  pass(provider+" stop partial save + skipped-body replay mismatch");
}
for (const provider of ["x","threads"] as const) {
  const c=await additionalClaim(["x","threads"],false,who);
  await person("SELECT postona_ai.set_enabled_v2($1,$2,false)",[who.brand,provider],who);
  await verifyPartial(c,provider,"CONSENT_CHANGED");
  await person("SELECT postona_ai.grant_consent_v2($1,$2,1,repeat('a',64))",[who.brand,provider],who);
  await person("SELECT postona_ai.set_enabled_v2($1,$2,true)",[who.brand,provider],who);
  await expireTestRows(who);
  pass(provider+" revoked consent partial save");
}
for (const provider of ["x","threads"] as const) {
  const c=await additionalClaim(["x","threads"],false,who);
  const planCol=provider==="x"?"x_allowed":"threads_allowed";
  await query("UPDATE postona_ai.plans_v2 SET "+planCol+"=false WHERE user_id=$1",[who.user]);
  await verifyPartial(c,provider,provider==="x"?"PLAN_X_NOT_ALLOWED":"PLAN_THREADS_NOT_ALLOWED");
  await query("UPDATE postona_ai.plans_v2 SET "+planCol+"=true WHERE user_id=$1",[who.user]);
  await expireTestRows(who);
  pass(provider+" plan refusal partial save");
}
// Subsequent tests use a fresh JST slot date in the synthetic claims, and
// isolate the advisory count by closing earlier planned test reservations.
await expireTestRows(who);
for (const provider of ["x","threads"] as const) {
  const c=await additionalClaim(["x","threads"],false,who);
  const account=who[provider];
  await query("UPDATE public.social_accounts SET connection_status='unconnected' WHERE id=$1",[account],"kb_postona_rb41_owner");
  await verifyPartial(c,provider,"ACCOUNT_NOT_CONNECTED");
  await query("UPDATE public.social_accounts SET connection_status='identity_verified' WHERE id=$1",[account],"kb_postona_rb41_owner");
  await expireTestRows(who);
  pass(provider+" disconnected partial save");
}
const quota=await additionalClaim(["x","threads"],false,who);
await query("INSERT INTO postona_ai.x_daily_quota_v2(user_id,jst_date,reservation_id,origin,claimed_at,slot_no) SELECT $1,(now() AT TIME ZONE 'Asia/Tokyo')::date,gen_random_uuid(),'manual_now',now(),n FROM generate_series(1,5) n",[who.user]);
await verifyPartial(quota,"x","PLAN_X_DAILY_LIMIT");
await query("UPDATE postona_ai.x_daily_quota_v2 SET released_at=now(),release_reason='SYNTHETIC_TEST_DONE' WHERE user_id=$1",[who.user]);
pass("X common daily quota partial save");

// Model exactly the persistently busy account row used by M2g.
async function refreshing(value:boolean) {
  if(value) {
    // Use a real refresh lease instead of violating the existing table's shape.
    const refresh=await connect("m3b_refresh")();
    // Make the eligible planned slot and its expiry visible to the runner.
    await query("INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code) VALUES($1,'enabled','SYNTHETIC_LOCAL') ON CONFLICT(social_account_id) DO UPDATE SET mode='enabled',reason_code='SYNTHETIC_LOCAL'",[who.x]);
    await query("UPDATE public.x_account_refresh_state_v2 SET last_refreshed_at=clock_timestamp(),access_expires_at=clock_timestamp()+interval '2 minutes' WHERE social_account_id=$1",[who.x]);
    await query("INSERT INTO postona_ai.x_refresh_requests_v2(social_account_id,user_id,requested_at) VALUES($1,$2,clock_timestamp()) ON CONFLICT(social_account_id) DO UPDATE SET requested_at=excluded.requested_at",[who.x,who.user]);
    await refresh.client.queryArray({text:"BEGIN"});
    await refresh.client.queryArray({text:"SET LOCAL ROLE postona_x_refresh_runner"});
    const op=crypto.randomUUID();
    const row=(await refresh.client.queryArray({text:"SELECT code,lease_token FROM postona_ai.x_refresh_begin_v2($1,$2)",args:[who.x,op]})).rows[0];
    await refresh.client.queryArray({text:"COMMIT"});
    await refresh.release();
    assert.equal(row[0],"ok",String(row[0]));
    return {op,lease:String(row[1])};
  }
  throw new Error("fixture use begin only");
}
async function finishRefresh(op:{op:string;lease:string}) {
  const refresh=await connect("m3b_refresh")();
  try {
    await refresh.client.queryArray({text:"BEGIN"});
    await refresh.client.queryArray({text:"SET LOCAL ROLE postona_x_refresh_runner"});
    const [row]=(await refresh.client.queryArray({text:"SELECT postona_ai.x_refresh_commit_v2($1,$2,$3,$4,3600)",args:[op.op,op.lease,"synthetic-new-access-value","synthetic-new-refresh-value"]})).rows;
    assert.equal(row[0],"committed");
    await refresh.client.queryArray({text:"COMMIT"});
  } finally {await refresh.release();}
}
const recover=await additionalClaim(["x","threads"],false,who);
const op=await refreshing(true);
let recoverCalls=0, generatedCalls=0;
const retryDb:DbSession={...db,claim:()=>Promise.resolve(generatedCalls===0?[{claimId:recover.id,slotAt:minute,items:[{provider:"x",theme:"synthetic",tone:"plain"},{provider:"threads",theme:"synthetic",tone:"plain"}]}]:[]),
  async save(id,bodies,final){
    const result=await db.save(id,bodies,final);
    recoverCalls++;
    if(recoverCalls===1) {
      assert.equal(result.code,"BUSY");
      assert.equal((await claimInfo(id)).state,"claimed");
      await finishRefresh(op);
    }
    return result;
  }};
const retryResult=await generationLane(retryDb,{generate:()=>{generatedCalls++;return Promise.resolve(recover.bodies);}});
assert.equal(retryResult.processed,1);
assert.deepEqual([recoverCalls,generatedCalls],[2,1]);
assert.equal(await count("SELECT count(*) FROM postona_ai.runs_v2 WHERE id=ANY($1::uuid[])",[recover.items.map(i=>i.runId)]),2);
await expireTestRows(who);
pass("busy save stays claimed and both bodies save after refresh, TS one generation");

const persistent=await additionalClaim(["x","threads"],false,who);
const op2=await refreshing(true);
let finalCalls=0, finalGenerates=0;
let finalAnswer:Awaited<ReturnType<DbSession["save"]>>|undefined;
const finalDb:DbSession={...db,claim:()=>Promise.resolve(finalGenerates===0?[{claimId:persistent.id,slotAt:minute,items:[{provider:"x",theme:"synthetic",tone:"plain"},{provider:"threads",theme:"synthetic",tone:"plain"}]}]:[]),
  async save(id,bodies,final){
    finalCalls++;
    const answer=await db.save(id,bodies,final);
    if(final) finalAnswer=answer;
    else assert.equal(answer.code,"BUSY");
    return answer;
  }};
const finalResult=await generationLane(finalDb,{generate:()=>{finalGenerates++;return Promise.resolve(persistent.bodies);}});
assert.equal(finalResult.processed,1);
assert.equal(finalGenerates,1);
assert.ok(finalCalls>1);
assert.equal(finalAnswer?.code,"ok");
assert.equal((await claimInfo(persistent.id)).items.find(i=>i.provider==="x")?.skip,"CREDENTIAL_BUSY");
assert.equal(await count("SELECT count(*) FROM postona_ai.runs_v2 WHERE id=$1",[persistent.items[1].runId]),1);
assert.deepEqual(await db.save(persistent.id,persistent.bodies),finalAnswer);
await finishRefresh(op2);
pass("busy final save preserves Threads and skips only X, TS one generation");
// Pick a synthetic slot sufficiently ahead of now. This exercises the actual
// claim function before the five-minute cutoff and a concurrent live SQL refresh.
const future=(await query("SELECT to_char((date_trunc('minute',clock_timestamp())+interval '15 minutes') AT TIME ZONE 'Asia/Tokyo','HH24:MI')"))[0][0];
await query("UPDATE postona_ai.settings_v2 SET posting_window=jsonb_build_object('start',$2::text,'end',$2::text) WHERE user_id=$1",[who.user,String(future)]);
let providerReached!:()=>void;
const providerReady=new Promise<void>(resolve=>{providerReached=resolve;});
let finishProvider!:()=>void;
const providerWait=new Promise<void>(resolve=>{finishProvider=resolve;});
await query("UPDATE public.x_account_refresh_state_v2 SET last_refreshed_at=clock_timestamp(),access_expires_at=clock_timestamp()+interval '2 minutes' WHERE social_account_id=$1",[who.x]);
await query("INSERT INTO postona_ai.x_refresh_requests_v2(social_account_id,user_id,requested_at) VALUES($1,$2,clock_timestamp()) ON CONFLICT(social_account_id) DO UPDATE SET requested_at=excluded.requested_at",[who.x,who.user]);
const refreshingLane=refreshLane({connect:connect("m3b_refresh"),resolveClient:()=>({clientId:"synthetic",clientSecret:"synthetic"}),
  fetchImpl:async()=>{providerReached();await providerWait;return Response.json({access_token:"synthetic-parallel-access",refresh_token:"synthetic-parallel-refresh",expires_in:3600});}});
await Promise.race([providerReady,refreshingLane.then(()=>{throw new Error("parallel refresh not started");})]);
try {
  let earlyCalls=0;
  const waiting=await generationLane(db,{async generate(c,signal){earlyCalls++;return await mockGenerator().generate(c,signal);}});
  assert.equal(waiting.processed,0);
  assert.equal(earlyCalls,0);
  assert.equal(await count("SELECT count(*) FROM postona_ai.generation_claims_v2 WHERE user_id=$1 AND slot_at>clock_timestamp()",[who.user]),0);
} finally {finishProvider();}
assert.equal((await refreshingLane).errors,0);
let generated=0;
const parallelGen=await generationLane(db,{async generate(c,signal){generated++;return await mockGenerator().generate(c,signal);}});
assert.equal(generated,1);
assert.equal(parallelGen.processed,1);
assert.equal(await count("SELECT count(*) FROM postona_ai.runs_v2 r JOIN postona_ai.generation_receipts_v2 rec ON rec.id=r.receipt_id WHERE r.user_id=$1 AND rec.slot_at>clock_timestamp()",[who.user]),2);
pass("actual concurrent refresh and generation claim defer before cutoff, then save both");
// Start generation first, then refresh with an actual M2g lease while the
// mock AI response is pending. The real save sees BUSY before refresh returns.
const parallel=fixture.parallel;
const parallelTime=String((await query("SELECT to_char((date_trunc('minute',clock_timestamp())+interval '10 minutes') AT TIME ZONE 'Asia/Tokyo','HH24:MI')"))[0][0]);
await query("UPDATE postona_ai.settings_v2 SET posting_window=jsonb_build_object('start',$2::text,'end',$2::text) WHERE user_id=$1",[parallel.user,parallelTime]);
for(const p of ["x","threads"] as const) await person("SELECT postona_ai.set_enabled_v2($1,$2,true)",[parallel.brand,p],parallel);
let startAI!:()=>void, releaseAI!:()=>void;
const aiStarted=new Promise<void>(r=>{startAI=r;});
const aiWait=new Promise<void>(r=>{releaseAI=r;});
let startProvider!:()=>void, releaseProvider!:()=>void;
const refreshStarted=new Promise<void>(r=>{startProvider=r;});
const refreshWait=new Promise<void>(r=>{releaseProvider=r;});
let aiCalls=0,providerCalls=0,busyCalls=0;
const busyDb:DbSession={...db,async save(id,bodies,final){
  const answer=await db.save(id,bodies,final);
  if(answer.code==="BUSY"){busyCalls++;releaseProvider();}
  return answer;
}};
const realGeneration=generationLane(busyDb,{async generate(c,signal){
  aiCalls++;startAI();await aiWait;return await mockGenerator().generate(c,signal);
}});
await Promise.race([aiStarted,realGeneration.then(()=>{throw new Error("generation did not start");})]);
await query("INSERT INTO public.x_account_refresh_rollout(social_account_id,mode,reason_code) VALUES($1,'enabled','SYNTHETIC_LOCAL')",[parallel.x]);
await query("UPDATE public.x_account_refresh_state_v2 SET last_refreshed_at=clock_timestamp(),access_expires_at=clock_timestamp()+interval '2 minutes' WHERE social_account_id=$1",[parallel.x]);
await query("INSERT INTO postona_ai.x_refresh_requests_v2(social_account_id,user_id,requested_at) VALUES($1,$2,clock_timestamp())",[parallel.x,parallel.user]);
const realRefresh=refreshLane({connect:connect("m3b_refresh"),resolveClient:()=>({clientId:"synthetic",clientSecret:"synthetic"}),
  fetchImpl:async()=>{providerCalls++;startProvider();await refreshWait;return Response.json({access_token:"synthetic-overlap-access",refresh_token:"synthetic-overlap-refresh",expires_in:3600});}});
try {
  await Promise.race([refreshStarted,realRefresh.then(()=>{throw new Error("refresh did not start");})]);
  releaseAI();
  const [g,r]=await Promise.all([realGeneration,realRefresh]);
  assert.equal(g.processed,1);
  assert.equal(r.errors,0);
  assert.deepEqual([aiCalls,providerCalls,busyCalls],[1,1,1]);
  assert.equal(await count("SELECT count(*) FROM postona_ai.runs_v2 WHERE user_id=$1",[parallel.user]),2);
} finally {
  releaseAI();releaseProvider();
}
pass("actual refresh and generation overlap at save, first BUSY then both saved with one AI call");
// Exercise CREDENTIAL_CHANGED_DURING_SAVE at its actual late L9 check.
// In a disposable transaction only, a synthetic trigger modifies the
// connection lineage immediately after a run is inserted. The save's
// existing subtransaction must undo those writes on P2203.
await expireTestRows(who);
for (const changed of ["x","threads","both"] as const) {
  const c=await additionalClaim(["x","threads"],false,who);
  const session=await connect("postgres")();
  const sql=(text:string,args:unknown[]=[])=>session.client.queryArray({text,args});
  try {
    await sql("BEGIN");
    await sql(`CREATE FUNCTION pg_temp.m5_change_generation() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
      BEGIN
        IF NEW.provider='x' AND TG_ARGV[0] IN ('x','both') THEN
          UPDATE postona_g4_x_oauth.connections SET connection_epoch=connection_epoch+1 WHERE social_account_id=NEW.social_account_id;
        ELSIF NEW.provider='threads' AND TG_ARGV[0] IN ('threads','both') THEN
          UPDATE postona_threads_binding.bindings SET oauth_state_id=gen_random_uuid() WHERE social_account_id=NEW.social_account_id;
        END IF;
        RETURN NEW;
      END $$`);
    // 'changed' is selected exclusively from the three fixture constants.
    await sql(`CREATE TRIGGER m5_synthetic_change AFTER INSERT ON postona_ai.runs_v2
      FOR EACH ROW EXECUTE FUNCTION pg_temp.m5_change_generation('${changed}')`);
    await sql("SET LOCAL ROLE postona_ai_daily_runner");
    const save=async(final:boolean)=>(await sql("SELECT postona_ai.generation_save_v2($1,$2::jsonb,$3)",[c.id,JSON.stringify(c.bodies),final])).rows[0][0] as {code:string};
    assert.equal((await save(false)).code,"BUSY");
    const final=await save(true);
    await sql("RESET ROLE");
    const [state,items]=(await sql("SELECT state,items FROM postona_ai.generation_claims_v2 WHERE id=$1",[c.id])).rows[0];
    const actual=(await sql("SELECT provider FROM postona_ai.runs_v2 WHERE id=ANY($1::uuid[]) ORDER BY provider",[c.items.map(i=>i.runId)])).rows;
    if(changed==="both") {
      assert.equal(final.code,"BUSY");
      assert.equal(state,"claimed");
      assert.deepEqual(items,c.items,"second refusal preserves original claim");
      assert.deepEqual(actual,[]);
      assert.equal(Number((await sql("SELECT count(*) FROM postona_ai.generation_receipts_v2 r JOIN postona_ai.generation_claims_v2 c ON (r.user_id,r.brand_id,r.slot_at)=(c.user_id,c.brand_id,c.slot_at) WHERE c.id=$1",[c.id])).rows[0][0]),0);
    } else {
      assert.equal(final.code,"ok");
      assert.equal(state,"saved");
      assert.deepEqual(actual,[[changed==="x"?"threads":"x"]]);
      const skipped=(items as {provider:string;skip?:string;bodySha256?:string}[]).find(i=>i.provider===changed);
      assert.equal(skipped?.skip,"CREDENTIAL_CHANGED_DURING_SAVE");
      assert.match(skipped?.bodySha256??"",/^[0-9a-f]{64}$/);
    }
    // Replaying a saved claim must remain the same; the trigger is still
    // installed and would corrupt a duplicate insert if it were attempted.
    if(changed!=="both") {
      await sql("SET LOCAL ROLE postona_ai_daily_runner");
      assert.deepEqual(await save(true),final);
      await sql("RESET ROLE");
    }
    await sql("ROLLBACK");
  } finally { await session.release(); }
  pass("late generation change "+changed+": final partial save or unchanged BUSY");
}
// Enabled handlers without explicitly supplied adapters must be read-only,
// including when an actual disposable DB connector is available.
const fixtureSecret = "synthetic-worker-secret-32-characters-only";
const request = () => new Request("https://local.invalid", {
  method: "POST", headers: { [WORKER_SECRET_HEADER]: fixtureSecret },
});
const env = { get: () => fixtureSecret };
let factoryCalls = 0;
const dbFactory = () => { factoryCalls++; return db; };
const recordedCounts = async () => await query(`SELECT
  (SELECT count(*) FROM postona_ai.generation_claims_v2),
  (SELECT count(*) FROM postona_ai.runs_v2),
  (SELECT count(*) FROM postona_ai.daily_starts_v2)`);
const beforeMissing = await recordedCounts();
assert.equal((await createGenerateHandler(env, {db: dbFactory}, true)(request())).status, 503);
for (const gates of [{ x: true, threads: false }, { x: false, threads: true }, { x: true, threads: true }]) {
  assert.equal((await createSendHandler(env, {db: dbFactory}, gates)(request())).status, 503);
}
assert.equal(factoryCalls, 0);
assert.deepEqual(await recordedCounts(), beforeMissing);
pass("enabled unconfigured handlers cannot change disposable DB");

// Catalog read-back plus actual lock contention through the existing worker role.
const [[configured]] = await query("SELECT proconfig @> ARRAY['lock_timeout=3s'] FROM pg_proc WHERE oid='postona_ai.due_runs_v2(integer)'::regprocedure");
assert.equal(configured, true);
const holder = await connect("postgres")();
const waiting = await worker();
try {
  await holder.client.queryArray({text:"BEGIN"});
  await holder.client.queryArray({text:"LOCK TABLE postona_threads_resv.reservations IN ACCESS EXCLUSIVE MODE"});
  await waiting.client.queryArray({text:"BEGIN"});
  await waiting.client.queryArray({text:"SET LOCAL ROLE postona_resv_worker"});
  const started = performance.now();
  await assert.rejects(waiting.client.queryArray({text:"SELECT * FROM postona_ai.due_runs_v2(1)"}), /lock timeout/i);
  assert.ok(performance.now() - started >= 2500 && performance.now() - started < 6000);
} finally {
  await waiting.client.queryArray({text:"ROLLBACK"});
  await holder.client.queryArray({text:"ROLLBACK"});
  await waiting.release();
  await holder.release();
}
pass("due_runs_v2 lock_timeout=3s catalog and blocking-table proof");

// Exercise the exact sender + sendLane + candidate start/credential/check/complete
// contracts. Every provider response is synthetic and no network transport is used.
const [[threadsUserId]] = await query("SELECT platform_user_id FROM public.social_accounts WHERE id=$1", [fixture.threads]);
assert.equal(typeof threadsUserId, "string");
for (const name of ["confirmed", "disconnect", "timeout", "5xx", "malformed", "different-id", "different-owner", "lost-publish"] as const) {
  const c = await additionalClaim(["threads"]);
  assert.equal((await db.save(c.id,c.bodies)).code,"ok");
  const target = c.items[0];
  let publications = 0, reads = 0, containers = 0;
  const mediaId = String(98000 + offset);
  const sender = createThreadsSender(async (input, init) => {
    const path = new URL(input).pathname;
    if (init?.method === "POST" && path.endsWith("/threads")) {
      containers++;
      return Response.json({id:"88000"});
    }
    if (init?.method === "GET" && path.endsWith("/88000")) return Response.json({id:"88000",status:"FINISHED"});
    if (init?.method === "POST" && path.endsWith("/threads_publish")) {
      publications++;
      if (name === "lost-publish") throw new Error("synthetic lost publication response");
      return Response.json({id:mediaId});
    }
    assert.equal(init?.method,"GET");
    assert.ok(path.endsWith("/"+mediaId));
    reads++;
    if (name === "disconnect") throw new Error("synthetic readback loss");
    if (name === "timeout") return await new Promise<Response>(()=>{});
    if (name === "5xx") return new Response("synthetic failure",{status:503});
    if (name === "malformed") return new Response("not json");
    return Response.json({id:name === "different-id" ? "77000" : mediaId,
      owner:{id:name === "different-owner" ? "77000" : threadsUserId},
      permalink:"https://www.threads.net/@synthetic/post/xxx"});
  });
  // Read the real due list, limiting this lane execution to the current fixture.
  const targetDb:DbSession = {...db, async due(limit, providers) {
    const entries = await db.due(limit, providers);
    const selected = entries.filter(entry => entry.runId === target.runId);
    assert.equal(selected.length,1);
    return selected;
  }};
  const lane = await sendLane(targetDb, noX, sender);
  assert.deepEqual(lane,{processed:1,errors:0});
  assert.deepEqual([containers,publications,reads],[1,1,name === "lost-publish" ? 0 : 1]);
  const uncertain = ["different-id","different-owner","lost-publish"].includes(name);
  assert.deepEqual(await query("SELECT outcome,provider_post_id FROM postona_ai.daily_starts_v2 WHERE reservation_id=$1",[target.reservationId]),
    [[uncertain ? "unknown" : "sent_confirmed",uncertain ? null : mediaId]]);
  assert.deepEqual(await query("SELECT status,provider_post_id FROM postona_threads_resv.reservations WHERE id=$1",[target.reservationId]),
    [[uncertain ? "uncertain" : "published",uncertain ? null : mediaId]]);
  assert.equal(await count("SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE reservation_id=$1",[target.reservationId]),1);
  pass("Threads sender + DB receipt: "+name);
}
// Actual 90-day evidence expiry, existing RPC grants, and independent entry gate.
await query(`INSERT INTO postona_ai.unconfirmed_posts_v2
  (reservation_id,provider,subject_sha256,origin,scheduled_at,outcome_code,recorded_at,expires_at)
  SELECT gen_random_uuid(),'threads',repeat('b',64),'ai',clock_timestamp()-interval '91 days',
    'SYNTHETIC_EXPIRED',clock_timestamp()-interval '91 days',clock_timestamp()-interval '1 day'
  FROM generate_series(1,250)`);
await query(`INSERT INTO postona_ai.unconfirmed_posts_v2
  (reservation_id,provider,subject_sha256,origin,scheduled_at,outcome_code,recorded_at,expires_at)
  SELECT gen_random_uuid(),'threads',repeat('c',64),'ai',clock_timestamp(),
    'SYNTHETIC_FUTURE',clock_timestamp(),clock_timestamp()+interval '90 days'
  FROM generate_series(1,3)`);
const futureEvidence = await query("SELECT reservation_id FROM postona_ai.unconfirmed_posts_v2 WHERE outcome_code='SYNTHETIC_FUTURE' ORDER BY reservation_id");
const expiredGeneration = await additionalClaim(["threads"],true);
const expiredSend = await additionalClaim(["threads"]);
assert.equal((await db.save(expiredSend.id,expiredSend.bodies)).code,"ok");
const oldAttempt = crypto.randomUUID();
assert.equal((await db.start(expiredSend.items[0].runId,oldAttempt)).code,"ok");
// Advance only the synthetic fixture's lease using the same test owner role
// that normally owns AI reservation transitions; keep the row guard intact.
const clockFixture=await connect("postgres")();
try {
  await clockFixture.client.queryArray({text:"BEGIN"});
  await clockFixture.client.queryArray({text:"SET LOCAL ROLE postona_ai_g3_owner"});
  await clockFixture.client.queryArray({text:"UPDATE postona_threads_resv.reservations SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",args:[expiredSend.items[0].reservationId]});
  await clockFixture.client.queryArray({text:"UPDATE postona_ai.daily_starts_v2 SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE reservation_id=$1",args:[expiredSend.items[0].reservationId]});
  await clockFixture.client.queryArray({text:"COMMIT"});
} finally {await clockFixture.release();}
const maintenanceBatches:number[]=[];
const maintenanceEntry = createMaintenanceHandler(env,{db:()=>({...db.maintenance,
  async purgeExpiredEvidence() {const n=await db.maintenance.purgeExpiredEvidence();maintenanceBatches.push(n);return n;},
})},true);
const maintenanceReply=await maintenanceEntry(request());
assert.equal(maintenanceReply.status,200);
const maintenanceCounts=await maintenanceReply.json();
assert.deepEqual(maintenanceBatches,[100,100,50]);
assert.ok(maintenanceCounts.processed>=252);
assert.equal(maintenanceCounts.errors,0);
assert.deepEqual(Object.keys(maintenanceCounts).sort(),["errors","processed"]);
assert.equal(await count("SELECT count(*) FROM postona_ai.unconfirmed_posts_v2 WHERE outcome_code='SYNTHETIC_EXPIRED'"),0);
assert.deepEqual(await query("SELECT reservation_id FROM postona_ai.unconfirmed_posts_v2 WHERE outcome_code='SYNTHETIC_FUTURE' ORDER BY reservation_id"),futureEvidence);
assert.equal(await count("SELECT count(*) FROM postona_ai.generation_claims_v2 WHERE id=$1 AND state='failed' AND reason_code='GENERATION_RESULT_LOST'",[expiredGeneration.id]),1);
assert.deepEqual(await query("SELECT outcome FROM postona_ai.daily_starts_v2 WHERE reservation_id=$1",[expiredSend.items[0].reservationId]),[["unknown"]]);
pass("maintenance entry purges 250 in 100/100/50, preserves future, sweeps expired claim and send");

// Run maintenance while an actual generation lane and send lane each await
// their explicitly injected provider. Verify both DB leases survive and both
// work items complete once after the maintenance transaction.
const liveClaim=await additionalClaim(["threads"]);
const liveSend=await additionalClaim(["threads"]);
assert.equal((await db.save(liveSend.id,liveSend.bodies)).code,"ok");
let generatorStarted!:()=>void, senderStarted!:()=>void, releaseGeneration!:()=>void, releaseSend!:()=>void;
const generationReady=new Promise<void>(r=>{generatorStarted=r;});
const sendReady=new Promise<void>(r=>{senderStarted=r;});
const generationHold=new Promise<void>(r=>{releaseGeneration=r;});
const sendHold=new Promise<void>(r=>{releaseSend=r;});
let generatedOnce=0, publishedOnce=0, returnedClaim=false;
const activeGeneration=generationLane({...db,claim:()=>Promise.resolve(returnedClaim?[]:(returnedClaim=true,[{
  claimId:liveClaim.id,slotAt:minute,items:[{provider:"threads",theme:"synthetic",tone:"plain"}],
}]))},{async generate(c,signal){generatedOnce++;generatorStarted();await generationHold;return await mockGenerator().generate(c,signal);}});
const activeSend=sendLane({...db,async due(limit, providers){return (await db.due(limit, providers)).filter(i=>i.runId===liveSend.items[0].runId);}},noX,{
  ...threads,async publish(input,signal){publishedOnce++;senderStarted();await sendHold;return await threads.publish(input,signal);},
});
try {
  await Promise.all([
    Promise.race([generationReady,activeGeneration.then(()=>{throw new Error("live generation not reached");})]),
    Promise.race([sendReady,activeSend.then(()=>{throw new Error("live send not reached");})]),
  ]);
  const beforeActive = await query("SELECT outcome,attempt_token,lease_expires_at FROM postona_ai.daily_starts_v2 WHERE reservation_id=$1",[liveSend.items[0].reservationId]);
  assert.equal(beforeActive[0][0],"started");
  const beforeClaim = await query("SELECT state,lease_expires_at FROM postona_ai.generation_claims_v2 WHERE id=$1",[liveClaim.id]);
  assert.equal(beforeClaim[0][0],"claimed");
  assert.equal((await maintenanceLane(db.maintenance)).errors,0);
  assert.deepEqual(await query("SELECT outcome,attempt_token,lease_expires_at FROM postona_ai.daily_starts_v2 WHERE reservation_id=$1",[liveSend.items[0].reservationId]),beforeActive);
  assert.deepEqual(await query("SELECT state,lease_expires_at FROM postona_ai.generation_claims_v2 WHERE id=$1",[liveClaim.id]),beforeClaim);
} finally {releaseGeneration();releaseSend();}
assert.deepEqual(await Promise.all([activeGeneration,activeSend]),[{processed:1,errors:0},{processed:1,errors:0}]);
assert.deepEqual([generatedOnce,publishedOnce],[1,1]);
assert.deepEqual(await query("SELECT state FROM postona_ai.generation_claims_v2 WHERE id=$1",[liveClaim.id]),[["saved"]]);
assert.deepEqual(await query("SELECT outcome FROM postona_ai.daily_starts_v2 WHERE reservation_id=$1",[liveSend.items[0].reservationId]),[["sent_confirmed"]]);
assert.deepEqual(await query("SELECT reservation_id FROM postona_ai.unconfirmed_posts_v2 WHERE outcome_code='SYNTHETIC_FUTURE' ORDER BY reservation_id"),futureEvidence);
pass("maintenance overlaps active generation and send lanes without changing active leases or duplicating calls");
console.log(JSON.stringify({state:"PASS",cases}));
