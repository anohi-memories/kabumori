// Standalone proof. No production entry override; one synthetic PG17 socket and a strict fake.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type { PgConnect } from "../../../../supabase/functions/_shared/postona_reservations/postgres_db.ts";
const [hostname, owner, user, brand, account, actor, other, x, session, departing, departingAccount] = Deno.args;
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
assert.equal(await status(unknownCode),"received");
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
for(const whole of [false,true]){
 const who=whole?departing:actor;
 const target=whole?departingAccount:other;
 const old=await scalar(row,[target]);
 const ownProvider=String(await scalar("SELECT platform_user_id FROM public.social_accounts WHERE id=$1",[target]));
 assert.equal(await scalar("SELECT count(*)::int FROM public.social_accounts WHERE id=$1 AND platform='threads'",[target]),1);
 const intentSql=whole
  ?"SELECT public.begin_common_account_deletion($1::uuid,lifecycle_version) FROM public.common_accounts WHERE user_id=$1::uuid"
  :"SELECT public.begin_service_deletion($1::uuid,'x_autopost')";
 const intent=await scalar(intentSql,[who]) as {status:string;operation_id:string};
 assert.equal(intent.status,"started");
 await assert.rejects(()=>stop(whole?"5":"6",ownProvider,issued));
 assert.equal(await scalar(row,[target])===old,true);
 assert.equal(await count(),2);
 assert.equal(await scalar("SELECT count(*)::int FROM private.account_lifecycle_operations WHERE id=$1::uuid AND user_id=$2::uuid AND status='in_progress'",[intent.operation_id,who]),1);
 // The deletion owns the account. No abort or completion is manufactured.
}
console.log("C5 PASS");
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
assert.equal(await scalar(row,[account])===renewed,true);
assert.equal(await count(),5);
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
  assert.equal(await status(key),"received");
  assert.equal(await exists(),true);
}
await updateStart("late_outcome='failed',late_reported_at=now()");
console.log("C3 PASS");
const tokenRemoved = await scalar("SELECT vault_access_token_secret_id IS NOT NULL FROM public.social_accounts WHERE id=$1",[account]);
assert.equal(tokenRemoved,true);
const access=await scalar("SELECT vault_access_token_secret_id::text FROM public.social_accounts WHERE id=$1",[account]);
assert.equal(await retry(),key);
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
console.log("C2 PASS");
console.log("C7 PASS");
