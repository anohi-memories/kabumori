// Disposable PG17 integration, invoked with a single Unix socket network permission.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import { createDbSession } from "./db.ts";
import { generationLane } from "./generation_lane.ts";
import { sendLane } from "./send_lane.ts";
import { refreshLane } from "./refresh_lane.ts";
import { mockGenerator, mockThreadsSender, mockXSender } from "./fakes.ts";
import type { DbSession, Body, Provider } from "./contracts.ts";

const [socketDir, portString, raw] = Deno.args;
assert(/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/u.test(socketDir), "only a disposable socket");
const port = Number(portString);
type Person = { user: string; brand: string; session: string; x: string; threads: string };
const fixture = JSON.parse(raw) as Person & { other: Person };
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
async function query(sql: string, args: unknown[] = []): Promise<unknown[][]> {
  const session = await connect("postgres")();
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
assert.equal((await db.save(change.id,change.bodies)).code,"CONSENT_CHANGED");
assert.equal(await count("SELECT count(*) FROM postona_ai.runs_v2 WHERE id=ANY($1::uuid[])",[change.items.map(i=>i.runId)]),0);
pass("consent change atomically rolls back save");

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
const firstTwo=await db.due(2);
assert.equal(firstTwo.length,2);
assert.ok(firstTwo.some(row=>row.runId===other.items[0].runId));
pass("due selection interleaves users despite older reservations");
console.log(JSON.stringify({state:"PASS",cases}));
