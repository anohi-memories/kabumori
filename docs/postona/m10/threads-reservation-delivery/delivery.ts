// Standalone proof. No production entry override; one synthetic PG17 socket and a strict fake.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import { createPostgresThreadsDispatchStore, manualThreadsSource } from "../../../../supabase/functions/_shared/postona_reservations/threads_worker_store.ts";
import { createThreadsWorkerHandler, THREADS_WORKER_NAME } from "../../../../supabase/functions/_shared/postona_reservations/threads_worker_http.ts";
import { createGatedThreadsSendPort } from "../../../../supabase/functions/_shared/social/threads_send_port.ts";
import type { PgConnect } from "../../../../supabase/functions/_shared/postona_reservations/postgres_db.ts";
const [hostname, user, brand, account, actor] = Deno.args;
assert(/^\/private\/tmp\/pgh-[a-z0-9_-]+$/i.test(hostname));
const connect: PgConnect = async () => {
  const client = new Client({ hostname, host_type: "socket", port:5432, database:"postgres", user:"postgres", connection:{attempts:1} });
  await client.connect();
  return {client, release:()=>client.end()};
};
async function query(text:string,args:unknown[]=[]){
  const db=await connect();
  try {return (await db.client.queryArray({text,args})).rows;}
  finally{await db.release();}
}
const table="postona_threads_resv.reservations";
async function seed(offset="-1 minute", subject=user, workspace=brand, target=account){
  const result=await query(`INSERT INTO ${table}(user_id,brand_id,social_account_id,client_request_id,body,content_sha256,scheduled_at,bound_lifecycle_version)
    SELECT $1::uuid,$2,$3,gen_random_uuid(),'synthetic',postona_x_resv.sha256_hex('synthetic'),clock_timestamp()+$4::interval,lifecycle_version
    FROM public.common_accounts WHERE user_id=$1::uuid RETURNING id::text`,[subject,workspace,target,offset]);
  return String(result[0][0]);
}
async function state(id:string){return (await query("SELECT status FROM "+table+" WHERE id=$1::uuid",[id]))[0][0];}
const store=createPostgresThreadsDispatchStore(connect);
const credentials=manualThreadsSource(connect);
let mode="ok", containers=0, posts=0;
const threadId=String((await query("SELECT platform_user_id FROM public.social_accounts WHERE id=$1",[account]))[0][0]);
const provider=createGatedThreadsSendPort(true,"simulated",async(input,init)=>{
  const url=new URL(input);
  if(url.pathname.endsWith("/threads_publish")){
    posts++;
    if(mode==="lost") throw Error("synthetic interruption");
    return Response.json({id:"222"});
  }
  if(url.pathname.endsWith("/threads")){
    containers++;
    if(mode==="reconnect")await query("UPDATE postona_threads_binding.bindings SET oauth_state_id=gen_random_uuid() WHERE social_account_id=$1",[account]);
    if(mode==="interrupted") throw Error("synthetic stop before publish");

    if(mode==="changed")await query("UPDATE public.threads_account_credential_custody SET expires_at=clock_timestamp()-interval '1 minute' WHERE social_account_id=$1",[account]);
    return Response.json({id:"111"});
  }
  if(url.pathname.endsWith("/111"))return Response.json({id:"111",status:"FINISHED"});
  if(url.pathname.endsWith("/222"))return Response.json({id:"222",permalink:"https://www.threads.net/@postona_tester/post/AbC_123",owner:{id:threadId}});
  throw Error("unexpected step");
});
const secret="synthetic".repeat(5);
const req=()=>new Request("https://worker.invalid",{method:"POST",headers:{"x-postona-worker-secret":secret}});
const closed=createThreadsWorkerHandler({get(){throw Error("gate read");}},{connect:()=>{throw Error("gate opened");}});
assert.equal((await closed(req())).status,503);
// The deployed module itself must refuse requests without environment access.
let served: ((r:Request)=>Promise<Response>) | undefined;
const serve=Deno.serve;
try {
  Object.defineProperty(Deno,"serve",{configurable:true,value:(handler:(r:Request)=>Promise<Response>)=>{
    served=handler;
    return handler;
  }});
  await import("../../../../supabase/functions/postona-threads-reservation-worker/index.ts");
  assert.ok(served);
  assert.equal((await served(req())).status,503);
} finally {Object.defineProperty(Deno,"serve",{configurable:true,value:serve});}
async function tick(){
  const worker=createThreadsWorkerHandler({get:()=>secret},{enabled:true,connect,createCredentials:manualThreadsSource,sender:provider,limit:1});
  const response=await worker(req());
  assert.equal(response.status,200);
  return (await response.json()).report;
}
const future=await seed("2 hours");
async function blocked(label:string, sql:string, values:unknown[],restore:string) {
  const id=await seed();
  const before=containers;
  await query(sql,values);
  await tick();
  assert.equal(containers,before,label);
  await query(restore,values.slice(0,1));
  await query("UPDATE "+table+" SET status='cancelled' WHERE status='planned' AND id=$1::uuid",[id]);
  console.log("blocked "+label);
}

await blocked("owner","UPDATE "+table+" SET user_id=$2::uuid WHERE social_account_id=$1 AND status='planned'",[account,actor],"UPDATE "+table+" SET user_id='"+user+"' WHERE social_account_id=$1 AND status='planned'");
await blocked("lifecycle","UPDATE "+table+" SET bound_lifecycle_version=bound_lifecycle_version+1 WHERE social_account_id=$1 AND status='planned'",[account],"UPDATE "+table+" SET bound_lifecycle_version=bound_lifecycle_version-1 WHERE social_account_id=$1 AND status='planned'");
await blocked("expired","UPDATE public.threads_account_credential_custody SET expires_at=clock_timestamp()-interval '1 minute' WHERE social_account_id=$1",[account],"UPDATE public.threads_account_credential_custody SET expires_at=clock_timestamp()+interval '1 day' WHERE social_account_id=$1");
const busyId=await seed();
await query(`INSERT INTO postona_ai.threads_refresh_ops_v2(id,social_account_id,user_id,oauth_state_id,lifecycle_version,
    credential_recorded_at,credential_expires_at,lease_token,started_at,lease_expires_at,outcome)
  SELECT gen_random_uuid(),$1,user_id,oauth_state_id,lifecycle_version,recorded_at,expires_at,gen_random_uuid(),now(),now()+interval '60 seconds','started' FROM postona_ai.threads_refresh_lineage_v2($1)`,[account]);
assert.equal((await query("SELECT postona_ai.threads_access_gate_v2($1)",[account]))[0][0],"busy");
assert.equal((await tick()).claimed,0);
assert.equal(containers,0);
await query("UPDATE postona_ai.threads_refresh_ops_v2 SET outcome='not_rotated',finished_at=clock_timestamp() WHERE social_account_id=$1 AND outcome='started'",[account]);
await query("UPDATE "+table+" SET status='cancelled' WHERE id=$1::uuid",[busyId]);
console.log("C2 guards PASS");

// AI-only rows are created by the real SQL04 writer under its no-login owner.
const ai=crypto.randomUUID();
const version=String((await query("SELECT bound_lifecycle_version FROM "+table+" WHERE id=$1::uuid",[future]))[0][0]);
const db=await connect();
try {
  await db.client.queryArray({text:"BEGIN"});
  await db.client.queryArray({text:"SET LOCAL ROLE postona_ai_g3_owner"});
  await db.client.queryArray({text:"SELECT postona_ai.insert_reservation_v2($1::uuid,$2,'threads',$3,gen_random_uuid(),$4::uuid,now()-interval '1 minute','artificial', $5::bigint)",args:[user,brand,account,ai,version]});
  await db.client.queryArray({text:"COMMIT"});
}finally{await db.release();}
const cancelled=await seed();
await query("UPDATE "+table+" SET status='cancelled' WHERE id=$1::uuid",[cancelled]);
assert.equal((await tick()).claimed,0);
assert.equal(containers,0);
assert.equal(await state(cancelled),"cancelled");
assert.equal(await state(future),"planned");
const id=await seed();
assert.equal((await query("SELECT count(*)::text FROM "+table+" WHERE id=$1::uuid AND ai_run_id IS NOT NULL",[id]))[0][0],"0");
// The database proof installs a complete synthetic AI context pointing at
// this manual row. Verify rejection at the reservation guard, not just RUN_NOT_FOUND.
const aiTest=await connect();
try {
  await aiTest.client.queryArray({text:"BEGIN"});
  const sql=async(text:string,args:unknown[]=[]) => (await aiTest.client.queryArray({text,args})).rows[0]?.[0];
  const run=crypto.randomUUID(), consent=crypto.randomUUID(), receipt=crypto.randomUUID();
  await sql("SELECT postona_ai.initialize_controls_v2($1::uuid,$2)",[user,brand]);
  await sql("INSERT INTO postona_ai.settings_v2(user_id,brand_id,provider,enabled,social_account_id) VALUES($1::uuid,$2,'threads',true,$3)",[user,brand,account]);
  await sql(`INSERT INTO postona_ai.consents_v2(id,user_id,brand_id,provider,consent_generation,settings_version,social_account_id,credential_generation,service_started_at,terms_sha256)
    VALUES($1::uuid,$2::uuid,$3,'threads',1,1,$4,postona_threads_resv.threads_credential_generation($4),postona_ai.service_instance_v2($2::uuid),repeat('a',64))`,[consent,user,brand,account]);
  await sql(`INSERT INTO postona_ai.generation_receipts_v2(id,user_id,brand_id,slot_at,generation_run_id,mode,saved_xid)
    VALUES($1::uuid,$2::uuid,$3,now(),gen_random_uuid(),'mock',pg_current_xact_id())`,[receipt,user,brand]);
  await sql(`INSERT INTO postona_ai.runs_v2(id,user_id,brand_id,receipt_id,provider,consent_id,consent_generation,settings_version,social_account_id,credential_generation,intent_sha256,body,body_sha256,reservation_id,saved_xid)
    SELECT $1::uuid,user_id,brand_id,$2::uuid,'threads',$3::uuid,1,1,social_account_id,
      postona_threads_resv.threads_credential_generation(social_account_id),repeat('b',64),body,content_sha256,id,pg_current_xact_id()
    FROM postona_threads_resv.reservations WHERE id=$4::uuid`,[run,receipt,consent,id]);
  await sql("SET LOCAL ROLE postona_resv_worker");
  const code=await sql("SELECT postona_ai.start_v2($1::uuid,gen_random_uuid())->>'code'",[run]);
  assert.equal(code,"RESERVATION_NOT_PLANNED");
  console.log("AI start refuses manual even with a valid context PASS");
  await sql("ROLLBACK");
} finally {await aiTest.release();}
assert.equal(await state(id),"planned");
const a=await Promise.all([tick(),tick()]);

assert.equal(a[0].claimed+a[1].claimed,1);
assert.equal(await state(id),"published");
assert.equal((await tick()).claimed,0);
assert.deepEqual([containers,posts],[1,1]);
assert.equal(await state(ai),"planned");
assert.equal(await state(future),"planned");
console.log("C1 PASS");
const expiredLease=await seed();
const [expired]=await store.claimDue(THREADS_WORKER_NAME,120,1);
await query("UPDATE "+table+" SET lease_expires_at=now()-interval '1 second' WHERE id=$1::uuid",[expiredLease]);
assert.equal(await credentials.credentialFor(account,expired),null);
assert.equal((await tick()).claimed,0);
assert.equal(await state(expiredLease),"uncertain");
assert.equal(await state(ai),"planned");
const rid=await seed();
const [claim]=await store.claimDue(THREADS_WORKER_NAME,120,1);
assert.equal(claim.reservationId,rid);
assert.equal(await credentials.credentialFor(account,{...claim,leaseToken:crypto.randomUUID()}),null);
assert.equal(await credentials.credentialFor(account+"other",claim),null);
assert.equal(await credentials.credentialFor(account,{...claim,reservationId:ai}),null);
assert.equal((await query("SELECT count(*)::text FROM "+table+" WHERE ai_run_id is not null AND status='claimed'"))[0][0],"0");
await query("UPDATE "+table+" SET claimed_by='different-worker' WHERE id=$1::uuid",[rid]);
assert.equal(await credentials.credentialFor(account,claim),null);
await query("UPDATE "+table+" SET claimed_by=$2 WHERE id=$1::uuid",[rid,THREADS_WORKER_NAME]);
// Check SQL23 itself rather than relying only on the selector.
for(const [column,invalid] of [
  ["scheduled_at", "clock_timestamp()+interval '2 hours'"],
  ["bound_lifecycle_version", "bound_lifecycle_version+1"],
  ["user_id", "$2::uuid"],
] as const){
  const previous=(await query("SELECT "+column+"::text FROM "+table+" WHERE id=$1::uuid",[rid]))[0][0];
  await query("UPDATE "+table+" SET "+column+"="+invalid+" WHERE id=$1::uuid",column==="user_id"?[rid,actor]:[rid]);
  assert.equal(await credentials.credentialFor(account,claim),null,column);
  const cast=column==="scheduled_at"?"timestamptz":column==="user_id"?"uuid":"bigint";
  await query("UPDATE "+table+" SET "+column+"=$2::"+cast+" WHERE id=$1::uuid",[rid,previous]);
}
const answers=await Promise.all([credentials.credentialFor(account,claim),credentials.credentialFor(account,claim)]);
assert.equal(answers.filter(Boolean).length,1);
assert.equal(await credentials.credentialFor(account,claim),null);
await store.record(rid,claim.leaseToken,"failed_before_send",null,"TEST_STOP","simulated");
console.log("single issuance PASS");
mode="lost";
const lost=await seed();
assert.equal((await tick()).uncertain,1);
assert.equal(await state(lost),"uncertain");
assert.equal((await tick()).claimed,0);
assert.equal(posts,2);
mode="ok";
const ambiguous=await seed();
const throwing=async()=>{const db=await connect(); const original=db.client.queryArray.bind(db.client);
  return {...db,client:{queryArray(q:Parameters<typeof original>[0]){
    if(q.text.includes("postona_threads_resv.record("))throw Error("synthetic write failure");
    return original(q);
  }}};};
const bad=await createThreadsWorkerHandler({get:()=>secret},{enabled:true,connect:throwing,credentials,sender:provider,limit:1})(req());
assert.equal((await bad.json()).report.uncertain,1);
assert.equal(await state(ambiguous),"claimed");
await query("UPDATE "+table+" SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1::uuid",[ambiguous]);
assert.equal((await tick()).claimed,0);
assert.equal(await state(ambiguous),"uncertain");
assert.equal(posts,3);
const retrySafe=await seed();
const [hold]=await store.claimDue(THREADS_WORKER_NAME,120,1);
await query("UPDATE "+table+" SET bound_generation=repeat('0',64) WHERE id=$1::uuid",[retrySafe]);
assert.equal(await credentials.credentialFor(account,hold),null);
assert.equal((await store.preflight(retrySafe,hold.leaseToken)).verdict,"NOT_PUBLISHABLE");
assert.equal(await state(retrySafe),"failed");
// Force generation or validity to change between container creation and publication.
for(const event of ["interrupted","reconnect","changed"]){
  mode=event;

  const changed=await seed();
  const prior: number=containers;
  await tick();
  assert.equal(await state(changed),"failed",event);
  assert.equal((await tick()).claimed,0);
  assert.deepEqual([containers,posts],[prior+1,3],event);
  console.log("prepublish "+event+" PASS");
}
assert.equal((await query("SELECT count(*)::text FROM postona_ai.x_daily_quota_v2"))[0][0],"0");
assert.equal((await query("SELECT count(*)::text FROM postona_ai.daily_starts_v2"))[0][0],"0");
console.log("manual/AI and X quota separation PASS");

// Fresh third subject: the SQL18 service-end guard refuses an end when
// reservations or audit rows still exist. Verify the actual entitlement first.
const otherAccount=Deno.args[5], otherBrand=Deno.args[6], endedUser=Deno.args[7];
// m4 seeds one synthetic plan. Use the existing SQL10 cleanup in the disposable fixture.
assert.equal((await query("SELECT postona_ai.service_end_g5_v2($1::uuid,true)::text",[endedUser]))[0][0],"0");
assert.equal((await query("SELECT postona_ai.service_end_remains_v2($1::uuid)::text",[endedUser]))[0][0],"0");
const ended=await query("UPDATE public.service_entitlements SET status='ended',ended_at=clock_timestamp() WHERE user_id=$1::uuid AND service_key='x_autopost' RETURNING status",[endedUser]);
assert.deepEqual(ended,[["ended"]]);
assert.equal((await query("SELECT public.common_account_brand_service_state($1,'x_autopost')",[otherBrand]))[0][0],"SERVICE_NOT_ACTIVE");
const stopped=await seed("-1 minute",endedUser,otherBrand,otherAccount);
assert.equal((await tick()).published,0);
assert.notEqual(await state(stopped),"published");
assert.equal((await tick()).claimed,0);
assert.equal(posts,3);
console.log("inactive service PASS");
console.log("C3 PASS");
