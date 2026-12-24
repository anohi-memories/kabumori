// PG17 disposable Unix socket only. No HTTP networking; provider is a synthetic function.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type { PgConnect } from "../../../supabase/functions/_shared/postona_reservations/postgres_db.ts";
import { createThreadsRefreshDb } from "../../../supabase/functions/_shared/postona_autopilot/threads_refresh_db.ts";
import { threadsRefreshLane } from "../../../supabase/functions/_shared/postona_autopilot/threads_refresh_lane.ts";
import { createDbSession } from "../../../supabase/functions/_shared/postona_autopilot/db.ts";
import { sendLane } from "../../../supabase/functions/_shared/postona_autopilot/send_lane.ts";
import { createStore } from "../../../supabase/functions/social-mobile-threads-publish/http.ts";
import { resumeThreadsAttempt, ThreadsStoreError } from "../../../supabase/functions/_shared/social/threads_manual_publish.ts";
import { mockXSender,mockThreadsSender } from "../../../supabase/functions/_shared/postona_autopilot/fakes.ts";
const [socket,port,raw]=Deno.args;
assert.match(socket,/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/);
type Person={user:string;session:string;brand:string;x:string;threads:string};
const [a,b,c,d,e,f,g,h,i,j,k,l,m,n]=JSON.parse(raw) as Person[];
const qid=()=>crypto.randomUUID();
const connect=(user:string):PgConnect=>async()=>{
  const client=new Client({hostname:socket,host_type:"socket",port:Number(port),database:"postgres",user,connection:{attempts:1}});
  await client.connect();return {client,release:()=>client.end()};
};
async function query(sql:string,args:unknown[]=[],role="postgres") {
  const s=await connect(role)();try{return (await s.client.queryArray({text:sql,args})).rows;}finally{await s.release();}
}
const cell=async(sql:string,args:unknown[]=[],role="postgres")=>(await query(sql,args,role))[0]?.[0];
async function roleQuery(role:string,sql:string,args:unknown[]=[],claims?:Person) {
  const s=await connect("postgres")();try{
    await s.client.queryArray({text:"BEGIN"});
    await s.client.queryArray({text:`SET LOCAL ROLE ${role}`});
    if(claims)await s.client.queryArray({text:"SELECT set_config('request.jwt.claims',$1,true)",args:[JSON.stringify({sub:claims.user,role:"authenticated",session_id:claims.session,is_anonymous:false})]});
    const result=(await s.client.queryArray({text:sql,args})).rows;
    await s.client.queryArray({text:"COMMIT"});return result;
  }finally{await s.release();}
}
const cases:string[]=[];const pass=(name:string)=>{cases.push(name);console.log("PASS "+name);};
const db=createDbSession({daily:connect("h3_m2_daily"),worker:connect("h3_m2_worker")});
const ref=createThreadsRefreshDb(connect("m6_threads_runner"));
const oldGeneration=await cell("SELECT postona_threads_resv.threads_credential_generation($1)",[a.threads]);
assert.match(String(oldGeneration),/^[a-f0-9]{64}$/);
const beforeCredential=await cell("SELECT expires_at::text FROM public.threads_account_credential_custody WHERE social_account_id=$1",[a.threads]);
let offset=1;
async function claim(who:Person){
  const id=qid(),runId=qid(),reservationId=qid();
  const [consentId,settingsVersion]=(await query("SELECT id,settings_version FROM postona_ai.consents_v2 WHERE user_id=$1 AND provider='threads' AND revoked_at IS NULL",[who.user]))[0];
  await query("INSERT INTO postona_ai.generation_claims_v2(id,user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at) SELECT $1,$2,$3,date_trunc('minute',clock_timestamp())-make_interval(mins=>$4::int),'claimed',$5::jsonb,statement_timestamp(),statement_timestamp()+interval '10 minutes'",[id,who.user,who.brand,offset++,JSON.stringify([{provider:"threads",runId,reservationId,consentId,settingsVersion:Number(settingsVersion)}])]);
  assert.equal((await db.save(id,[{provider:"threads",body:"synthetic morning"}])).code,"ok");return {id,runId,reservationId};
}
const before=await claim(a);
// Check the existing helper prerequisites without displaying a credential.
assert.equal(await cell("SELECT postona_ai.threads_refresh_eligible_v2($1,clock_timestamp())",[a.threads]),true);
const op=qid(); const first=await ref.begin(a.threads,op); assert.equal(first.code,"ok");if(first.code!=="ok")throw new Error("fixture begin");
assert.equal((await ref.begin(a.threads,qid())).code,"busy");
assert.equal(await cell("SELECT postona_ai.threads_access_gate_v2($1)",[a.threads]),"busy");
assert.equal(await cell("SELECT postona_threads_resv.threads_credential_generation($1)",[a.threads]),oldGeneration);
pass("one active claim; G4 generation remains available during refresh");
const during=await claim(a);assert.equal(await cell("SELECT state FROM postona_ai.generation_claims_v2 WHERE id=$1",[during.id]),"saved");
const start=await db.start(before.runId,qid());assert.equal(start.code,"CREDENTIAL_BUSY");
assert.equal(await cell("SELECT status FROM postona_threads_resv.reservations WHERE id=$1",[before.reservationId]),"planned");
assert.equal(Number(await cell("SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE reservation_id=$1",[before.reservationId])),0);
const manual=await cell("SELECT public.threads_manual_publish_authorize($1,$2,true)",[a.user,a.threads]);assert.equal(manual,"BUSY");
pass("generation saves during refresh; AI start and immediate authorization defer without records");
assert.equal(await ref.commit(op,first.lease,"synthetic-new-thread-token-0001",Date.now()+59*86400000),"committed");
assert.equal(await ref.outcome(op),"refreshed");assert.notEqual(await cell("SELECT expires_at::text FROM public.threads_account_credential_custody WHERE social_account_id=$1",[a.threads]),beforeCredential);
assert.equal(await cell("SELECT postona_threads_resv.threads_credential_generation($1)",[a.threads]),oldGeneration);
let sends=0;
const sent=await sendLane({...db,async due(limit){return (await db.due(limit)).filter(i=>i.runId===before.runId);}},mockXSender(),{...mockThreadsSender(),async publish(i,s){sends++;return await mockThreadsSender().publish(i,s);}});
assert.deepEqual(sent,{processed:1,errors:0});assert.equal(sends,1);assert.equal(await cell("SELECT status FROM postona_threads_resv.reservations WHERE id=$1",[before.reservationId]),"published");
pass("existing reservation publishes once after successful refresh without changed generation");
const bRun=await claim(b); const attempt=qid();assert.equal((await db.start(bRun.runId,attempt)).code,"ok");
assert.equal((await ref.begin(b.threads,qid())).code,"busy");
assert.equal(Number(await cell("SELECT count(*) FROM postona_ai.threads_refresh_ops_v2 WHERE social_account_id=$1",[b.threads])),0);
pass("active AI send excludes refresh with no attempt/backoff row");
const cOp=qid();const nonce=await ref.begin(c.threads,cOp);assert.equal(nonce.code,"ok");if(nonce.code!=="ok")throw new Error("fixture begin");
assert.equal(await ref.release(cOp,nonce.lease,"THREADS_REFRESH_TOKEN_INVALID"),"reauth_required");
const soon=await query("SELECT reconnect_soon FROM postona_ai.m4b_connection_v2($1,$2,'threads')",[c.user,c.brand]);assert.deepEqual(soon,[[true]]);
assert.equal(await ref.outcome(cOp),"reauth_required");
assert.equal((await ref.begin(c.threads,qid())).code,"not_due");
pass("190 marks reconnectSoon without replacement and respects 20h backoff");

// All fixture modifications below occur only in this fresh Unix-socket database.
const owner="kb_postona_rb41_owner";
const begin=async(who:Person)=>{
  const id=qid(), value=await ref.begin(who.threads,id);
  assert.equal(value.code,"ok"); if(value.code!=="ok")throw new Error("claim refused");
  return {id,lease:value.lease};
};
const fixed=new Date(Date.now()+2*3600_000).toISOString();
const eligibility=(who:Person)=>cell("SELECT postona_ai.threads_refresh_eligible_v2($1,$2::timestamptz)",[who.threads,fixed]);
await query("UPDATE public.social_accounts SET verified_at=$2::timestamptz-interval '50 days' WHERE id=$1",[d.threads,fixed],owner);
for(const [age,expiry,expected] of [
  ["24 hours","14 days",true],["24 hours","14 days 1 second",false],
  ["23 hours 59 minutes 59 seconds","10 days",false],["24 hours","0 seconds",false],
  ["24 hours","1 second",true],
] as const){
  await query("UPDATE public.threads_account_credential_custody SET recorded_at=$2::timestamptz-$3::interval,expires_at=$2::timestamptz+$4::interval WHERE social_account_id=$1",[d.threads,fixed,age,expiry],owner);
  assert.equal(await eligibility(d),expected);
}
await query("DELETE FROM public.threads_account_credential_custody WHERE social_account_id=$1",[d.threads],owner);
assert.equal(await eligibility(d),false);
pass("14 day, 24 hour, expiry and missing custody boundaries");

// A real commit followed by an artificial lost response. Transport stays in memory.
let apiCalls=0, commitCalls=0;
const loss=await threadsRefreshLane({...ref,candidates:async()=>[e.threads],async commit(...args){
  commitCalls++;assert.equal(await ref.commit(...args),"committed");throw new Error("synthetic lost reply");
}},async()=>{apiCalls++;return Response.json({access_token:"synthetic-rotated-token-0002",expires_in:59*86400});});
assert.deepEqual(loss,{processed:1,errors:0});assert.deepEqual([apiCalls,commitCalls],[1,1]);
pass("real PG commit response loss is read back, never sent again");

const stale=await begin(f);
await query("UPDATE postona_ai.threads_refresh_ops_v2 SET started_at=statement_timestamp()-interval '61 seconds',lease_expires_at=statement_timestamp()-interval '1 second' WHERE id=$1",[stale.id]);
const oldExpiry=await cell("SELECT expires_at::text FROM public.threads_account_credential_custody WHERE social_account_id=$1",[f.threads]);
assert.equal(await ref.commit(stale.id,stale.lease,"synthetic-late-replacement-0003",Date.now()+59*86400000),"lease_lost");
assert.equal(await ref.sweep(),1);assert.equal(await ref.outcome(stale.id),"uncertain");
assert.equal(await cell("SELECT expires_at::text FROM public.threads_account_credential_custody WHERE social_account_id=$1",[f.threads]),oldExpiry);
pass("late commit after 60 sec rejected; sweep records uncertain");

const reconnect=await begin(g);
const since=await cell("SELECT recorded_at::text FROM public.threads_account_credential_custody WHERE social_account_id=$1",[g.threads]);
// Models the committed generation replacement using the synthetic owner fixture.
await query("UPDATE postona_threads_binding.bindings SET oauth_state_id=gen_random_uuid() WHERE social_account_id=$1",[g.threads],owner);
assert.equal(await ref.commit(reconnect.id,reconnect.lease,"synthetic-stale-replacement-0004",Date.now()+59*86400000),"account_changed");
assert.equal(await cell("SELECT recorded_at::text FROM public.threads_account_credential_custody WHERE social_account_id=$1",[g.threads]),since);
pass("reconnected lineage prevents stale credential write");

const deletion=await begin(h);
const deletionId=(await roleQuery("service_role","SELECT public.begin_service_deletion($1::uuid,'x_autopost')->>'operation_id'",[h.user]))[0][0];
assert.match(String(deletionId),/^[a-f0-9-]{36}$/);
const deletionLease=(await roleQuery("service_role","SELECT public.claim_service_deletion($1::uuid,'x_autopost',$2::uuid)->>'lease'",[h.user,deletionId]))[0][0];
assert.match(String(deletionLease),/^[a-f0-9-]{36}$/);
async function erase(who:Person){return (await roleQuery("service_role","SELECT public.postona_ai_service_end_erase($1::uuid)->>'code'",[who.user]))[0][0];}
assert.equal(await erase(h),"CREDENTIAL_REFRESH_IN_PROGRESS");
assert.equal(await ref.commit(deletion.id,deletion.lease,"synthetic-deletion-replacement-0005",Date.now()+59*86400000),"account_changed");
assert.equal(await erase(h),"ok");assert.equal(Number(await cell("SELECT count(*) FROM postona_ai.threads_refresh_ops_v2 WHERE user_id=$1",[h.user])),0);
pass("service end waits, commit is refused after freeze, then erases operation");

// Manual reservation fixture uses the existing personal lifecycle binding.
async function manualReservation(who:Person){
  const id=qid();
  await query("INSERT INTO postona_threads_resv.reservations(id,user_id,brand_id,social_account_id,client_request_id,body,content_sha256,scheduled_at,bound_lifecycle_version) SELECT $1,$2,$3,$4,$5,'synthetic reservation',repeat('a',64),clock_timestamp()-interval '1 minute',lifecycle_version FROM public.common_accounts WHERE user_id=$2",[id,who.user,who.brand,who.threads,qid()]);
  return id;
}
const reservation=await manualReservation(i);
const hold=await connect("postgres")();
try{
  await hold.client.queryArray({text:"BEGIN"});
  const id=qid();
  const rows=(await hold.client.queryArray({text:"SELECT code FROM postona_ai.threads_refresh_begin_v2($1,$2)",args:[i.threads,id]})).rows;
  assert.deepEqual(rows,[["ok"]]);
  const claimed=await query("SELECT reservation_id FROM postona_threads_resv.claim_due('synthetic_worker',120,50)");
  assert.equal(claimed.some(row=>row[0]===reservation),false);
  assert.equal(await cell("SELECT status FROM postona_threads_resv.reservations WHERE id=$1",[reservation]),"planned");
  await hold.client.queryArray({text:"COMMIT"});
  const skip=await query("SELECT reservation_id FROM postona_threads_resv.claim_due('synthetic_worker',120,50)");
  assert.equal(skip.some(row=>row[0]===reservation),false);
  await query("UPDATE postona_ai.threads_refresh_ops_v2 SET started_at=statement_timestamp()-interval '21 hours',lease_expires_at=statement_timestamp()-interval '21 hours'+interval '60 seconds',outcome='uncertain',finished_at=clock_timestamp() WHERE id=$1",[id]);
}finally{await hold.release();}
const hold2=await connect("postgres")();
try{
  await hold2.client.queryArray({text:"BEGIN"});
  const rows=(await hold2.client.queryArray({text:"SELECT reservation_id,lease_token FROM postona_threads_resv.claim_due('synthetic_worker',120,50)"})).rows;
  assert.ok(rows.some(row=>row[0]===reservation));
  const pending=ref.begin(i.threads,qid());
  await new Promise(resolve=>setTimeout(resolve,100));
  await hold2.client.queryArray({text:"COMMIT"});
  assert.equal((await pending).code,"busy");
}finally{await hold2.release();}
pass("two concurrent sessions, manual reservation claim vs refresh in both orders");

// AI start and refresh share lifecycle + account locks; run both orders.
const ai=await claim(i);
await query("UPDATE postona_threads_resv.reservations SET status='cancelled',lease_token=NULL,lease_expires_at=NULL WHERE id=$1",[reservation]);
const hold3=await connect("postgres")();
try{
  await hold3.client.queryArray({text:"BEGIN"});
  const id=qid();
  assert.deepEqual((await hold3.client.queryArray({text:"SELECT code FROM postona_ai.threads_refresh_begin_v2($1,$2)",args:[i.threads,id]})).rows,[["ok"]]);
  const pending=db.start(ai.runId,qid());
  await new Promise(resolve=>setTimeout(resolve,100));
  await hold3.client.queryArray({text:"COMMIT"});
  assert.equal((await pending).code,"CREDENTIAL_BUSY");
  await query("UPDATE postona_ai.threads_refresh_ops_v2 SET started_at=statement_timestamp()-interval '21 hours',lease_expires_at=statement_timestamp()-interval '21 hours'+interval '60 seconds',outcome='uncertain',finished_at=clock_timestamp() WHERE id=$1",[id]);
}finally{await hold3.release();}
const hold4=await connect("postgres")();
try{
  await hold4.client.queryArray({text:"BEGIN"});
  assert.deepEqual((await hold4.client.queryArray({text:"SELECT postona_ai.start_v2($1,$2)->>'code'",args:[ai.runId,qid()]})).rows,[["ok"]]);
  const pending=ref.begin(i.threads,qid());
  await new Promise(resolve=>setTimeout(resolve,100));
  await hold4.client.queryArray({text:"COMMIT"});
  assert.equal((await pending).code,"busy");
}finally{await hold4.release();}
pass("two concurrent sessions, AI start vs refresh in both orders");
// Preflight uses the new gate even for a previously claimed row. The pinned
// pre-M3c fence still refuses regular manual publication under U8; no switch is changed.
const preflightId=await manualReservation(j);
const jRefresh=await begin(j);
const preflightLease=qid();
// Deliberately synthesize an already-claimed row to exercise defensive preflight.
await query("UPDATE postona_threads_resv.reservations SET status='claimed',lease_token=$2,lease_expires_at=statement_timestamp()+interval '2 minutes' WHERE id=$1",[preflightId,preflightLease]);
assert.equal(await cell("SELECT verdict FROM postona_threads_resv.preflight($1,$2)",[preflightId,preflightLease]),"RELEASED");
assert.equal(await cell("SELECT status FROM postona_threads_resv.reservations WHERE id=$1",[preflightId]),"planned");
assert.equal(await ref.release(jRefresh.id,jRefresh.lease,"THREADS_REFRESH_UNAVAILABLE"),"uncertain");
await query("UPDATE postona_ai.threads_refresh_ops_v2 SET started_at=statement_timestamp()-interval '21 hours',lease_expires_at=statement_timestamp()-interval '21 hours'+interval '60 seconds' WHERE id=$1",[jRefresh.id]);
await query("UPDATE postona_threads_resv.reservations SET status='cancelled' WHERE id=$1",[preflightId]);
pass("preflight live gate defensively releases already-claimed row without send");
// Immediate begin uses the existing authenticated RPC and real transaction fence.
for(const who of [j,k]){
  await query("INSERT INTO public.social_account_manual_publish_permissions(social_account_id,brand_id,granted_by) VALUES($1,$2,$3)",[who.threads,who.brand,who.user],owner);
}
const manualBegin=(who:Person)=>roleQuery("authenticated","SELECT public.begin_threads_manual_publish($1,$2,'synthetic immediate')",[who.threads,qid()],who);
const jHold=await connect("postgres")();
try{
  await jHold.client.queryArray({text:"BEGIN"});
  assert.deepEqual((await jHold.client.queryArray({text:"SELECT code FROM postona_ai.threads_refresh_begin_v2($1,$2)",args:[j.threads,qid()]})).rows,[["ok"]]);
  const pending=manualBegin(j);
  await new Promise(resolve=>setTimeout(resolve,100));
  await jHold.client.queryArray({text:"COMMIT"});
  const refused=(await pending)[0][0] as Record<string,unknown>;
  assert.equal(refused.code,"BUSY");
  assert.equal(Number(await cell("SELECT count(*) FROM public.threads_manual_publish_attempts WHERE social_account_id=$1",[j.threads])),0);
}finally{await jHold.release();}
const kHold=await connect("postgres")();
try{
  await kHold.client.queryArray({text:"BEGIN"});
  await kHold.client.queryArray({text:"SET LOCAL ROLE authenticated"});
  await kHold.client.queryArray({text:"SELECT set_config('request.jwt.claims',$1,true)",args:[JSON.stringify({sub:k.user,role:"authenticated",session_id:k.session,is_anonymous:false})]});
  const response=(await kHold.client.queryArray({text:"SELECT public.begin_threads_manual_publish($1,$2,'synthetic immediate')",args:[k.threads,qid()]})).rows[0][0] as Record<string,unknown>;
  assert.equal(response.status,"reserved");
  const pending=ref.begin(k.threads,qid());
  await new Promise(resolve=>setTimeout(resolve,100));
  await kHold.client.queryArray({text:"COMMIT"});
  assert.equal((await pending).code,"busy");
}finally{await kHold.release();}
await query("UPDATE public.threads_manual_publish_attempts SET updated_at=clock_timestamp()-interval '11 minutes' WHERE social_account_id=$1",[k.threads],owner);
const kRefresh=await begin(k);
assert.equal(await cell("SELECT public.threads_manual_publish_authorize($1,$2,true)",[k.user,k.threads]),"BUSY");
assert.equal(await ref.release(kRefresh.id,kRefresh.lease,"THREADS_REFRESH_UNAVAILABLE"),"uncertain");
pass("immediate begin vs refresh in both orders, 11 minute old attempt permits refresh; continuation authorization is busy");
// Explicitly check 20h backoff and reconnectSoon. The earlier 190 is
// attached to its own connection only (new OAuth generation must not inherit it).
const birthday=new Date(Date.now()+2*3600_000).toISOString();
for(const [age,expected] of [["19 hours 59 minutes 59 seconds",false],["20 hours",true]] as const){
  await query("UPDATE postona_ai.threads_refresh_ops_v2 SET started_at=$2::timestamptz-$3::interval,lease_expires_at=$2::timestamptz-$3::interval+interval '60 seconds' WHERE id=$1",[cOp,birthday,age]);
  assert.equal(await cell("SELECT postona_ai.threads_refresh_eligible_v2($1,$2::timestamptz)",[c.threads,birthday]),expected);
}
await query("UPDATE postona_threads_binding.bindings SET oauth_state_id=gen_random_uuid() WHERE social_account_id=$1",[c.threads],owner);
assert.equal(await cell("SELECT reconnect_soon FROM postona_ai.m4b_connection_v2($1,$2,'threads')",[c.user,c.brand]),false);
await query("UPDATE public.threads_account_credential_custody SET expires_at=statement_timestamp()+interval '7 days' WHERE social_account_id=$1",[c.threads],owner);
assert.equal(await cell("SELECT reconnect_soon FROM postona_ai.m4b_connection_v2($1,$2,'threads')",[c.user,c.brand]),true);
assert.equal(await cell("SELECT reconnect_soon FROM postona_ai.m4b_connection_v2($1,$2,'x')",[c.user,c.brand]),false);
pass("20h boundary; 190 warning scoped to generation; <=7d warning and X false");
// M3c changes the actual manual reservation fence while keeping U8 false.
async function createDueManual(who:Person) {
  const rows=await roleQuery("postona_resv_api","SELECT reservation_id,status,created FROM postona_threads_resv.create_reservation($1,$2,'synthetic manual M3c',encode(sha256(convert_to('synthetic manual M3c','UTF8')),'hex'),statement_timestamp()+interval '3 minutes')",[who.threads,qid()],who);
  assert.equal(rows[0][1],"planned");assert.equal(rows[0][2],true);
  const id=rows[0][0];
  await query("UPDATE postona_threads_resv.reservations SET scheduled_at=statement_timestamp()-interval '1 second' WHERE id=$1",[id]);
  assert.equal(await cell("SELECT publish_enabled FROM public.social_accounts WHERE id=$1",[who.threads]),false);
  return id;
}
const lid=await createDueManual(l);
const claimedL=await roleQuery("postona_resv_worker","SELECT reservation_id,lease_token FROM postona_threads_resv.claim_due('m6_proof',120,50)");
const claimL=claimedL.find(row=>row[0]===lid);assert.ok(claimL);
const preflightHolder=await connect("postgres")();
try {
  await preflightHolder.client.queryArray({text:"BEGIN"});
  await preflightHolder.client.queryArray({text:"SET LOCAL ROLE postona_resv_worker"});
  assert.deepEqual((await preflightHolder.client.queryArray({text:"SELECT verdict FROM postona_threads_resv.preflight($1,$2)",args:[lid,claimL[1]]})).rows,[["OK"]]);
  const pending=ref.begin(l.threads,qid());
  await new Promise(resolve=>setTimeout(resolve,100));
  await preflightHolder.client.queryArray({text:"COMMIT"});
  assert.equal((await pending).code,"busy");
} finally {await preflightHolder.release();}
assert.equal(await cell("SELECT status FROM postona_threads_resv.reservations WHERE id=$1",[lid]),"claimed");
assert.equal(Number(await cell("SELECT count(*) FROM postona_ai.threads_refresh_ops_v2 WHERE social_account_id=$1",[l.threads])),0);
await roleQuery("postona_resv_worker","SELECT postona_threads_resv.record($1,$2,'failed_before_send',NULL,'TEST_ONLY','simulated')",[lid,claimL[1]]);
pass("M3c real manual reservation creation and preflight OK; concurrent refresh refused");

const mid=await createDueManual(m);
const refreshHolder=await connect("postgres")();
try {
  await refreshHolder.client.queryArray({text:"BEGIN"});
  const id=qid();
  assert.deepEqual((await refreshHolder.client.queryArray({text:"SELECT code FROM postona_ai.threads_refresh_begin_v2($1,$2)",args:[m.threads,id]})).rows,[["ok"]]);
  // A real claim cannot coexist; synthesize a claimed row solely to check preflight defense concurrently.
  const rows=await roleQuery("postona_resv_worker","SELECT reservation_id FROM postona_threads_resv.claim_due('m6_proof',120,50)");
  assert.equal(rows.some(row=>row[0]===mid),false);
  const syntheticLease=qid();
  await query("UPDATE postona_threads_resv.reservations SET status='claimed',lease_token=$2,lease_expires_at=statement_timestamp()+interval '2 minutes' WHERE id=$1",[mid,syntheticLease]);
  assert.deepEqual(await roleQuery("postona_resv_worker","SELECT verdict FROM postona_threads_resv.preflight($1,$2)",[mid,syntheticLease]),[["RELEASED"]]);
  await refreshHolder.client.queryArray({text:"COMMIT"});
}finally{await refreshHolder.release();}
assert.equal(await cell("SELECT status FROM postona_threads_resv.reservations WHERE id=$1",[mid]),"planned");
pass("concurrent refresh-first rejects real manual claim; defensive preflight releases, no send");

// Exercise the existing edge store and continuation code through a local in-process RPC adapter.
// No external fetch: the store's injected fetch maps only four allowlisted RPCs to Unix-socket SQL.
const syntheticAttestation="synthetic-m6-throwaway-attestation-key-only";
await query("INSERT INTO vault.secrets(name,secret) VALUES('postona_threads_publish_attestation_v1',$1)",[syntheticAttestation],owner);
await query("INSERT INTO public.social_account_manual_publish_permissions(social_account_id,brand_id,granted_by) VALUES($1,$2,$3)",[n.threads,n.brand,n.user],owner);
const rpcMap:Record<string,{sql:string;keys:string[]}>={
 begin_threads_manual_publish:{sql:"SELECT public.begin_threads_manual_publish($1,$2,$3)",keys:["p_social_account_id","p_idempotency_key","p_text"]},
 get_threads_manual_publish_attempt:{sql:"SELECT public.get_threads_manual_publish_attempt($1)",keys:["p_attempt_id"]},
 release_threads_manual_publish_step:{sql:"SELECT public.release_threads_manual_publish_step($1,$2,$3,$4,$5)",keys:["p_attempt_id","p_step","p_issued_at","p_nonce","p_attestation"]},
 record_threads_manual_publish_result:{sql:"SELECT public.record_threads_manual_publish_result($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",keys:["p_attempt_id","p_step","p_grant","p_to_status","p_container_id","p_provider_post_id","p_permalink","p_error_code","p_issued_at","p_nonce","p_attestation"]},
};
const store=createStore({supabaseUrl:"https://local.invalid",anonKey:"synthetic-anon",attestationKey:syntheticAttestation},async(url,init)=>{
  const name=new URL(String(url)).pathname.split("/").at(-1)!;
  const rpc=rpcMap[name];assert.ok(rpc && init?.method==="POST");
  const args=JSON.parse(String(init?.body)) as Record<string,unknown>;
  return Response.json((await roleQuery("authenticated",rpc.sql,rpc.keys.map(key=>args[key]),n))[0][0]);
});
const caller={userId:n.user,bearerToken:"synthetic-bearer"};
const attemptN=await store.begin(caller,{socialAccountId:n.threads,idempotencyKey:qid(),text:"synthetic continuation"});
const releaseN=await store.release(caller,{attemptId:attemptN.attemptId,step:"create_container"});
const container="17890000000000001";
const seeded=await store.record(caller,{attemptId:attemptN.attemptId,step:"create_container",grant:releaseN.grant,result:{to:"container_created",containerId:container}});
assert.equal(seeded.status,"container_created");
await query("UPDATE public.threads_manual_publish_attempts SET updated_at=statement_timestamp()-interval '11 minutes',created_at=statement_timestamp()-interval '11 minutes' WHERE id=$1",[attemptN.attemptId],owner);
const stateBefore=await cell("SELECT to_jsonb(t)::text FROM public.threads_manual_publish_attempts t WHERE id=$1",[attemptN.attemptId]);
const refreshN=await begin(n);
let providerCalls=0;
const deps={store,fetch:async()=>{providerCalls++;throw new Error("unexpected transport");},sleep:async()=>{},now:()=>new Date()};
await assert.rejects(resumeThreadsAttempt(deps,caller,attemptN.attemptId),(error:unknown)=>error instanceof ThreadsStoreError && error.code==="BUSY");
assert.equal(providerCalls,0);
assert.equal(await cell("SELECT to_jsonb(t)::text FROM public.threads_manual_publish_attempts t WHERE id=$1",[attemptN.attemptId]),stateBefore);
assert.equal(await ref.commit(refreshN.id,refreshN.lease,"synthetic-new-continuation-token-123",Date.now()+59*86400000),"committed");
const mockCalls:string[]=[];
const media="17890000000000003";
const platformUser=await cell("SELECT platform_user_id FROM public.social_accounts WHERE id=$1",[n.threads]);
const after=await resumeThreadsAttempt({...deps,fetch:async(input,init)=>{
  const url=new URL(String(input));
  if(url.pathname.endsWith("/threads_publish")){
    assert.equal(init?.method,"POST");mockCalls.push("publish");return Response.json({id:media});
  }
  if(url.pathname.endsWith("/"+container)){
    mockCalls.push("check");return Response.json({id:container,status:"FINISHED"});
  }
  if(url.pathname.endsWith("/"+media)){
    mockCalls.push("confirm");return Response.json({id:media,owner:{id:platformUser},permalink:"https://www.threads.net/@synthetic/post/abc"});
  }
  throw new Error("unexpected mock route");
}},caller,attemptN.attemptId);
assert.deepEqual(mockCalls,["check","publish","confirm"]);assert.equal(after.status,"published");
assert.equal(after.providerPostId,media);
assert.equal(Number(await cell("SELECT count(*) FROM public.threads_manual_publish_attempts WHERE social_account_id=$1",[n.threads])),1);
pass("11 minute real attested continuation BUSY with zero transport and unchanged row; after refresh completes once through existing path");
// Working SQL scope: exact ACL, no cross-application access, no table reads.
const grants=await query("SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace='postona_ai'::regnamespace AND has_function_privilege('postona_threads_refresh_runner',p.oid,'EXECUTE') ORDER BY 1");
assert.equal(grants.length,6);
for(const table of ["postona_ai.threads_refresh_ops_v2","public.social_accounts","public.threads_account_credential_custody","postona_ai.daily_starts_v2","vault.secrets"]){
  for(const priv of ["SELECT","INSERT","UPDATE","DELETE"])assert.equal(await cell("SELECT has_table_privilege('postona_threads_refresh_runner',$1,$2)",[table,priv]),false);
}
pass("runner has only six RPCs and no direct table permissions");
console.log(JSON.stringify({state:"PASS",cases}));
