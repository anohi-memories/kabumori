// Design 26 §3.3 and 29 §1.2/1.4, synthetic transport only.
import assert from 'node:assert/strict';
import {generationLane} from './supabase/functions/_shared/postona_autopilot/generation_lane.ts';
import {sendLane} from './supabase/functions/_shared/postona_autopilot/send_lane.ts';
import {boundedConnect} from './supabase/functions/_shared/postona_autopilot/db_connection.ts';
import {tick} from './supabase/functions/_shared/postona_autopilot/tick.ts';
import type {DbSession, Body, Outcome, Claim} from './supabase/functions/_shared/postona_autopilot/contracts.ts';
const claimed: Claim={claimId:crypto.randomUUID(),slotAt:'2026-12-23T00:00:00Z',items:[{provider:'x',theme:'synthetic',tone:'plain'}]};
const body: Body[]=[{provider:'x',body:'synthetic'}];
const published: Outcome={state:'published',providerPostId:'12345',code:null};
const never=()=>new Promise<never>(()=>{});
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
function traceDb(events:string[],overrides:Partial<DbSession>={}):DbSession{
 let sent=false;
 return {generationSweep:async()=>{events.push('generation_sweep');},claim:async()=>{if(sent)return [];sent=true;events.push('claim');return [claimed];},save:async()=>{events.push('save');return {code:'ok'};},fail:async()=>{events.push('fail');return {code:'ok'};},sendSweep:async()=>{events.push('send_sweep');},purgeUnconfirmed:async()=>{events.push('purge');},due:async()=>[{runId:'synthetic',provider:'x'}],start:async()=>{events.push('start');return {code:'ok',reservationId:'synthetic',body:'synthetic'};},credential:async()=>{events.push('credential');return {code:'ok',accessToken:'synthetic-only'};},threadsIdentity:async()=>{events.push('identity');return {code:'ok',threadsUserId:'123'};},publishCheck:async()=>{events.push('publish_check');return {code:'ok'};},complete:async()=>{events.push('complete');return {code:'ok'};},...overrides};
}
const count=(events:string[],event:string,n:number)=>assert.equal(events.filter(e=>e===event).length,n,event);
for(const scenario of ['start_lost','credential_lost','complete_lost','threads_stop'] as const){
 const e:string[]=[];let attempts=0;
 const db=traceDb(e);
 if(scenario==='start_lost')db.start=async()=>{e.push('start');throw new Error('lost');};
 if(scenario==='credential_lost')db.credential=async()=>{e.push('credential');throw new Error('lost');};
 if(scenario==='complete_lost')db.complete=async(_id,_attempt,outcome)=>{e.push('complete');assert.deepEqual(outcome,published);if(++attempts<3)throw new Error('lost');return {code:'ok'};};
 if(scenario==='threads_stop'){db.due=async()=>[{runId:'synthetic',provider:'threads'}];db.publishCheck=async()=>{e.push('publish_check');return {code:'STOPPED_AFTER_START'};};db.complete=async(_id,_attempt,outcome)=>{e.push('complete');assert.equal(outcome.state,'failed');assert.equal(outcome.code,'STOPPED_AFTER_START');return {code:'ok'};};}
 await sendLane(db,{send:async()=>{e.push('send');return published;}},{create:async()=>{e.push('draft');return 'draft';},publish:async()=>{e.push('publish');return published;}});
 count(e,'start',1);count(e,'credential',scenario==='start_lost'?0:1);count(e,'send',scenario==='complete_lost'?1:0);count(e,'complete',scenario==='complete_lost'?3:scenario==='threads_stop'?1:0);count(e,'publish',0);
 if(scenario==='threads_stop')assert.ok(e.indexOf('draft')<e.indexOf('publish_check')&&e.indexOf('publish_check')<e.indexOf('complete'));
 console.log('PASS '+scenario);
}
{
 const e:string[]=[];let saves=0;
 const db=traceDb(e,{save:async(id,bodies)=>{assert.equal(id,claimed.claimId);assert.deepEqual(bodies,body);e.push('save');if(++saves===1)throw new Error('lost');return {code:'ok'};}});
 await generationLane(db,{generate:async()=>{e.push('generate');return body;}});
 count(e,'generate',1);count(e,'save',2);console.log('PASS generation_save_lost');
}
{
 const e:string[]=[];let saves=0;let first=0;
 const db=traceDb(e,{save:async(id,bodies,final)=>{assert.equal(id,claimed.claimId);assert.deepEqual(bodies,body);e.push('save');assert.equal(final,false);if(++saves===1){first=performance.now();return {code:'BUSY'};}assert.ok(performance.now()-first>=1900);return {code:'ok'};}});
 await generationLane(db,{generate:async()=>{e.push('generate');return body;}});count(e,'generate',1);count(e,'save',2);console.log('PASS BUSY identical retry');
}
{
 // A delayed connect physically resolves after the actual 5s deadline.
 let release=0;const start=performance.now();
 const connect=boundedConnect(async()=>{await sleep(5250);return {client:{queryArray:async()=>({rows:[]})},release:async()=>{release++;}};});
 await assert.rejects(connect(),/LANE_BUDGET_EXHAUSTED/);assert.ok(performance.now()-start>=4800&&performance.now()-start<6200);await sleep(400);assert.equal(release,1);console.log('PASS connect 5s and close late session');
}
// Exercise 45-second wall bound using independently scheduled promises.
// No DB or provider transport is involved in these timeout cases.
await Promise.all([
 (async()=>{
  let independent=0;const e:string[]=[];const db=traceDb(e);const start=performance.now();let generated=false;let independentAt=0;
  const other=async()=>{independent++;independentAt=performance.now()-start;return {processed:1,errors:0};};
  const result=await tick({generation:()=>generationLane(db,{generate:()=>{generated=true;return never();}}),refresh:other,send:other});
  assert.ok(generated && independent===2 && independentAt<1000);count(e,'fail',1);count(e,'save',0);assert.ok(performance.now()-start<45000);assert.equal(result[0].errors,1);console.log('PASS ignored abort AI and independent lanes');
 })(),
 ...[false,true].map(async(publishing)=>{
  const e:string[]=[];const start=performance.now();const db=traceDb(e,{due:async()=>[{runId:'synthetic',provider:'threads'}],complete:async(_id,_attempt,result)=>{assert.equal(result.state,publishing?'uncertain':'failed');e.push('complete');return {code:'ok'};}});
  await sendLane(db,{send:async()=>published},{create:async()=>{e.push('draft');if(!publishing)return never();return 'draft';},publish:()=>{e.push('publish');return never();}});
  count(e,'complete',1);count(e,'publish',publishing?1:0);assert.ok(performance.now()-start<45000);console.log('PASS ignored abort Threads '+(publishing?'publish uncertain':'prepublish failed'));
 }),
]);
