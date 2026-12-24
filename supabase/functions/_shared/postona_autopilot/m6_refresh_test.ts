import assert from "node:assert/strict";
import { threadsRefreshLane, type ThreadsRefreshDb, type ThreadsRefreshTransport } from "./threads_refresh_lane.ts";
import { createThreadsRefreshHandler,POSTONA_AUTOPILOT_THREADS_REFRESH_ENABLED } from "./threads_refresh_http.ts";
import { handler } from "../../postona-autopilot-threads-refresh/index.ts";
import { WORKER_SECRET_HEADER } from "./worker_http.ts";
const token="synthetic-old-access-token-0000", next="synthetic-new-access-token-1111", header="synthetic-header-secret-for-tests-only";
const now=()=>Date.UTC(2026,11,23,9),operation="10000000-0000-4000-8000-000000000001",lease="20000000-0000-4000-8000-000000000002";
const fixture=()=>{
  const calls:string[]=[];let saved="started";
  const db:ThreadsRefreshDb={
    sweep:async()=>{calls.push("sweep");return 0;},candidates:async n=>{assert.equal(n,5);calls.push("candidates");return ["th_test"];},
    begin:async()=>{calls.push("begin");return {code:"ok",lease,accessToken:token};},
    commit:async(_op,_lease,actual,expiry)=>{calls.push("commit");assert.equal(actual,next);assert.equal(expiry,now()+60*86400000);saved="refreshed";return "committed";},
    release:async(_op,_lease,code)=>{calls.push(code);return "uncertain";},outcome:async()=>{calls.push("outcome");return saved;},
  };
  return {db,calls};
};
const success=()=>Response.json({access_token:next,token_type:"bearer",expires_in:60*86400});
Deno.test("M6 disabled and missing dependency before DB",async()=>{
  assert.equal(POSTONA_AUTOPILOT_THREADS_REFRESH_ENABLED,false);
  const req=()=>new Request("https://local.invalid",{method:"POST",headers:{[WORKER_SECRET_HEADER]:header}});
  assert.equal((await handler(req())).status,503);
  let reads=0,dbCalls=0,transport=0;
  const env={get(){reads++;return header;}};
  const deps={db(){dbCalls++;const {db}=fixture();db.commit=async()=>"committed";return db;},transport(){transport++;return async()=>Response.json({access_token:next,expires_in:60*86400});}};
  assert.equal((await createThreadsRefreshHandler(env,deps)(req())).status,503);assert.deepEqual([reads,dbCalls,transport],[0,0,0]);
  const enabled=createThreadsRefreshHandler(env,deps,true);
  assert.equal((await enabled(new Request("https://local.invalid",{method:"POST"}))).status,401);
  assert.equal((await createThreadsRefreshHandler(env,undefined,true)(req())).status,503);
  assert.equal(dbCalls,0);assert.equal(transport,0);
  const done=await enabled(req());assert.equal(done.status,200);assert.deepEqual(await done.json(),{processed:1,errors:0});
});
Deno.test("M6 success and committed response loss readback only",async()=>{
  for(const lost of [false,true]){
    const {db,calls}=fixture();let api=0;
    if(lost){const commit=db.commit;db.commit=async(...args)=>{await commit(...args);throw new Error(next);};}
    const r=await threadsRefreshLane(db,async(url,init)=>{api++;const u=new URL(url);assert.equal(u.origin,"https://graph.threads.net");assert.equal(u.pathname,"/refresh_access_token");assert.equal(u.searchParams.get("grant_type"),"th_refresh_token");assert.equal(u.searchParams.get("access_token"),token);assert.equal(init.method,"GET");assert.equal(init.redirect,"error");return success();},now,()=>operation);
    assert.equal(api,1);assert.deepEqual(r,{processed:1,errors:0});assert.equal(calls.filter(x=>x==="commit").length,1);assert.equal(calls.filter(x=>x==="outcome").length,lost?1:0);
  }
});
for(const [name,transport,code] of [
  ["190",async()=>Response.json({error:{code:190,message:token}},{status:400}),"THREADS_REFRESH_TOKEN_INVALID"],
  ["403",async()=>new Response("denied",{status:403}),"THREADS_REFRESH_REJECTED"],
  ["429",async()=>new Response("limit",{status:429}),"THREADS_REFRESH_UNAVAILABLE"],
  ["5xx",async()=>new Response("error",{status:503}),"THREADS_REFRESH_UNAVAILABLE"],
  ["malformed",async()=>new Response(token),"THREADS_REFRESH_RESPONSE_MALFORMED"],
  ["disconnect",async()=>{throw new Error(token);},"THREADS_REFRESH_UNAVAILABLE"],
  ["redirect",async()=>new Response(null,{status:302,headers:{location:"https://never.invalid"}}),"THREADS_REFRESH_UNAVAILABLE"],
] as [string,ThreadsRefreshTransport,string][]){
  Deno.test("M6 "+name+" once; fixed observation",async()=>{
    const {db,calls}=fixture();let api=0;
    const r=await threadsRefreshLane(db,(url,init)=>{api++;return transport(url,init);},now,()=>operation);
    assert.equal(api,1);assert.deepEqual(r,{processed:1,errors:1});assert.equal(calls.includes("commit"),false);assert.equal(calls.at(-1),code);
    assert.ok(!JSON.stringify(r).includes(token));assert.ok(!JSON.stringify(calls).includes(token));
  });
}
Deno.test("M6 refusal and lost begin never reach provider",async()=>{
 for(const lost of [false,true]){const {db}=fixture();db.begin=async()=>{if(lost)throw new Error(token);return {code:"busy"};};let api=0;
 const r=await threadsRefreshLane(db,async()=>{api++;return success();},now,()=>operation);assert.equal(api,0);assert.equal(r.errors,lost?1:0);}
});
Deno.test("M6 five account cap and no duplicate candidate sends",async()=>{
  for(const candidates of [Array.from({length:6},(_,i)=>`th_${i}`),["th_test","th_test"]]){
    const {db}=fixture();db.candidates=async()=>candidates;let api=0;const result=await threadsRefreshLane(db,async()=>{api++;return success();},now,()=>operation);
    assert.equal(api,0);assert.equal(result.errors,1);
  }
});

for (const scenario of [
  {name:"busy then success", saves:["busy","committed"], outcomes:[], errors:0},
  {name:"twice busy", saves:["busy","busy"], outcomes:[], errors:1},
  {name:"lost reply still started", saves:["throw","committed"], outcomes:["started"], errors:0},
  {name:"lost reply refreshed", saves:["throw"], outcomes:["refreshed"], errors:0},
  {name:"lost reply unknown", saves:["throw"], outcomes:[null], errors:1},
  {name:"readback failed", saves:["throw"], outcomes:["throw"], errors:1},
  {name:"lost second reply refreshed", saves:["busy","throw"], outcomes:["refreshed"], errors:0},
  {name:"lease lost", saves:["lease_lost"], outcomes:[], errors:1},
  {name:"account changed", saves:["account_changed"], outcomes:[], errors:1},
  {name:"invalid argument", saves:["invalid_argument"], outcomes:[], errors:1},
  {name:"no remaining time", saves:["busy"], outcomes:[], errors:1, exhausted:true},
]) {
  Deno.test("M6 save retry: " + scenario.name, async () => {
    const {db}=fixture();
    const saves=[...scenario.saves], outcomes=[...scenario.outcomes];
    let api=0, saveCount=0, readCount=0, clock=now();
    db.commit=async(...args)=>{
      saveCount++;
      assert.deepEqual(args,[operation,lease,next,now()+60*86400000]);
      const saved=saves.shift();
      assert.ok(saved);
      if(scenario.exhausted) clock+=45_000;
      if(saved==="throw") throw new Error(next);
      return saved;
    };
    db.outcome=async()=>{
      readCount++;
      const state=outcomes.shift();
      assert.notEqual(state,undefined);
      if(state==="throw") throw new Error(next);
      return state!;
    };
    const result=await threadsRefreshLane(db,async()=>{api++;return success();},()=>clock,()=>operation);
    assert.deepEqual(result,{processed:1,errors:scenario.errors});
    assert.deepEqual([api,saveCount,readCount],[1,scenario.saves.length,scenario.outcomes.length]);
    assert.equal(saves.length,0);assert.equal(outcomes.length,0);
  });
}
