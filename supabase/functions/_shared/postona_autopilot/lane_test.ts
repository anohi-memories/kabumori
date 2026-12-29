import assert from "node:assert/strict";
import { tick } from "./tick.ts";
import { handler, POSTONA_AUTOPILOT_LEGACY_ENTRY_ENABLED } from "../../postona-autopilot/index.ts";
import { generationLane } from "./generation_lane.ts";
import { sendLane } from "./send_lane.ts";
import { boundedConnect } from "./db_connection.ts";
import { refreshLane } from "./refresh_lane.ts";
import type { DbSession, Claim, Body, Outcome } from "./contracts.ts";
import { mockGenerator, mockThreadsSender, mockXSender } from "./fakes.ts";

Deno.test("reject disabled Edge before any runtime work", async () => {
  assert.equal(POSTONA_AUTOPILOT_LEGACY_ENTRY_ENABLED,false);
  const result=handler(new Request("http://local.invalid",{method:"POST"}));
  assert.equal(result.status,503);
  assert.deepEqual(await result.json(),{code:"POSTONA_AUTOPILOT_DISABLED"});
});
Deno.test("lanes are independent, including a rejected lane",async()=>{
  let done=0;
  const result=await tick({generation:()=>Promise.reject(new Error("synthetic")),refresh:()=>Promise.resolve({processed:++done,errors:0}),send:()=>Promise.resolve({processed:++done,errors:0})});
  assert.equal(done,2);
  assert.equal(result[0].ok,false);
  assert.equal(result[1].ok,true);
  assert.equal(result[2].ok,true);
});
const id="11111111-1111-4111-8111-111111111111";
const claim:Claim={claimId:id,slotAt:"2026-12-23T06:00:00Z",items:[{provider:"x",theme:"synthetic",tone:"plain"}]};
function fixture():DbSession {
  let claimed=false;
  return {
    generationSweep:()=>Promise.resolve(), claim:()=>Promise.resolve(claimed?[]:(claimed=true,[claim])),
    save:()=>Promise.resolve({code:"ok"}),fail:()=>Promise.resolve({code:"ok"}),
    sendSweep:()=>Promise.resolve(),purgeUnconfirmed:()=>Promise.resolve(),due:()=>Promise.resolve([{runId:id,provider:"x"}]),
    start:()=>Promise.resolve({code:"ok",reservationId:id,body:"synthetic"}),
    credential:()=>Promise.resolve({code:"ok",accessToken:"synthetic-token"}),
    threadsIdentity:()=>Promise.resolve({code:"ok",threadsUserId:"1"}),
    publishCheck:()=>Promise.resolve({code:"ok"}),complete:()=>Promise.resolve({code:"ok"}),
  };
}
Deno.test("double save loss does not regenerate, fail or write a third time",async()=>{
  let generates=0, saves=0, fails=0;
  const bodies: Body[][]=[];
  const db=fixture();
  const result=await generationLane({...db,save:(_id,b)=>{bodies.push([...b]);saves++;return Promise.reject(new Error("unknown"));},fail:()=>{fails++;return Promise.resolve({code:"ok"});}},
    {async generate(c,s){generates++;return await mockGenerator().generate(c,s);}});
  assert.deepEqual([generates,saves,fails,result.errors],[1,2,0,1]);
  assert.deepEqual(bodies[0],bodies[1]);
});
Deno.test("complete retries same result at most three times, one send",async()=>{
  let sent=0; const answers:Outcome[]=[];
  const db=fixture();
  const result=await sendLane({...db,complete:(_id,_attempt,result)=>{answers.push(result);return Promise.reject(new Error("unknown"));}},
    {async send(p,s){sent++;return await mockXSender().send(p,s);}},mockThreadsSender());
  assert.equal(sent,1);
  assert.equal(answers.length,3);
  assert.deepEqual(answers,[answers[0],answers[0],answers[0]]);
  assert.equal(result.errors,1);
});
Deno.test("remaining time less than 30 seconds stops before start",async()=>{
  let current=0;let starts=0;
  const db=fixture();
  await sendLane({...db,async due(){current=16_000;return await db.due(50, ["x", "threads"]);},async start(r,a){starts++;return await db.start(r,a);}},mockXSender(),mockThreadsSender(),()=>current);
  assert.equal(starts,0);
});


// The timeouts here run on real wall time, without faking timers. Launch
// both hung lanes concurrently so the test needs only one 45-second window.
Deno.test("unresponsive AI and SNS return before 45s, one publication, unknown recorded", async () => {
  const never = <T>():Promise<T> => new Promise(()=>{});
  let generated=0,failed=0,published=0;
  const completions:Outcome[]=[];
  const aiDb=fixture();
  const sendDb=fixture();
  const start=performance.now();
  await Promise.all([
    generationLane({...aiDb,fail:(_id,code)=>{assert.equal(code,"GENERATION_TIMEOUT");failed++;return Promise.resolve({code:"ok"});}},
      {generate:()=>{generated++;return never();}}),
    sendLane({...sendDb,due:()=>Promise.resolve([{runId:id,provider:"threads"}]),complete:(_id,_attempt,result)=>{completions.push(result);return Promise.resolve({code:"ok"});}},
      mockXSender(),{...mockThreadsSender(),publish:()=>{published++;return never();}}),
  ]);
  assert.ok(performance.now()-start<45_000);
  assert.deepEqual([generated,failed,published],[1,1,1]);
  assert.equal(completions.length,1);
  assert.equal(completions[0].state,"uncertain");
});
Deno.test("a timed-out Threads container never proceeds to public publish", async () => {
  let clock=0,publications=0;
  const db=fixture(), completions:Outcome[]=[];
  await sendLane({...db,due:()=>Promise.resolve([{runId:id,provider:"threads"}]),complete:(_id,_attempt,o)=>{completions.push(o);return Promise.resolve({code:"ok"});}},
    mockXSender(),{create:()=>{clock=39_000;return Promise.reject(new Error("synthetic no container"));},publish:()=>{publications++;throw new Error("unexpected publish");}},()=>clock);
  assert.equal(publications,0);
  assert.equal(completions[0].state,"failed");
});
Deno.test("stuck connection times out in 5 seconds and late result closes once",async()=>{
  let returnSession!:(s:Awaited<ReturnType<import("../postona_reservations/postgres_db.ts").PgConnect>>)=>void;
  let closed=0;
  const start=performance.now();
  const connect=boundedConnect(()=>new Promise(resolve=>{returnSession=resolve;}));
  await assert.rejects(connect(),/LANE_BUDGET_EXHAUSTED/);
  const elapsed=performance.now()-start;
  assert.ok(elapsed>=4_900 && elapsed<6_000, String(elapsed));
  returnSession({client:{queryArray:()=>{throw new Error("must never query late session");}},release:()=>{closed++;return Promise.resolve();}});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(closed,1);
});
Deno.test("refresh lane with an unresponsive connection exits within its budget",async()=>{
  const start=performance.now();
  await assert.rejects(refreshLane({connect:()=>new Promise(()=>{}),resolveClient:()=>null,fetchImpl:()=>{throw new Error("unexpected provider");}}));
  assert.ok(performance.now()-start<6_000);
});
Deno.test("purge refusal does not stop sending",async()=>{
  let published=0;
  const db=fixture();
  const result=await sendLane({...db,purgeUnconfirmed:()=>Promise.reject(new Error("synthetic purge refusal"))},
    {async send(i,s){published++;return await mockXSender().send(i,s);}},mockThreadsSender());
  assert.equal(result.processed,1);assert.equal(published,1);
});
