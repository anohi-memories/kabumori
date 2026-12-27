import assert from "node:assert/strict";
import {
  createGenerateHandler, createSendHandler, createRefreshHandler, createWorkerHandler,
  POSTONA_AUTOPILOT_ENABLED, POSTONA_AUTOPILOT_REAL_SEND_ENABLED,
  WORKER_SECRET_HEADER, WORKER_SECRET_NAME,
} from "./worker_http.ts";
import { handler as generateEntry } from "../../postona-autopilot-generate/index.ts";
import { handler as sendEntry } from "../../postona-autopilot-send/index.ts";
import { handler as refreshEntry } from "../../postona-autopilot-x-refresh/index.ts";
import type { DbSession } from "./contracts.ts";
import { mockXSender, mockThreadsSender } from "./fakes.ts";
const secret="synthetic-worker-secret-32-characters-only";
const request=(given?:string,method="POST")=>new Request("https://local.invalid",{
  method,headers:given===undefined?{}:{[WORKER_SECRET_HEADER]:given},
});
const env={get(name:string){assert.equal(name,WORKER_SECRET_NAME);return secret;}};
const noEnv={get():never{throw new Error("disabled must not read env");}};
const notCalled=():never=>{throw new Error("unexpected factory");};
const off={enabled:false,realSendEnabled:true};
Deno.test("all three actual entries static off without environmental access",async()=>{
  assert.equal(POSTONA_AUTOPILOT_ENABLED,false);
  assert.equal(POSTONA_AUTOPILOT_REAL_SEND_ENABLED,false);
  for(const h of [generateEntry,sendEntry,refreshEntry]) {
    const r=await h(request(secret));
    assert.equal(r.status,503);assert.deepEqual(await r.json(),{processed:0,errors:1});
  }
  for(const h of [
    createGenerateHandler(noEnv,{db:notCalled},off),
    createSendHandler(noEnv,{db:notCalled,realTransport:notCalled},off),
    createRefreshHandler(noEnv,{simulated:notCalled,real:notCalled},off),
  ]) {
    const r=await h(request(secret));
    assert.equal(r.status,503);
  }
});
Deno.test("authentication is before creating any runtime; missing, wrong or short secret refused",async()=>{
  let created=0,reads=0;
  const handler=createWorkerHandler({get(){reads++;return secret;}},()=>{created++;return()=>Promise.resolve({processed:1,errors:0});},{enabled:true,realSendEnabled:true});
  for(const s of [undefined,"wrong",secret+"x"]) assert.equal((await handler(request(s))).status,401);
  assert.equal((await handler(request(secret,"GET"))).status,405);
  assert.equal(created,0);assert.equal(reads,3);
  const missing=createWorkerHandler({get:()=>undefined},notCalled,{enabled:true,realSendEnabled:true});
  assert.equal((await missing(request(secret))).status,503);
  assert.equal((await handler(request(secret))).status,200);
  assert.equal(created,1);
});
function db():DbSession {
  let first=true;
  const ok=()=>Promise.resolve({code:"ok"});
  const none=()=>Promise.resolve();
  return {
    generationSweep:none,
    claim:()=>Promise.resolve(first?(first=false,[{claimId:"fixture",slotAt:"synthetic",items:[{provider:"x",theme:"synthetic",tone:"plain"}]}]):[]),
    save:ok,fail:ok,sendSweep:none,purgeUnconfirmed:none,due:()=>Promise.resolve([]),start:ok,credential:ok,threadsIdentity:ok,publishCheck:ok,complete:ok,
  };
}
Deno.test("double gate holds for both send and refresh factories",async()=>{
  let live=0,sim=0,dbCalls=0;
  for(const gate of [{enabled:false,realSendEnabled:false},{enabled:false,realSendEnabled:true},{enabled:true,realSendEnabled:false}]) {
    const send=createSendHandler(env,{db:()=>{dbCalls++;return db();},simulated:()=>({x:mockXSender(),threads:mockThreadsSender()}),realTransport:()=>{live++;return notCalled;}},gate);
    const refresh=createRefreshHandler(env,{
      simulated:()=>{sim++;return {connect:notCalled,resolveClient:()=>null,fetchImpl:notCalled};},
      real:()=>{live++;return notCalled();},
    },gate);
    await send(request(secret));await refresh(request(secret));
  }
  assert.equal(live,0);assert.equal(dbCalls,1);assert.equal(sim,1);
  const both=createSendHandler(env,{db:db,realTransport:()=>{live++;return notCalled;}},{enabled:true,realSendEnabled:true});
  assert.equal((await both(request(secret))).status,200);
  assert.equal(live,1);
});
Deno.test("generator dependency injection and counts-only reply",async()=>{
  let generations=0;
  const handler=createGenerateHandler(env,{db,generator:{generate:c=>{generations++;return Promise.resolve(c.items.map(i=>({provider:i.provider,body:"synthetic"})));}}},{enabled:true,realSendEnabled:false});
  assert.deepEqual(await (await handler(request(secret))).json(),{processed:1,errors:0});
  assert.equal(generations,1);
  const extra=createWorkerHandler(env,()=>()=>Promise.resolve({processed:2,errors:0,body:secret,extra:"provider response"}),{enabled:true,realSendEnabled:false});
  assert.deepEqual(await (await extra(request(secret))).json(),{processed:2,errors:0});
  const rejected=createWorkerHandler(env,()=>()=>Promise.reject(new Error(secret)),{enabled:true,realSendEnabled:false});
  assert.deepEqual(await (await rejected(request(secret))).json(),{processed:0,errors:1});
});

Deno.test("enabled entries refuse missing adapters before DB construction for either gate", async () => {
  for (const realSendEnabled of [false, true]) {
    const gate = { enabled: true, realSendEnabled };
    let dbCalls = 0;
    const dbFactory = () => { dbCalls++; return db(); };
    const handlers = [
      createGenerateHandler(env, { db: dbFactory }, gate),
      createSendHandler(env, { db: dbFactory }, gate),
      createRefreshHandler(env, {}, gate),
    ];
    for (const handler of handlers) {
      const response = await handler(request(secret));
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { processed: 0, errors: 1 });
    }
    assert.equal(dbCalls, 0);
  }
});

Deno.test("product sources do not import fakes; only explicitly invoked local tests may", async () => {
  const dirs = [
    new URL("./", import.meta.url),
    ...["generate", "send", "x-refresh"].map(name => new URL(`../../postona-autopilot-${name}/`, import.meta.url)),
  ];
  for (const dir of dirs) {
    for await (const entry of Deno.readDir(dir)) {
      if (!entry.isFile || !entry.name.endsWith(".ts") || entry.name.endsWith("_test.ts") ||
          ["fakes.ts", "integration.ts", "m4_integration.ts"].includes(entry.name)) continue;
      const source = await Deno.readTextFile(new URL(entry.name, dir));
      assert.doesNotMatch(source, /["'][^"'\n]*fakes\.ts["']/u, entry.name);
    }
  }
});
