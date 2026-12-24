// Independent design 39 §1. All network transports are local callbacks;
// real DB driver may connect only to the disposable Unix socket.
import assert from 'node:assert/strict';
import { Client } from 'jsr:@db/postgres@0.19.5';
import { createDbSession } from './supabase/functions/_shared/postona_autopilot/db.ts';
import {createGenerationLedgerBudget,claimCallId} from './supabase/functions/_shared/postona_autopilot/generation_ledger_db.ts';
import {createGenerationContextReader} from './supabase/functions/_shared/postona_autopilot/generation_context_db.ts';
import {createSyntheticAutopilotGenerator} from './supabase/functions/_shared/postona_autopilot/generator.ts';
import {createGenerateHandler,createSendHandler,WORKER_SECRET_HEADER} from './supabase/functions/_shared/postona_autopilot/worker_http.ts';
import {createXSender} from './supabase/functions/_shared/postona_autopilot/x_sender.ts';
import {createThreadsSender} from './supabase/functions/_shared/postona_autopilot/threads_sender.ts';
import type {PgConnect} from './supabase/functions/_shared/postona_reservations/postgres_db.ts';
import type {Claim} from './supabase/functions/_shared/postona_autopilot/contracts.ts';
const [socket,port,raw,mode]=Deno.args;
assert(/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/.test(socket!));
const fixture=JSON.parse(raw!);const user=fixture.user as string;
const key='synthetic-secret-0123456789-not-real';const theme='synthetic-private-theme-marker';const bodyX='合成の朝の散歩本文';const bodyThreads='合成の夕方の散歩本文';
const privateMarkers=[key,theme,bodyX,bodyThreads];
let connections=0;const sqlTrace:string[]=[];let lost=0;let aborts=0;
let fault='';let abortController:AbortController|undefined;
function connect(role='postgres',faultable=false):PgConnect{return async()=>{
 connections++;const client=new Client({hostname:socket,host_type:'socket',port:Number(port),database:'postgres',user:role,connection:{attempts:1}});await client.connect();let stage='';
 return {client:{queryArray:async(q)=>{
  if(faultable){sqlTrace.push(q.text);if(q.text.includes('generation_ai_reserve_v2'))stage='reserve';if(q.text.includes('generation_ai_mark_sent_v2'))stage='mark';if(q.text.includes('generation_ai_settle_v2'))stage='settle';}
  const r=await client.queryArray(q);
  if(faultable&&q.text==='COMMIT'){
    if(fault==='lost_'+stage&&lost===0){lost++;throw Error(privateMarkers.join(' '));}
    if(fault==='abort_'+stage&&aborts===0){aborts++;abortController?.abort();}
  }
  return r;
 }},release:()=>client.end()};
};}
async function query(text:string,args:unknown[]=[]){const s=await connect()();try{return (await s.client.queryArray({text,args})).rows;}finally{await s.release();}}
const val=async(text:string,args:unknown[]=[])=>{const rows=await query(text,args);assert.equal(rows.length,1);return rows[0][0];};
const snapshot=()=>val(`SELECT jsonb_build_object('claim',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),'[]') FROM postona_ai.generation_claims_v2 r WHERE user_id=$1),'runs',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),'[]') FROM postona_ai.runs_v2 r WHERE user_id=$1),'x',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),'[]') FROM postona_x_resv.reservations r WHERE user_id=$1),'t',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),'[]') FROM postona_threads_resv.reservations r WHERE user_id=$1),'ledger',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY id),'[]') FROM ai_ledger.reservations r WHERE user_id=$1),'starts',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY reservation_id),'[]') FROM postona_ai.daily_starts_v2 r WHERE user_id=$1))::text`,[user]);
// Assert the caller has the intended synthetic claim fixture and no history.
const db=createDbSession({daily:connect('h3_m2_daily'),worker:connect('h3_m2_worker')});
const claim=fixture.claim as Claim|undefined;
const feature={enabled:true,revision:'h3-strict',provider:'openai' as const,model:'gpt-6-luna',reasoningEffort:'low' as const,maxOutputTokens:1200,timeoutMs:10000,maxAttempts:2 as const,maxCostUsdPerOperation:0.5,maxInputBytes:8000,entitlements:['postona:x_autopost']};
let aiCalls=0;let sendX=0;let sendT=0;let preflight=0;const eventTrace:string[]=[];
const fakeAi=async(input:string|URL|Request,init?:RequestInit)=>{
 aiCalls++;assert.ok(JSON.stringify(JSON.parse(String(init?.body))).includes(theme),'actual private theme used in request');assert.equal(input,'https://api.openai.com/v1/responses');assert.equal(init?.method,'POST');assert.ok(init?.signal);assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+key);
 const text=JSON.stringify({posts:[{provider:'x',body:bodyX},{provider:'threads',body:bodyThreads}]});
 if(fault==='abort_transport'){aborts++;abortController?.abort();return await new Promise<Response>(()=>{});}
 if(fault==='provider_error')throw new Error(privateMarkers.join(' '));
 return Response.json({status:'completed',model:'gpt-6-luna',usage:{input_tokens:100,output_tokens:30},output:[{content:[{type:'output_text',text}]}]});
};
const generator=createSyntheticAutopilotGenerator({feature,context:createGenerationContextReader(connect('h3_m2_daily')),budgetForClaim:createGenerationLedgerBudget(connect('h3_m2_daily',true)),fakeReadEnv:()=>key,fakeFetch:fakeAi});
const env={get:()=>key+'-worker'};const gate={enabled:true,realSendEnabled:false};const request=()=>new Request('https://example.invalid/worker',{method:'POST',headers:{[WORKER_SECRET_HEADER]:env.get()}});
async function response(r:Response,status:number){assert.equal(r.status,status);const text=await r.text();for(const marker of privateMarkers)assert.ok(!text.includes(marker));return JSON.parse(text);}
if(mode==='path'){
 // Actual static-disabled entry with explicit synthetic transports and actual
 // DB, then separate send path. Never invoke Deno.serve.
 const gen=createGenerateHandler(env,{db:()=>db,generator},gate);
 const result=await response(await gen(request()),200);assert.deepEqual(result,{processed:1,errors:0});assert.equal(aiCalls,1);
 const got=await query('SELECT provider,body FROM postona_ai.runs_v2 WHERE user_id=$1 ORDER BY provider',[user]);assert.deepEqual(got,[['threads',bodyThreads],['x',bodyX]]);
 assert.equal(Number(await val('SELECT count(*) FROM ai_ledger.usage_events WHERE user_id=$1',[user])),1);
 assert.equal(Number(await val("SELECT count(*) FROM ai_ledger.reservations WHERE user_id=$1 AND application='postona' AND feature='autopilot_generation' AND provider='openai' AND status='settled'",[user])),1);
 // A generated slot is in the immediate future. Make only the test scope
 // due via the existing approved fixture adjustment; production clock unchanged.
 const clockFixture=await connect()();try{await clockFixture.client.queryArray({text:'BEGIN'});await clockFixture.client.queryArray({text:'SET LOCAL session_replication_role=replica'});for(const schema of ['postona_x_resv','postona_threads_resv'])await clockFixture.client.queryArray({text:`UPDATE ${schema}.reservations SET scheduled_at=clock_timestamp()-interval '1 minute' WHERE user_id=$1`,args:[user]});await clockFixture.client.queryArray({text:'COMMIT'});}finally{await clockFixture.release();}
 const before=await snapshot();const count=connections;
 let factoryCalls=0;const empty=createSendHandler(env,{db:()=>{factoryCalls++;return db;}},gate);await response(await empty(request()),503);assert.equal(factoryCalls,0,'missing sender does not touch actual db factory');
 const after=await snapshot();assert.equal(before,after,'missing send deps DB row snapshot');assert.equal(connections,count+1,'only observer read after refused request');assert.equal(Number(await val("SELECT count(*) FROM postona_ai.daily_starts_v2 WHERE user_id=$1 AND outcome='sent_confirmed'",[user])),0);
 const x=createXSender(async(input,init)=>{sendX++;eventTrace.push('x');assert.equal(input,'https://api.x.com/2/tweets');assert.equal(JSON.parse(String(init?.body)).text,bodyX);return Response.json({data:{id:'45678'}},{status:201});});
 const t=createThreadsSender(async(input,init)=>{const u=new URL(input);assert.equal(u.origin,'https://graph.threads.net');if(u.pathname.endsWith('/threads')){eventTrace.push('create');assert.equal(new URLSearchParams(String(init?.body)).get('text'),bodyThreads);return Response.json({id:'123456'});}if(u.pathname.endsWith('/123456')){eventTrace.push('ready');return Response.json({id:'123456',status:'FINISHED'});}if(u.pathname.endsWith('/threads_publish')){sendT++;eventTrace.push('publish');assert.equal(preflight,1);return Response.json({id:'56789'});}if(u.pathname.endsWith('/56789')){eventTrace.push('readback');throw Error(privateMarkers.join(' '));}throw Error('unexpected path');},{sleep:async()=>{}});
 const sender=createSendHandler(env,{db:()=>({...db,publishCheck:async(...args)=>{preflight++;eventTrace.push('check');return await db.publishCheck(...args);}}),simulated:()=>({x,threads:t})},gate);
 assert.deepEqual(await response(await sender(request()),200),{processed:2,errors:0});assert.equal(sendX,1);assert.equal(sendT,1);assert.ok(eventTrace.indexOf('ready')<eventTrace.indexOf('check')&&eventTrace.indexOf('check')<eventTrace.indexOf('publish'));
 assert.deepEqual(await query("SELECT provider,outcome,provider_post_id FROM postona_ai.daily_starts_v2 WHERE user_id=$1 ORDER BY provider",[user]),[['threads','sent_confirmed','56789'],['x','sent_confirmed','45678']]);
 const finished=await snapshot();assert.deepEqual(await response(await gen(request()),200),{processed:0,errors:0});assert.deepEqual(await response(await sender(request()),200),{processed:0,errors:0});assert.equal(aiCalls,1);assert.equal(sendX,1);assert.equal(sendT,1);assert.equal(await snapshot(),finished,'repeat no row changes');
 console.log('PASS actual DB: generate → shared ledger → save → disabled-without-deps 503 → X/Threads → one-way repeat');
}else{
 assert.ok(claim);assert.ok(claim.items.every(i=>i.theme===theme));fault=mode!;abortController=new AbortController();const sig=abortController.signal;
 // Real adapter transport loss after real COMMIT, no actual provider calls.
 const callId=await claimCallId(claim.claimId);assert.match(callId,/^postona-auto:[a-f0-9]{64}$/);
 let captured='';const logs:string[]=[];const orig=console.log;const oldErr=console.error;const oldWarn=console.warn;
 console.log=(...x)=>{logs.push(x.map(String).join(' '));};console.error=(...x)=>{logs.push(x.map(String).join(' '));};console.warn=(...x)=>{logs.push(x.map(String).join(' '));};
 let generated=false;
 try{const r=await generator.generate(claim,sig);assert.deepEqual(r,[{provider:'x',body:bodyX},{provider:'threads',body:bodyThreads}]);generated=true;}catch(e){captured=String(e);assert.equal(captured,'Error: GENERATION_FAILED');}finally{console.log=orig;console.error=oldErr;console.warn=oldWarn;}
 for(const marker of privateMarkers)assert.ok(![captured,...logs].join(' ').includes(marker),'redaction');
 const ledger=await query('SELECT status,request_id,attempt,user_id::text FROM ai_ledger.reservations WHERE request_id=$1',[callId]);
 const usage=await query('SELECT outcome,cost_basis FROM ai_ledger.usage_events WHERE request_id=$1',[callId]);
 if(mode==='lost_reserve'){assert.equal(generated,true);assert.equal(aiCalls,1);assert.equal(lost,1);assert.equal(sqlTrace.filter(x=>x.includes('generation_ai_reserve_v2')).length,2);assert.equal(ledger[0][0],'settled');assert.equal(usage.length,1);}
 if(mode==='lost_mark'){assert.equal(generated,false);assert.equal(aiCalls,0);assert.equal(lost,1);assert.equal(sqlTrace.filter(x=>x.includes('generation_ai_mark_sent_v2')).length,1);assert.equal(ledger[0][0],'sent');assert.equal(usage.length,0);}
 if(mode==='lost_settle'){assert.equal(generated,false);assert.equal(aiCalls,1);assert.equal(lost,1);assert.equal(ledger[0][0],'settled');assert.equal(usage.length,1);}
 if(mode==='abort_reserve'){assert.equal(generated,false);assert.equal(aiCalls,0);assert.equal(aborts,1);assert.equal(ledger[0][0],'reserved');}
 if(mode==='abort_mark'){assert.equal(generated,false);assert.equal(aiCalls,0);assert.equal(aborts,1);assert.equal(ledger[0][0],'sent');}
 if(mode==='abort_transport'||mode==='provider_error'){assert.equal(generated,false);assert.equal(aiCalls,1);assert.equal(ledger[0][0],'unknown');assert.equal(usage.length,1);}
 assert.equal(ledger.length,1);assert.equal(ledger[0][3],user);
 // Ledger stores counts/codes/opaque identifiers only, never key/body/theme.
 const stored=String(await val("SELECT coalesce(jsonb_agg(to_jsonb(e)),'[]')::text FROM ai_ledger.usage_events e WHERE request_id=$1",[callId]));for(const marker of privateMarkers)assert.ok(!stored.includes(marker));console.log('PASS real ledger adapter',mode,'aiCalls',aiCalls,'state',ledger[0][0]);
}
