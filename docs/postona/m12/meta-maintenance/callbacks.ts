import { createMaintenanceHandler, HEADER, KEY, URL_KEY } from "../../../../supabase/functions/postona-meta-maintenance/http.ts";
import { handler as closedEntry } from "../../../../supabase/functions/postona-meta-maintenance/index.ts";
// Standalone proof. No production entry override; one synthetic PG17 socket and a strict fake.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type { PgConnect } from "../../../../supabase/functions/_shared/postona_reservations/postgres_db.ts";
const [hostname, owner, user, brand, account, actor, other, x, session, departing, departingAccount, personal] = Deno.args;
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

import { callbackStore } from "../../../../supabase/functions/threads-meta-callbacks/store.ts";
import { createGatedHandler, createHandler } from "../../../../supabase/functions/threads-meta-callbacks/http.ts";
import { signedRequest } from "../../../../supabase/tests/postona_threads_meta_callback_contract_test.ts";
const store=callbackStore(connect);

const table="postona_threads_resv.reservations";
async function seed(offset="-1 minute", subject=user, workspace=brand, target=account){
  const result=await query(`INSERT INTO ${table}(user_id,brand_id,social_account_id,client_request_id,body,content_sha256,scheduled_at,bound_lifecycle_version)
    SELECT $1::uuid,$2,$3,gen_random_uuid(),'synthetic',postona_x_resv.sha256_hex('synthetic'),clock_timestamp()+$4::interval,lifecycle_version
    FROM public.common_accounts WHERE user_id=$1::uuid RETURNING id::text`,[subject,workspace,target,offset]);
  return String(result[0][0]);
}
async function state(id:string){return (await query("SELECT status FROM "+table+" WHERE id=$1::uuid",[id]))[0][0];}


const scalar=async(text:string,args:unknown[]=[]) => (await query(text,args))[0]?.[0];
const provider=String(await scalar("SELECT platform_user_id FROM public.social_accounts WHERE id=$1",[account]));
assert(/^[1-9][0-9]{0,19}$/.test(provider));
const row="SELECT md5(to_jsonb(s)::text) FROM public.social_accounts s WHERE id=$1";
const before=await scalar(row,[account]);
const nonTarget=async()=>await scalar(`SELECT md5(concat_ws('|',
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.social_accounts a WHERE a.id<>$1),
 (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM auth.sessions s),
 (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM public.brands b),
 (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.user_id,m.brand_id) FROM public.brand_memberships m),
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.user_id) FROM public.common_accounts a),
 (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.user_id,e.service_key) FROM public.service_entitlements e),
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM auth.users a),
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.user_id) FROM postona_ai.plans_v2 a)))`,[account]);

const now=()=>Math.floor(Date.now()/1000);
const fields=(symbol:string,who=provider,when=now())=>({providerUserId:who,issuedAt:when,eventKey:symbol.repeat(64)});
const stop=(symbol:string,who=provider,when=now())=>store.markDeauthorized(account,{...fields(symbol,who,when),kind:"deauthorization"});
const erase=(symbol:string,who=provider,when=now())=>store.requestDeletion(null,who,{...fields(symbol,who,when),kind:"data_deletion_request"});
const count=()=>scalar("SELECT count(*)::int FROM postona_meta.receipts");
const exists=()=>scalar("SELECT EXISTS(SELECT FROM public.social_accounts WHERE id=$1)",[account]);
const failed=()=>scalar("SELECT connection_status='failed' AND NOT publish_enabled FROM public.social_accounts WHERE id=$1",[account]);
const lineage=()=>scalar("SELECT EXISTS(SELECT FROM postona_ai.threads_refresh_lineage_v2($1))",[account]);
const status=async(code:string)=>await store.deletionStatus(code);
const dbUser=await scalar("SELECT current_user");
assert.equal(dbUser,"postgres");
await query("SELECT pg_sleep(1.1)");
const issued=now();
const deauth={...fields("a",provider,issued),kind:"deauthorization"} as const;
const deletion={...fields("b",provider,issued),kind:"data_deletion_request"} as const;
const unknown="9999999999999999999";
assert.notEqual(provider,unknown);
const unknownCode=await erase("c",unknown);
assert.match(unknownCode,/^[0-9a-f]{32}$/);
assert.equal(await status(unknownCode),"completed");
assert.equal(await status("f".repeat(32)),null);
assert.equal(await erase("c",unknown),unknownCode);
assert.equal(await scalar(row,[account])===before,true);
assert.equal(await count(),1);
assert.equal(await scalar("SELECT count(*)::int FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','postona_resv_worker','postona_resv_api') AND has_function_privilege(oid,'postona_meta.receive(text,text,text,bigint)','EXECUTE')"),0);
assert.equal(await scalar("SELECT count(*)::int FROM pg_roles WHERE rolname='postona_meta_callback' AND has_table_privilege(oid,'postona_meta.receipts','SELECT,UPDATE,INSERT,DELETE')"),0);
const gated=createHandler({get(){throw new Error("disabled");}},()=>{throw new Error("disabled");});
assert.equal((await gated(new Request("https://example.invalid/deauthorize"))).status,503);
const noop=async()=>{throw new Error("synthetic");};
const unavailable=createGatedHandler(true,{get:()=>undefined},()=>null);
assert.equal((await unavailable(new Request("https://example.invalid/deauthorize"))).status,503);
const stale=await erase("d",provider,0);
assert.equal(await status(stale),"received");
const sameSecond=Math.floor(Number(await scalar("SELECT floor(extract(epoch FROM verified_at))::int FROM public.social_accounts WHERE id=$1",[account])));
await stop("2",provider,sameSecond);
assert.equal(await scalar(row,[account])===before,true);
await query("UPDATE postona_meta.receipts SET recorded_at=now()-interval '2161 hours' WHERE action='stop'");
assert.equal(await scalar("SELECT postona_meta.purge(1)"),1);
assert.equal(await count(),2);
assert.equal(await scalar(row,[account])===before,true);
const faulty=callbackStore(noop);
await assert.rejects(()=>faulty.markDeauthorized(account,deauth));
assert.equal(await scalar(row,[account])===before,true);

await query(`INSERT INTO postona_ai.threads_refresh_ops_v2(id,social_account_id,user_id,oauth_state_id,lifecycle_version,
    credential_recorded_at,credential_expires_at,lease_token,started_at,lease_expires_at,outcome)
  SELECT gen_random_uuid(),$1,user_id,oauth_state_id,lifecycle_version,recorded_at,expires_at,gen_random_uuid(),now(),now()+interval '60 seconds','started' FROM postona_ai.threads_refresh_lineage_v2($1)`,[account]);


// Failure inside the receipt transaction, including its connection update, returns 503.
async function syntheticRequest(){
  const synthetic="z".repeat(48);
  const encoded=await signedRequest(synthetic,{algorithm:"HMAC-SHA256",issued_at:issued,user_id:provider});
  const handler=createGatedHandler(true,{get:name=>name==="THREADS_APP_SECRET"?synthetic:"https://example.invalid/deletion"},()=>store);
  return await handler(new Request("https://example.invalid/data-deletion",{method:"POST",
    headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({signed_request:encoded})}));
}
const trap="CREATE FUNCTION public.callback_error_fixture() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'SYNTHETIC'; END$$";
await query(trap);
await query("CREATE TRIGGER fail_write BEFORE INSERT ON postona_meta.receipts FOR EACH ROW EXECUTE FUNCTION public.callback_error_fixture()");
await assert.rejects(()=>store.markDeauthorized(account,deauth));
const rejected=await syntheticRequest();
assert.equal(rejected.status,503);
assert.equal((await rejected.json()).error,"STORE_UNAVAILABLE");
assert.equal(await count(),2);
assert.equal(await scalar(row,[account])===before,true);
await query("DROP TRIGGER fail_write ON postona_meta.receipts");
await query("CREATE TRIGGER fail_second BEFORE UPDATE ON postona_meta.receipts FOR EACH ROW EXECUTE FUNCTION public.callback_error_fixture()");
assert.equal((await syntheticRequest()).status,503);
assert.equal(await count(),2);
assert.equal(await scalar(row,[account])===before,true);
await query("DROP TRIGGER fail_second ON postona_meta.receipts");
console.log("C6 PASS");

const connection=await connect();
try{
 await connection.client.queryArray({text:"BEGIN"});
 await connection.client.queryArray({text:"SELECT private.account_lifecycle_lock($1::uuid,false,true)",args:[user]});
 await assert.rejects(()=>stop("f"));
 await connection.client.queryArray({text:"ROLLBACK"});
}finally{await connection.release();}
assert.equal(await count(),2);
assert.equal(await scalar(row,[account])===before,true);

const observed=String(await scalar("SELECT platform_user_id FROM public.social_accounts WHERE id=$1",[other]));
assert.notEqual(observed,provider);
const stableOther=await scalar(row,[other]);

const invariant=await nonTarget();

const reservation=await seed();
const otherProvider=String(await scalar("SELECT platform_user_id FROM public.social_accounts WHERE id=$1",[other]));
assert.notEqual(otherProvider,provider);
assert.equal(await scalar("SELECT postona_ai.social_account_ready_v2($1,'threads',$2)",[brand,account]),true);
assert.equal(await scalar("SELECT count(*)::int FROM postona_ai.send_credential_read_v2($1::uuid,'threads',$2) WHERE access_token IS NOT NULL",[user,account]),1);
assert.equal(await scalar("SELECT count(*)::int FROM postona_ai.threads_refresh_ops_v2 WHERE social_account_id=$1 AND outcome='started'",[account]),1);

const fresh=await query("SELECT * FROM postona_threads_resv.claim_due('postona-threads-worker',120,1)");
assert.equal(fresh.length,0); // an active credential refresh
await Promise.all([store.markDeauthorized(account,deauth),store.markDeauthorized(account,deauth)]);
const once=await scalar(row,[account]);
assert.equal(await failed(),true);
await store.markDeauthorized(account,deauth);
assert.equal(await scalar(row,[account])===once,true);
assert.equal(await count(),3);
assert.equal(await lineage(),false);
assert.equal(await scalar("SELECT count(*)::int FROM public.social_account_manual_publish_permissions WHERE social_account_id=$1",[account]),0);
assert.equal(await scalar("SELECT count(*)::int FROM postona_ai.threads_refresh_begin_v2($1,gen_random_uuid()) WHERE access_token IS NOT NULL",[account]),0);
await query("UPDATE postona_ai.threads_refresh_ops_v2 SET outcome='not_rotated',finished_at=clock_timestamp() WHERE social_account_id=$1 AND outcome='started'",[account]);

assert.equal(await scalar("SELECT public.threads_manual_publish_authorize($1::uuid,$2,true)",[user,account]),"CONNECTION_NOT_VERIFIED");

assert.equal(await state(reservation),"cancelled");
assert.equal((await query("SELECT * FROM postona_threads_resv.claim_due('postona-threads-worker',120,1)")).length,0);
assert.equal(await scalar("SELECT postona_ai.social_account_ready_v2($1,'threads',$2)",[brand,account]),false);
assert.equal(await scalar("SELECT count(*)::int FROM postona_ai.send_credential_read_v2($1::uuid,'threads',$2) WHERE access_token IS NOT NULL",[user,account]),0);
assert.equal(await scalar("SELECT count(*)::int FROM postona_ai.threads_refresh_begin_v2($1,gen_random_uuid()) WHERE access_token IS NOT NULL",[account]),0);
assert.equal(await nonTarget()===invariant,true);
console.log("C1 PASS");

const busy=async()=>store.requestDeletion(account,provider,deletion);
await query("UPDATE postona_ai.threads_refresh_ops_v2 SET outcome='uncertain', outcome_code='THREADS_REFRESH_UNAVAILABLE' WHERE social_account_id=$1",[account]);
const [a,b]=await Promise.all([busy(),busy()]);
assert.equal(a,b);
assert.equal(await status(a),"received");
assert.equal(await exists(),true);
assert.equal(await count(),4);
// Reconnect the synthetic binding with a fresh verified time and proof under the account lock.
async function asOwner(text:string, args:unknown[]){
  const session=await connect();
  try {
    const q=async(text:string,args:unknown[]=[])=>await session.client.queryArray({text,args});
    await q("BEGIN");
    assert(/^[a-z][a-z0-9_]*$/.test(owner));
    await q("SET LOCAL ROLE "+owner);
    await q(text,args);
    await q("COMMIT");
  }finally{await session.release();}
}
const reconnect=`WITH connected AS (
 UPDATE public.social_accounts SET connection_status='identity_verified',last_connection_error_code=NULL,verified_at=now(),updated_at=now()
 WHERE id=$1 RETURNING id)
 UPDATE postona_threads_binding.bindings SET connect_proof=gen_random_uuid(),oauth_state_id=gen_random_uuid()
 WHERE social_account_id IN (SELECT id FROM connected)`;
await asOwner(reconnect,[account]);
const renewed=await scalar(row,[account]);
assert.equal(await scalar("SELECT postona_ai.social_account_ready_v2($1,'threads',$2)",[brand,account]),true);
await store.markDeauthorized(account,deauth);
assert.equal(await busy(),a);
assert.equal(await status(a),"received");
assert.equal(await scalar(row,[account])===renewed,true);
await stop("e",provider,issued);
assert.equal(await scalar(row,[account])===renewed,true);
assert.equal(await count(),5);
// An aged stop is purged, but re-delivery still respects the new verification time.
await query("UPDATE postona_meta.receipts SET recorded_at=now()-interval '91 days' WHERE action='stop' AND event_hash=repeat('a',64)");
assert.equal(await scalar("SELECT postona_meta.purge(1)"),1);
await store.markDeauthorized(account,deauth);
assert.equal(await scalar(row,[account])===renewed,true);
assert.equal(await scalar("SELECT completed FROM postona_meta.retry_pending(1)"),0);
assert.equal(await scalar(row,[account])===renewed,true);
console.log("C4 PASS");
await query("UPDATE postona_ai.threads_refresh_ops_v2 SET outcome='not_rotated',outcome_code=null WHERE social_account_id=$1",[account]);
await query("SELECT pg_sleep(1.1)");
const attempt=await scalar(`INSERT INTO public.threads_manual_publish_attempts
 (social_account_id,brand_id,requested_by,idempotency_key,post_text,text_sha256,status,container_id)
 VALUES($1,$2,$3::uuid,gen_random_uuid(),'synthetic',repeat('a',64),'publishing','123456') RETURNING id::text`,[account,brand,user]);
const next={...fields("1"),kind:"data_deletion_request"} as const;
const retry=()=>store.requestDeletion(account,provider,next);
const key=await retry();
assert.notEqual(key,a);
assert.equal(await status(key),"received");
assert.equal(await exists(),true);
await query("UPDATE public.threads_manual_publish_attempts SET status='uncertain',error_code='STEP_INTERRUPTED' WHERE id=$1::uuid",[attempt]);
assert.equal(await retry(),key);
assert.equal(await status(key),"received");
assert.equal(await exists(),true);
await query("UPDATE public.threads_manual_publish_attempts SET status='failed' WHERE id=$1::uuid",[attempt]);
const held=await seed();
await query("UPDATE "+table+" SET status='uncertain',outcome_code='LEASE_EXPIRED' WHERE id=$1::uuid",[held]);
assert.equal(await retry(),key);
assert.equal(await status(key),"received");
assert.equal(await exists(),true);
await query("UPDATE "+table+" SET status='failed' WHERE id=$1::uuid",[held]);
// An AI start can outlive its queue row. Wait for a conclusive late result.
await query(`INSERT INTO postona_ai.daily_starts_v2
 (reservation_id,provider,ai_run_id,user_id,brand_id,social_account_id,attempt_token,stop_epoch_all,
  stop_epoch_provider,consent_id,consent_generation,credential_generation,started_xid,started_at,lease_expires_at,outcome)
 VALUES(gen_random_uuid(),'threads',gen_random_uuid(),$1::uuid,$2,$3,gen_random_uuid(),1,1,gen_random_uuid(),1,
  repeat('a',64),pg_current_xact_id(),now(),now()+interval '90 seconds','started')`,[user,brand,account]);
const updateStart = (set:string) => query("UPDATE postona_ai.daily_starts_v2 SET "+set+" WHERE social_account_id=$1",[account]);
for (const phase of ["started","unknown","uncertain"]) {
  if (phase==="unknown") await updateStart("outcome='unknown',completed_at=now()");
  if (phase==="uncertain") await updateStart("late_outcome='uncertain',late_reported_at=now()");
  assert.equal(await retry(),key);
  assert.equal(await scalar("SELECT completed FROM postona_meta.retry_pending(50)"),0);
  assert.equal(await status(key),"received");
  assert.equal(await exists(),true);
}
await updateStart("late_outcome='failed',late_reported_at=now()");

const tokenRemoved = await scalar("SELECT vault_access_token_secret_id IS NOT NULL FROM public.social_accounts WHERE id=$1",[account]);
assert.equal(tokenRemoved,true);
const access=await scalar("SELECT vault_access_token_secret_id::text FROM public.social_accounts WHERE id=$1",[account]);
// The original request was accepted 100 days ago. No expiry while pending.
await query("UPDATE postona_meta.receipts SET last_checked_at=null,recorded_at=now()-interval '100 days' WHERE code=$1::uuid",[key]);
assert.equal(await scalar("SELECT postona_meta.purge(50)"),0);
assert.equal(await status(key),"received");
assert.equal(await scalar("SELECT completed FROM postona_meta.retry_pending(1)"),1);
assert.equal(await scalar("SELECT completed_at>recorded_at+interval '99 days' FROM postona_meta.receipts WHERE code=$1::uuid",[key]),true);
assert.equal(await status(key),"completed");
assert.equal(await exists(),false);
assert.equal(await scalar("SELECT count(*)::int FROM vault.secrets WHERE id=$1::uuid",[access]),0);
assert.equal(await scalar("SELECT count(*)::int FROM postona_threads_binding.bindings WHERE social_account_id=$1",[account]),0);
assert.equal(await scalar("SELECT count(*)::int FROM public.social_account_oauth_states WHERE social_account_id=$1",[account]),0);
assert.equal(await scalar("SELECT count(*)::int FROM public.threads_account_credential_custody WHERE social_account_id=$1",[account]),0);
assert.equal(await scalar("SELECT count(*)::int FROM public.social_accounts WHERE id=$1 AND platform='x'",[x]),1);
assert.equal(await scalar("SELECT count(*)::int FROM public.social_accounts WHERE id=$1 AND platform='threads' AND connection_status='identity_verified'",[other]),1);
assert.equal(await nonTarget()===invariant,true);
assert.equal(await retry(),key);
assert.equal(await status(key),"completed");
assert.equal(await count(),6);
assert.equal(await scalar("SELECT count(*)::int FROM postona_meta.receipts r WHERE strpos(to_jsonb(r)::text,$1)>0",[provider]),0);
console.log("C3 PASS");
console.log("C2 PASS");
console.log("C7 PASS");

// Terminal requests have their own clocks. A repeated request cannot extend its window.
// statement_timestamp() is fixed throughout this command, including the purge call.
await query(`DO $$ DECLARE removed integer; BEGIN
  INSERT INTO postona_meta.receipts(action,event_hash,subject_hash,recorded_at,state,completed_at)
    VALUES ('stop',repeat('3',64),repeat('3',64),statement_timestamp()-interval '2160 hours','received',null),
           ('erase',repeat('3',64),repeat('3',64),statement_timestamp()-interval '2400 hours','completed',statement_timestamp()-interval '2160 hours'),
           ('erase',repeat('4',64),repeat('4',64),statement_timestamp()-interval '5000 hours','received',null),
           ('erase',repeat('5',64),repeat('5',64),statement_timestamp()-interval '2400 hours','completed',statement_timestamp()-interval '2160 hours'+interval '1 microsecond');
  removed:=postona_meta.purge(5);
  IF removed<>2 OR EXISTS(SELECT FROM postona_meta.receipts WHERE event_hash=repeat('3',64))
     OR (SELECT count(*) FROM postona_meta.receipts WHERE event_hash IN (repeat('4',64),repeat('5',64)))<>2
  THEN RAISE EXCEPTION 'META_BOUNDARY'; END IF;
  DELETE FROM postona_meta.receipts WHERE event_hash IN (repeat('4',64),repeat('5',64));
END $$`);
const summary=()=>scalar("SELECT pending::int FROM postona_meta.pending_summary()");
assert.equal(await summary(),2);
assert.equal(await scalar("SELECT oldest IS NOT NULL FROM postona_meta.pending_summary()"),true);
for(const role of ["postona_resv_worker","postona_meta_callback","anon","authenticated","service_role"]){
  assert.equal(await scalar("SELECT has_function_privilege($1::name,'postona_meta.purge(integer)','execute')",[role]),false);
}
assert.equal(await scalar("SELECT has_table_privilege('postona_meta_maintenance','postona_meta.receipts','SELECT')"),false);
assert.equal(await scalar("SELECT has_function_privilege('postona_meta_maintenance','postona_meta.retry_pending(integer)','execute')"),true);
await assert.rejects(()=>scalar("SELECT postona_meta.retry_pending(51)"));
await assert.rejects(()=>scalar("SELECT postona_meta.purge(501)"));
await assert.rejects(()=>scalar("SELECT postona_meta.purge(null)"));
const purge=(n:number)=>scalar("SELECT postona_meta.purge($1::int)",[n]);
const age=(hours:number)=>query("UPDATE postona_meta.receipts SET completed_at=clock_timestamp()-$1::int*interval '1 hour' WHERE code=$2::uuid",[hours,key]);
// Under the role itself, never through the ordinary worker.
await query(`DO $$ BEGIN
 SET LOCAL ROLE postona_meta_maintenance;
 IF postona_meta.purge(1)<>0 OR (SELECT pending FROM postona_meta.pending_summary())<>2
 THEN RAISE EXCEPTION 'META_MAINTENANCE'; END IF;
 RESET ROLE;
END $$`);
await age(89*24);
const completionTime=()=>scalar("SELECT completed_at::text FROM postona_meta.receipts WHERE code=$1::uuid",[key]);
const retainedSince=await completionTime();
await retry();
assert.equal(await completionTime(),retainedSince);
assert.equal(await purge(10),0);
assert.equal(await status(key),"completed");
await age(90*24+1);
assert.equal(await purge(1),1);
assert.equal(await status(key),null);
assert.equal(await purge(1),0);
// A fresh receipt after manual removal, plus the old unresolved ones.
const absent=await erase("9",provider);
assert.equal(await status(absent),"completed");
assert.equal(await scalar("SELECT completed FROM postona_meta.retry_pending(50)"),2);
assert.equal(await summary(),0);
assert.equal(await scalar("SELECT oldest IS NULL FROM postona_meta.pending_summary()"),true);
assert.equal(await scalar("SELECT completed FROM postona_meta.retry_pending(5)"),0);
await query("UPDATE postona_meta.receipts SET recorded_at=clock_timestamp()-interval '2161 hours' WHERE action='stop'");
assert.equal(await purge(1),1);
assert.equal(await purge(1),1);
assert.equal(await purge(1),0);
assert.equal(await status(unknownCode),"completed");
// A second fresh deletion yields its own code and the same absence response.
const absentAgain=await erase("8",provider);
assert.notEqual(absentAgain,absent);
assert.equal(await status(absentAgain),"completed");
console.log("C8 PASS");

// Empty and invalid confirmation numbers must never echo input, even with an unavailable driver.
const statusRoute=createGatedHandler(true,{get:()=>undefined},()=>store);
async function receiptPage(code:string){
 const response=await statusRoute(new Request("https://example.invalid/deletion-status?code="+code));
 assert.equal(response.status,200);
 assert.equal(response.headers.get("cache-control"),"no-store");
 assert.equal(response.headers.get("referrer-policy"),"no-referrer");
 const page=await response.text();
 assert.equal(page.includes(code),false);
 return page;
}
assert.equal(await receiptPage("%3Csynthetic%3E"),await receiptPage("f".repeat(32)));
assert.match(await receiptPage(unknownCode),/Completed/u);
const personalProvider=String(await scalar("SELECT platform_user_id FROM public.social_accounts WHERE id=$1",[personal]));
assert.match(personalProvider,/^[1-9][0-9]{0,19}$/);
// A writer lock while the subject is absent forces a fresh retry; the actual rebind race follows.
const racing=await connect();
try{
  await racing.client.queryArray({text:"BEGIN"});
  await racing.client.queryArray({text:"LOCK TABLE public.social_accounts IN ROW EXCLUSIVE MODE"});
  await assert.rejects(()=>erase("7",unknown));
  await racing.client.queryArray({text:"ROLLBACK"});
}finally{await racing.release();}
const blocked=String(await scalar("SELECT replace(code::text,'-','') FROM postona_meta.receipts WHERE event_hash=repeat('7',64)"));
assert.equal(await status(blocked),"received");
assert.equal(await scalar("SELECT completed FROM postona_meta.retry_pending(1)"),1);
assert.equal(await status(blocked),"completed");

// Same JSON fields whether a current binding exists or not.
const metaStub="m".repeat(48);
const tester=createGatedHandler(true,{get:n=>n==="THREADS_APP_SECRET"?metaStub:"https://example.invalid/deletion-status"},()=>store);
const typed=async(subject:string)=>{
 const payload=await signedRequest(metaStub,{algorithm:"HMAC-SHA256",issued_at:0,user_id:subject});
 const res=await tester(new Request("https://example.invalid/data-deletion",{method:"POST",
  headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({signed_request:payload})}));
 assert.equal(res.status,200);
 const msg=await res.json();
 assert.deepEqual(Object.keys(msg).sort(),["confirmation_code","url"]);
 assert.match(msg.confirmation_code,/^[0-9a-f]{32}$/);
 assert.equal(msg.url,"https://example.invalid/deletion-status?code="+msg.confirmation_code);
 return msg.confirmation_code;
};
assert.equal(await status(await typed(unknown)),"completed");
const fakeKey="local-proof".repeat(4);
const env32={get:(name:string)=>name===KEY?fakeKey:name===URL_KEY?"socket-fixture":undefined};
const request32=(method="POST",value=fakeKey)=>new Request("https://example.invalid/",{method,headers:{[HEADER]:value}});
const handle32=(db:PgConnect)=>createMaintenanceHandler(env32,()=>db,true);
const run32=async(db:PgConnect=connect,expected=200)=>{
  const response=await handle32(db)(request32());
  assert.equal(response.status,expected);
  return await response.json();
};
const signedPersonal=await typed(personalProvider);
assert.equal(await status(signedPersonal),"received");
const personalSecond=await scalar("SELECT floor(extract(epoch FROM verified_at))::int FROM public.social_accounts WHERE id=$1",[personal]);
assert.equal(typeof personalSecond,"number");
const selfCode=await erase("4",personalProvider,Number(personalSecond));
assert.equal(await status(selfCode),"received");
assert.match(await receiptPage(selfCode),/Request received/u);
// A new session updating a real binding keeps the old code pending across commit.
const concurrent=await connect();
try{
  const q=(text:string,args:unknown[]=[])=>concurrent.client.queryArray({text,args});
  await q("BEGIN");
  await q("SET LOCAL ROLE "+owner);
  await q(reconnect,[personal]);
  const newRow=(await q(row,[personal])).rows[0][0];
  await assert.rejects(()=>scalar("SELECT postona_meta.resume($1::uuid)",[selfCode]));
  assert.equal(await status(selfCode),"received");
  await q("COMMIT");
  const retained=await run32();
  assert.equal(typeof retained.oldest,"string");
  assert.deepEqual(retained,{completed:0,pending:2,failed:0,purged:0,unresolved:2,oldest:retained.oldest});
  assert.equal(await status(selfCode),"received");
  assert.equal(await scalar(row,[personal])===newRow,true);
}finally{await concurrent.release();}
// Closed public gate: use the same locked removal tail as self-disconnect.
const selfRemoval=await scalar(`SELECT postona_meta.disconnect_locked(postona_meta.lock_subject(
  encode(sha256(convert_to('threads:'||$1,'UTF8')),'hex')))->>'local_credentials'`,[personalProvider]);
assert.equal(selfRemoval,"removed");
assert.deepEqual(await run32(),{completed:2,pending:0,failed:0,unresolved:0,oldest:null,purged:0});
assert.equal(await status(signedPersonal),"completed");
assert.equal(await status(selfCode),"completed");
assert.equal(await receiptPage(selfCode),await receiptPage(unknownCode));
assert.equal(await scalar("SELECT EXISTS(SELECT FROM public.social_accounts WHERE id=$1)",[personal]),false);
console.log("D2 PASS");
const baseline=Number(await count());
for(const whole of [false,true]){
 const who=whole?departing:actor;
 const target=whole?departingAccount:other;
 const old=await scalar(row,[target]);
 const ownProvider=String(await scalar("SELECT platform_user_id FROM public.social_accounts WHERE id=$1",[target]));
 assert.equal(await scalar("SELECT count(*)::int FROM public.social_accounts WHERE id=$1 AND platform='threads'",[target]),1);
 const pendingCode=await erase(whole?"5":"6",ownProvider,0);
 assert.equal(await status(pendingCode),"received");
 const intentSql=whole
  ?"SELECT public.begin_common_account_deletion($1::uuid,lifecycle_version) FROM public.common_accounts WHERE user_id=$1::uuid"
  :"SELECT public.begin_service_deletion($1::uuid,'x_autopost')";
 const intent=await scalar(intentSql,[who]) as {status:string;operation_id:string};
 assert.equal(intent.status,"started");
 await assert.rejects(()=>stop(whole?"5":"6",ownProvider,issued));
 assert.equal(await scalar(row,[target])===old,true);
 assert.equal(await count(),baseline+1);
 assert.equal(await scalar("SELECT count(*)::int FROM private.account_lifecycle_operations WHERE id=$1::uuid AND user_id=$2::uuid AND status='in_progress'",[intent.operation_id,who]),1);
 // Finish the local Threads step through the existing lease; never fabricate a
 // provider success or an account termination.
 let parent:null|string=null, parentLease:null|string=null;
 if (whole){
   parent=intent.operation_id;
   parentLease=(await scalar("SELECT public.claim_common_account_deletion($1::uuid,$2::uuid)->>'lease'",[who,parent])) as string;
 }
 const child=whole?await scalar("SELECT public.begin_service_deletion($1::uuid,'x_autopost')->>'operation_id'",[who]):intent.operation_id;
 const lease=await scalar("SELECT public.claim_service_deletion($1::uuid,'x_autopost',$2::uuid,$3::uuid,$4::uuid)->>'lease'",[who,child,parent,parentLease]);
 assert.ok(lease);
 await scalar("SELECT public.acknowledge_owned_remote_unverified($1::uuid,'x_autopost',$2::uuid,$3::uuid,ARRAY['threads']::text[])",[who,child,lease]);
 const cleanup=await scalar("SELECT public.cleanup_threads_provider_footprint($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)->>'outcome'",[who,child,lease,parent,parentLease]);
 assert.equal(cleanup,"local_removed_remote_unverified");
 assert.equal(await scalar("SELECT count(*)::int FROM public.social_accounts WHERE id=$1",[target]),0);
 assert.equal(await status(pendingCode),"received");
 assert.equal(await scalar("SELECT postona_meta.resume($1::uuid)",[pendingCode]),"completed");
 await query("UPDATE postona_meta.receipts SET completed_at=now()-interval '2161 hours' WHERE code=$1::uuid",[pendingCode]);
 assert.equal(await scalar("SELECT postona_meta.purge(1)"),1);
 assert.equal(await status(pendingCode),null);
 assert.equal(await count(),baseline);
}
console.log("C5 PASS");
console.log("C9 PASS");

const batch32=async(n:number)=>(await query("SELECT completed,pending,failed FROM postona_meta.retry_pending($1)",[n]))[0];
const receipts="postona_meta.receipts";
const seed32=async(action:"stop"|"erase",size:number)=> {
  await query(`INSERT INTO postona_meta.receipts(action,event_hash,subject_hash,recorded_at)
    SELECT $1::text,encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'),repeat('0',64),
      clock_timestamp()-CASE WHEN $1::text='stop' THEN interval '91 days' ELSE interval '0 days' END
    FROM generate_series(1,$2::int)`,[action,size]);
};
assert.equal(await summary(),0);
await query(`INSERT INTO postona_meta.receipts(action,event_hash,subject_hash,recorded_at)
 VALUES ('erase',repeat('0',64),repeat('0',64),clock_timestamp()-interval '104 days'),
        ('erase',repeat('1',64),repeat('0',64),clock_timestamp());
CREATE FUNCTION postona_meta.proof_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.event_hash=repeat('0',64) AND NEW.state='completed' THEN
   IF current_setting('proof.cancel',true)='on' THEN
     RAISE EXCEPTION 'fixture cancel' USING ERRCODE='57014';
   END IF;
   RAISE EXCEPTION 'META_OWNER';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER proof_failure AFTER UPDATE OF state ON postona_meta.receipts
 FOR EACH ROW EXECUTE FUNCTION postona_meta.proof_failure();`);
const brokenRow=()=>query("SELECT state,completed_at IS NULL,last_checked_at IS NOT NULL FROM postona_meta.receipts WHERE event_hash=repeat('0',64) AND action='erase'");
assert.deepEqual(await batch32(1),[0,0,1]);
assert.deepEqual(await brokenRow(),[["received",true,true]]);
assert.deepEqual(await batch32(1),[1,0,0]);
await query("UPDATE postona_meta.receipts SET last_checked_at=NULL WHERE state='received' AND action='erase'");
await seed32("erase",50);
assert.deepEqual(await batch32(50),[49,0,1]);
assert.deepEqual(await batch32(1),[1,0,0]);
assert.deepEqual(await brokenRow(),[["received",true,true]]);
assert.equal(await summary(),1);
await query(`DO $$ BEGIN
 BEGIN
  SET LOCAL proof.cancel='on';
  PERFORM postona_meta.retry_pending(1);
  RAISE EXCEPTION 'cancel swallowed';
 EXCEPTION WHEN query_canceled THEN NULL;
 END;
END $$`);
console.log("D1 PASS");
const snapshot32=()=>scalar("SELECT md5(jsonb_agg(to_jsonb(r) ORDER BY code)::text) FROM postona_meta.receipts r");
await seed32("stop",1);
const snapshotBefore=await snapshot32();
let connectionFailures32=0;
const down32:PgConnect=()=>{connectionFailures32++;return Promise.reject(new Error("synthetic"));};
const guarded=createMaintenanceHandler(env32,()=>down32,true);
for(const [call,req,expected] of [
 [closedEntry,request32(),503],[guarded,request32("GET"),405],[guarded,request32("POST","wrong"),401],
 [createMaintenanceHandler({get:()=>undefined},()=>down32,true),request32(),503],
 [createMaintenanceHandler({get:n=>n===KEY?fakeKey:undefined},()=>down32,true),request32(),503],
] as const){
  const res=await call(req);assert.equal(res.status,expected);assert.deepEqual(await res.json(),{});
}
assert.equal(connectionFailures32,0);
assert.deepEqual(await run32(down32,503),{});
assert.equal(connectionFailures32,3);
assert.equal(await snapshot32(),snapshotBefore);
console.log("D3 PASS");
const oldest32=await scalar("SELECT min(recorded_at) FROM postona_meta.receipts WHERE action='erase' AND state='received'");
assert(oldest32 instanceof Date);
assert.deepEqual(await run32(connect,503),{completed:0,pending:0,failed:1,purged:1,unresolved:1,oldest:oldest32.toISOString()});
assert.deepEqual(await brokenRow(),[["received",true,true]]);
await query("DROP TRIGGER proof_failure ON postona_meta.receipts");
await query("DROP FUNCTION postona_meta.proof_failure()");
await seed32("stop",1);
let calls32=0;
const failAt=(n:number):PgConnect=>()=>++calls32===n?Promise.reject(new Error("synthetic")):connect();
assert.deepEqual(await run32(failAt(1),503),{purged:1,unresolved:1,oldest:oldest32.toISOString()});
calls32=0;
await seed32("stop",1);
assert.deepEqual(await run32(failAt(2),503),{completed:1,pending:0,failed:0,unresolved:0,oldest:null});
assert.equal(await scalar("SELECT postona_meta.purge(500)"),1);
await seed32("stop",1);
await seed32("erase",1);
await query(`CREATE FUNCTION postona_meta.proof_purge() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN RAISE EXCEPTION 'fixture only'; END $$;
 CREATE TRIGGER proof_purge BEFORE DELETE ON postona_meta.receipts FOR EACH ROW EXECUTE FUNCTION postona_meta.proof_purge();`);
assert.deepEqual(await run32(connect,503),{completed:1,pending:0,failed:0,unresolved:0,oldest:null});
await query("DROP TRIGGER proof_purge ON postona_meta.receipts");
await query("DROP FUNCTION postona_meta.proof_purge()");
assert.deepEqual(await run32(),{completed:0,pending:0,failed:0,purged:1,unresolved:0,oldest:null});
await seed32("erase",51);
await seed32("stop",501);
const counts32={completed:50,pending:0,failed:0,purged:500};
const limited=await run32();
assert.equal(typeof limited.oldest,"string");
assert.deepEqual(limited,{...counts32,unresolved:1,oldest:limited.oldest});
await seed32("erase",99);
await seed32("stop",999);
const parallel32=await Promise.all([run32(),run32()]);
for(const result of parallel32){
  assert.deepEqual(result,{...counts32,unresolved:result.unresolved,oldest:result.oldest});
}
assert.equal(await summary(),0);
assert.equal(await scalar("SELECT count(*)::int FROM postona_meta.receipts WHERE action='stop' AND recorded_at<=now()-interval '2160 hours'"),0);
assert.deepEqual(await run32(),{completed:0,pending:0,failed:0,purged:0,unresolved:0,oldest:null});
console.log("D4 PASS");
// Exactly three executable application routines, including no send/receive capability.
const maintenance="postona_meta_maintenance";
for(const access of ["SELECT","INSERT","UPDATE","DELETE","TRUNCATE","TRIGGER","REFERENCES"]){
  assert.equal(await scalar("SELECT has_table_privilege($1::name,$2::text,$3::text)",[maintenance,receipts,access]),false);
}
assert.equal(await scalar("SELECT has_function_privilege('postona_meta_maintenance','postona_meta.receive(text,text,text,bigint)','execute')"),false);
assert.deepEqual(await query(`SELECT n.nspname||'.'||p.proname FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid
 WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND has_schema_privilege($1::name,n.oid,'USAGE')
 AND has_function_privilege($1::name,p.oid,'execute') AND (n.nspname LIKE 'postona%' OR p.prosecdef OR p.proname ~ '(publish|dispatch|send)')
 ORDER BY 1`,[maintenance]),[["postona_meta.pending_summary"],["postona_meta.purge"],["postona_meta.retry_pending"]]);
console.log("D5 PASS");
