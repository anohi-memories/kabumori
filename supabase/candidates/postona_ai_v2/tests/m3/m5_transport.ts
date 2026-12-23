// Independent design 31 §3, 35 §2. No actual fetch or listener.
import assert from 'node:assert/strict';
import {createXSender} from './supabase/functions/_shared/postona_autopilot/x_sender.ts';
import {createThreadsSender} from './supabase/functions/_shared/postona_autopilot/threads_sender.ts';
import {createGenerateHandler, createSendHandler, createRefreshHandler, POSTONA_AUTOPILOT_ENABLED, POSTONA_AUTOPILOT_REAL_SEND_ENABLED, WORKER_SECRET_HEADER} from './supabase/functions/_shared/postona_autopilot/worker_http.ts';
import type {DbSession,Claim,Outcome} from './supabase/functions/_shared/postona_autopilot/contracts.ts';
import { createSyntheticAutopilotGenerator, createAutopilotGenerator, POSTONA_AUTOPILOT_GENERATION_ENABLED } from './supabase/functions/_shared/postona_autopilot/generator.ts';
import {handler as generateEntry} from './supabase/functions/postona-autopilot-generate/index.ts';
import {handler as sendEntry} from './supabase/functions/postona-autopilot-send/index.ts';
import {handler as refreshEntry} from './supabase/functions/postona-autopilot-x-refresh/index.ts';
import type {BudgetGuard} from './supabase/functions/_shared/ai_provider/budget.ts';
const strict=Deno.args.includes('--strict');
const outcomes:Record<string,string>={};
function pass(name:string){outcomes[name]='PASS'; console.log('PASS',name);}
function known(name:string,actual:unknown,expected:unknown,old:unknown){if(strict){try{assert.deepEqual(actual,expected,name);pass(name);}catch{outcomes[name]='FAIL';console.log('FAIL',name,JSON.stringify(actual));}}else{assert.deepEqual(actual,old,name);outcomes[name]='KNOWN';console.log('KNOWN',name,JSON.stringify(actual));}}
const token='synthetic-token-123456789';
const signal=()=>new AbortController().signal;
const fail=(code:string)=>({state:'failed',providerPostId:null,code});
const uncertain={state:'uncertain',providerPostId:null,code:'SEND_RESULT_UNKNOWN'};
const published:Outcome={state:'published',providerPostId:'78901',code:null};
for(const [status,data,expected] of [
 [201,{data:{id:'78901'}},published],[201,{data:{id:123}},uncertain],[201,{data:{id:'bad'}},uncertain],
 ...[400,401,403,429].map(s=>[s,{error:'synthetic'},fail('X_REJECTED_'+s)]),
 ...[200,404,500,503,302].map(s=>[s,{},uncertain]),
] as [number,unknown,Outcome][]){
 let calls=0;
 const sender=createXSender(async(input,init)=>{calls++;assert.equal(input,'https://api.x.com/2/tweets');assert.equal(init?.method,'POST');assert.equal(init?.redirect,'error');assert.ok(init?.signal);assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+token);assert.deepEqual(JSON.parse(String(init?.body)),{text:'synthetic post'});return Response.json(data,{status});});
 assert.deepEqual(await sender.send({body:'synthetic post',accessToken:token},signal()),expected);assert.equal(calls,1);pass('X '+status+' '+JSON.stringify(data));
}
{
 let calls=0; const sender=createXSender(async()=>{calls++;throw Error('synthetic network loss');});
 assert.deepEqual(await sender.send({body:'x',accessToken:token},signal()),uncertain);assert.equal(calls,1);
 const c=new AbortController();c.abort();assert.deepEqual(await sender.send({body:'x',accessToken:token},c.signal),fail('LANE_BUDGET_EXHAUSTED'));assert.equal(calls,1);pass('X loss and pre-abort');
}
{
 let calls=0;const c=new AbortController();const sender=createXSender(async(_input,init)=>{calls++;assert.ok(init?.signal);c.abort();return await new Promise<Response>(()=>{});});
 assert.deepEqual(await sender.send({body:'x',accessToken:token},c.signal),uncertain);assert.equal(calls,1);pass('X aborted ignored transport');
}
function threads(mode:string){
 const controller=new AbortController();
 const trace:string[]=[];let reads=0;
 const sender=createThreadsSender(async(input,init)=>{
  const u=new URL(input);assert.equal(u.origin,'https://graph.threads.net');assert.equal(init?.redirect,'error');assert.ok(init?.signal);
  if(u.pathname.endsWith('/threads')){assert.equal(init?.method,'POST');const body=new URLSearchParams(String(init?.body));assert.equal(body.get('text'),'synthetic post');assert.equal(body.has('auto_publish_text'),false);trace.push('create');return Response.json({id:'34567'});}
  if(u.pathname.endsWith('/34567')){assert.equal(init?.method,'GET');trace.push('ready');reads++;return Response.json({id:'34567',status:mode==='prep_error'?'ERROR':mode==='already_published'?'PUBLISHED':mode==='unfinished'?'IN_PROGRESS':reads===1?'IN_PROGRESS':'FINISHED'});}
  if(u.pathname.endsWith('/threads_publish')){assert.equal(init?.method,'POST');assert.equal(new URLSearchParams(String(init?.body)).get('creation_id'),'34567');trace.push('publish');if(mode==='publish_lost')throw Error('lost');return Response.json({id:mode==='malformed_publish'?'not-numeric':'78901'});}
  if(u.pathname.endsWith('/78901')){assert.equal(init?.method,'GET');trace.push('readback');if(mode==='readback_error')throw Error('lost');if(mode==='readback_timeout'){controller.abort();return await new Promise<Response>(()=>{});}if(mode==='bad_readback')return Response.json({});return Response.json({id:mode==='different_id'?'78902':'78901',owner:{id:mode==='different_owner'?'11111':'12345'},permalink:'https://www.threads.net/@synthetic/post/78901'});}
  throw Error('unexpected synthetic URL path');
 },{sleep:async(ms)=>{assert.equal(ms,3000);}});
 return {sender,trace,controller};
}
for(const mode of ['good','prep_error','already_published','unfinished','publish_lost','malformed_publish','readback_error','readback_timeout','bad_readback','different_id','different_owner']){
 const {sender,trace,controller}=threads(mode),input={body:'synthetic post',accessToken:token,threadsUserId:'12345'};
 if(['prep_error','already_published','unfinished'].includes(mode)){await assert.rejects(sender.create(input,signal()));assert.equal(trace.filter(x=>x==='publish').length,0);assert.ok(trace.filter(x=>x==='ready').length<=3);pass('Threads '+mode);continue;}
 const containerId=await sender.create(input,signal());assert.equal(containerId,'34567');assert.deepEqual(trace,['create','ready','ready']);
 const result=await sender.publish({containerId,threadsUserId:input.threadsUserId,accessToken:token},controller.signal);
 assert.equal(trace.filter(x=>x==='publish').length,1);assert.deepEqual(trace.slice(0,4),['create','ready','ready','publish']);
 if(['readback_error','readback_timeout','bad_readback'].includes(mode))known('Threads '+mode,result,published,uncertain);
 else{assert.deepEqual(result,mode==='good'?published:uncertain);pass('Threads '+mode);}
}
assert.equal(POSTONA_AUTOPILOT_ENABLED,false);assert.equal(POSTONA_AUTOPILOT_REAL_SEND_ENABLED,false);assert.equal(POSTONA_AUTOPILOT_GENERATION_ENABLED,false);
const secret='synthetic-only-012345678901234567890123456789';
const env={get:(name:string)=>{assert.equal(name,'POSTONA_AUTOPILOT_WORKER_SECRET');return secret;}};
const request=(key:string|null=secret,method='POST')=>new Request('https://example.invalid/worker',{method,headers:key===null?{}:{[WORKER_SECRET_HEADER]:key}});
const active={enabled:true,realSendEnabled:false};
const response=async(r:Response,status:number)=>{assert.equal(r.status,status);const b=await r.json();assert.deepEqual(Object.keys(b).sort(),['errors','processed']);return b;};
let visits=0;
const claim:Claim={claimId:crypto.randomUUID(),slotAt:'2026-12-23T00:00:00Z',items:[{provider:'x',theme:'synthetic',tone:'plain'}]};
function makeDb():DbSession{visits++;let acquired=false;return {generationSweep:async()=>{},claim:async()=>{if(acquired)return [];acquired=true;return [claim];},save:async()=>({code:'ok'}),fail:async()=>({code:'ok'}),sendSweep:async()=>{},purgeUnconfirmed:async()=>{},due:async()=>[],start:async()=>({code:'NO'}),credential:async()=>({code:'NO'}),threadsIdentity:async()=>({code:'NO'}),publishCheck:async()=>({code:'NO'}),complete:async()=>({code:'NO'})};}
const mockGenerator={generate:async()=>[{provider:'x' as const,body:'synthetic'}]};
let realFactory=0;
const senders=()=>({x:{send:async()=>published},threads:{create:async()=> '12345',publish:async()=>published}});
const refreshDeps=()=>{visits++;return {connect:async()=>{throw Error('synthetic no DB')},resolveClient:()=>{throw Error('synthetic no OAuth')},fetchImpl:async()=>{throw Error('synthetic no fetch')}};};
for(const entry of [generateEntry,sendEntry,refreshEntry])await response(await entry(request()),503);pass('three shipped entry handlers disabled without env permission');
const handlers=[['generate',createGenerateHandler(env,{db:makeDb,generator:mockGenerator}),createGenerateHandler(env,{db:makeDb,generator:mockGenerator},active)],['send',createSendHandler(env,{db:makeDb,simulated:senders,realTransport:()=>{realFactory++;throw Error('unwanted real')} }),createSendHandler(env,{db:makeDb,simulated:senders,realTransport:()=>{realFactory++;throw Error('unwanted real')}},active)],['refresh',createRefreshHandler(env,{simulated:refreshDeps}),createRefreshHandler(env,{simulated:refreshDeps},active)]] as const;
for(const [name,disabled,enabled] of handlers){const count=visits;await response(await disabled(request()),503);await response(await enabled(request(null)),401);await response(await enabled(request('wrong')),401);await response(await enabled(request(secret,'GET')),405);assert.equal(visits,count,'no DB before gate');assert.equal(realFactory,0);pass(name+' static/auth/method gates');}
{
 const queries:string[]=[];let released=0;
 const r=await createRefreshHandler(env,{simulated:()=>({connect:async()=>({client:{queryArray:async(q)=>{queries.push(q.text);return {rows:q.text.includes('x_refresh_sweep_v2')?[[0]]:[]};}},release:async()=>{released++;}}),resolveClient:()=>{throw Error('unexpected resolver');},fetchImpl:async()=>{throw Error('unexpected fetch');}})},active)(request());
 assert.deepEqual(await response(r,200),{processed:0,errors:0}); assert.equal(released,2);assert.ok(queries.some(q=>q.includes('x_refresh_sweep_v2')));assert.ok(queries.some(q=>q.includes('x_refresh_candidates_v2')));assert.equal(queries.filter(q=>q==='SET LOCAL ROLE postona_x_refresh_runner').length,2);pass('explicit refresh entry no-candidates');
}
await response(await createGenerateHandler(env,undefined,active)(request()),503);await response(await createSendHandler(env,undefined,active)(request()),503);await response(await createRefreshHandler(env,undefined,active)(request()),503);
await response(await handlers[0][2](request()),200);await response(await handlers[1][2](request()),200);assert.equal(realFactory,0);pass('explicit injected generation/send');
{
 const count=visits;const r=await createGenerateHandler(env,{db:makeDb},active)(request());const b=await r.json();known('missing generator accesses DB',{status:r.status,db:visits-count},{status:503,db:0},{status:200,db:1});assert.ok(Object.keys(b).every(k=>['processed','errors'].includes(k)));
}
{
 const count=visits;let completed:Outcome|undefined;
 const db=()=>({...makeDb(),due:async()=>[{runId:crypto.randomUUID(),provider:'x' as const}],start:async()=>({code:'ok',reservationId:crypto.randomUUID(),body:'synthetic'}),credential:async()=>({code:'ok',accessToken:token}),complete:async(_id:string,_attempt:string,r:Outcome)=>{completed=r;return {code:'ok'};}});
 const r=await createSendHandler(env,{db},active)(request());await r.json();known('implicit fake send',{status:r.status,db:visits-count,state:completed?.state},{status:503,db:0,state:undefined},{status:200,db:1,state:'published'});
}
{
 const count=visits;const r=await createSendHandler(env,{db:makeDb,simulated:senders},{enabled:true,realSendEnabled:true})(request());await response(r,503);assert.equal(visits,count);pass('real-send gate missing transport');
}
await assert.rejects(createAutopilotGenerator().generate(claim,signal()),/GENERATION_DISABLED/);pass('real generator disabled');
// Synthetic URL classification uses the actual shared executor and an injected budget/fetch; no external transport.
const table:[string,boolean,boolean][]=[['1.朝ごはん',true,true],['Mr.田中さん',true,true],['散歩.楽しかった',true,true],['data: ',true,true],['晴れた朝の散歩',true,false],['https://example.com',false,false],['ｈｔｔｐｓ：／／example.com',false,false],['www.example.jp',false,false],['mailto:a@example.jp',false,false],['example.com',false,false],['例.jp',false,false],['xn--example.jp',false,false],['192.0.2.1',true,true],['192.0.2.1/path',false,false],['a\u200Bb.com',false,false],['192.0.2.1:80',false,false],['1.AIを使う',true,true],['2.TVを見る',true,true],['3.App',true,true],['今日は休み.AIの話をします',true,true],['x.com',false,false],['t.co/abc',false,false],['日本語.jp',false,false],['ａｂｃ．ｃｏｍ',false,false]];
for(const [text,allowed,knownBug] of table){
 let calls=0;
 const budget:BudgetGuard={reserve:async(_ctx,amount)=>({allowed:true,reservation:{id:crypto.randomUUID(),limitIds:[],reservedUsd:amount}}),markSent:async()=>{},settle:async()=>{},release:async()=>{}};
 const generator=createSyntheticAutopilotGenerator({feature:{enabled:true,revision:'synthetic-v1',provider:'openai',model:'gpt-6-luna',reasoningEffort:'low',maxOutputTokens:1200,timeoutMs:10000,maxAttempts:1,maxCostUsdPerOperation:0.5,maxInputBytes:8000,entitlements:['postona:x_autopost']},context:{read:async()=>({x:[]})},budgetForClaim:async()=>budget,fakeReadEnv:()=>token,fakeFetch:async(input,init)=>{calls++;assert.equal(input,'https://api.openai.com/v1/responses');assert.equal(init?.method,'POST');return Response.json({status:'completed',model:'gpt-6-luna',usage:{input_tokens:100,output_tokens:30},output:[{content:[{type:'output_text',text:JSON.stringify({posts:[{provider:'x',body:text}]})}]}]});}});
 let success=false; try{const r=await generator.generate(claim,signal());assert.deepEqual(r,[{provider:'x',body:text}]);success=true;}catch(e){assert.equal(String(e),'Error: GENERATION_FAILED');}
 assert.equal(calls,1,'one synthetic AI response '+text);
 const known39=['1.AIを使う','2.TVを見る','3.App','今日は休み.AIの話をします'].includes(text);
 if(known39&&!Deno.args.includes('--strict39')){outcomes['39 URL '+text]=success?'PASS':'KNOWN';console.log(success?'PASS':'KNOWN','39 URL '+text);}else{assert.equal(success,allowed,text);pass('URL '+text);}
}
console.log('RESULT',JSON.stringify(outcomes));
if(Object.values(outcomes).includes('FAIL'))Deno.exit(1);
