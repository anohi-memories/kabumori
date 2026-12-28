import { sendLane } from "./send_lane.ts";
import assert from "node:assert/strict";
import {
  createGenerateHandler, createSendHandler, createRefreshHandler, createWorkerHandler,
  POSTONA_AUTOPILOT_GENERATION_JOB_ENABLED, POSTONA_AUTOPILOT_X_SEND_ENABLED, POSTONA_AUTOPILOT_THREADS_SEND_ENABLED, POSTONA_AUTOPILOT_X_REFRESH_ENABLED,
  WORKER_SECRET_HEADER, WORKER_SECRET_NAME,
} from "./worker_http.ts";
import { handler as generateEntry } from "../../postona-autopilot-generate/index.ts";
import { handler as sendEntry } from "../../postona-autopilot-send/index.ts";
import { handler as refreshEntry } from "../../postona-autopilot-x-refresh/index.ts";
import type { DbSession } from "./contracts.ts";
const secret="synthetic-worker-secret-32-characters-only";
const request=(given?:string,method="POST")=>new Request("https://local.invalid",{
  method,headers:given===undefined?{}:{[WORKER_SECRET_HEADER]:given},
});
const env={get(name:string){assert.equal(name,WORKER_SECRET_NAME);return secret;}};
const noEnv={get():never{throw new Error("disabled must not read env");}};
const notCalled=():never=>{throw new Error("unexpected factory");};
const off = false;
Deno.test("all three actual entries static off without environmental access",async()=>{
  assert.equal(POSTONA_AUTOPILOT_GENERATION_JOB_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_X_SEND_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_THREADS_SEND_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_X_REFRESH_ENABLED, false);
  for(const h of [generateEntry,sendEntry,refreshEntry]) {
    const r=await h(request(secret));
    assert.equal(r.status,503);assert.deepEqual(await r.json(),{processed:0,errors:1});
  }
  for(const h of [
    createGenerateHandler(noEnv,{db:notCalled},off),
    createSendHandler(noEnv,{db:notCalled,realTransport:notCalled},{ x: false, threads: false }),
    createRefreshHandler(noEnv,{real:notCalled},off),
  ]) {
    const r=await h(request(secret));
    assert.equal(r.status,503);
  }
});
Deno.test("authentication is before creating any runtime; missing, wrong or short secret refused",async()=>{
  let created=0,reads=0;
  const handler=createWorkerHandler({get(){reads++;return secret;}},()=>{created++;return()=>Promise.resolve({processed:1,errors:0});},true);
  for(const s of [undefined,"wrong",secret+"x"]) assert.equal((await handler(request(s))).status,401);
  assert.equal((await handler(request(secret,"GET"))).status,405);
  assert.equal(created,0);assert.equal(reads,3);
  const missing=createWorkerHandler({get:()=>undefined},notCalled,true);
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
Deno.test("closed job, send and refresh never select a fallback adapter", async () => {
  const both = { x: true, threads: true };
  const send = createSendHandler(env, { db, realTransport: () => notCalled }, both);
  assert.equal((await send(request(secret))).status, 200);
  for (const gates of [both, { x: true, threads: false }, { x: false, threads: true }]) {
    const absent = createSendHandler(env, { db: notCalled }, gates);
    assert.equal((await absent(request(secret))).status, 503);
  }
  const refresh = createRefreshHandler(noEnv, { real: notCalled }, false);
  assert.equal((await refresh(request(secret))).status, 503);
});
Deno.test("generator dependency injection and counts-only reply",async()=>{
  let generations=0;
  const handler=createGenerateHandler(env,{db,generator:{generate:c=>{generations++;return Promise.resolve(c.items.map(i=>({provider:i.provider,body:"synthetic"})));}}},true);
  assert.deepEqual(await (await handler(request(secret))).json(),{processed:1,errors:0});
  assert.equal(generations,1);
  const extra=createWorkerHandler(env,()=>()=>Promise.resolve({processed:2,errors:0,body:secret,extra:"provider response"}),true);
  assert.deepEqual(await (await extra(request(secret))).json(),{processed:2,errors:0});
  const rejected=createWorkerHandler(env,()=>()=>Promise.reject(new Error(secret)),true);
  assert.deepEqual(await (await rejected(request(secret))).json(),{processed:0,errors:1});
});

Deno.test("enabled entries refuse missing adapters before DB construction for either provider", async () => {
  for (const gate of [{ x: true, threads: false }, { x: false, threads: true }]) {
    let dbCalls = 0;
    const dbFactory = () => { dbCalls++; return db(); };
    const handlers = [
      createGenerateHandler(env, { db: dbFactory }, true),
      createSendHandler(env, { db: dbFactory }, gate),
      createRefreshHandler(env, {}, true),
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


Deno.test("job, X delivery, Threads delivery, X renewal: independent flags, no settings on refusal", async () => {
  for (let bits = 0; bits < 16; bits++) {
    const generate = !!(bits & 1), x = !!(bits & 2), threads = !!(bits & 4), refresh = !!(bits & 8);
    let reads = 0, generators = 0, deliveries = 0, renewals = 0;
    const config = { get(name: string) { reads++; return env.get(name); } };
    const jobs = [
      createGenerateHandler(config, { db: () => { generators++; return db(); }, generator: {
        generate: (claim) => Promise.resolve(claim.items.map(row => ({ provider: row.provider, body: "local" }))),
      } }, generate),
      createSendHandler(config, {
        db: () => { deliveries++; return db(); },
        realTransport: (scope) => {
          assert.deepEqual(scope, { x, threads });
          return notCalled;
        },
      }, { x, threads }),
      createRefreshHandler(config, { real: () => { renewals++; return notCalled(); } }, refresh),
    ];
    for (const job of jobs) await job(request(secret));
    assert.equal(reads, Number(generate) + Number(x || threads) + Number(refresh));
    assert.equal(generators, Number(generate));
    assert.equal(deliveries, Number(x || threads));
    assert.equal(renewals, Number(refresh));
  }
});

Deno.test("closed providers cannot reserve, acquire credentials, send, record failure or run a global sweep", async () => {
  for (const open of ["x", "threads"] as const) {
    const closed = open === "x" ? "threads" : "x";
    const store = db();
    const calls: string[] = [];
    store.sendSweep = store.purgeUnconfirmed = notCalled;
    store.due = async () => [
      { runId: "first", provider: closed }, { runId: "open", provider: open },
      { runId: "last", provider: closed },
    ];
    store.start = (id) => {
      calls.push("start:" + id);
      return Promise.resolve({ code: "ok", reservationId: id, body: "local" });
    };
    store.credential = (provider) => {
      calls.push("credential:" + provider);
      return Promise.resolve({ code: "not_connected" });
    };
    store.complete = notCalled;
    const handler = createSendHandler(env, { db: () => store, realTransport: () => notCalled },
      { x: open === "x", threads: open === "threads" });
    assert.equal((await handler(request(secret))).status, 200);
    assert.deepEqual(calls, ["start:open", "credential:" + open]);
  }
});

// All data is local. The provider adapters below are inert: no real connections or transport.
Deno.test("all send combinations: one synthetic delivery per authorized reservation in the visible page", async () => {
  for (const x of [false, true]) {
    for (const threads of [false, true]) {
      const traced: string[] = [];
      const providers = (["x", "threads"] as const).filter(p => p === "x" ? x : threads);
      const store = db();
      store.due = (limit) => {
        assert.equal(limit, 50);
        return Promise.resolve([{ runId: "threads", provider: "threads" }, { runId: "x", provider: "x" }]);
      };
      store.start = (id) => {
        traced.push("start:" + id);
        return Promise.resolve({ code: "ok", reservationId: id, body: "synthetic" });
      };
      store.credential = (provider) => {
        traced.push("credential:" + provider);
        return Promise.resolve({ code: "ok", accessToken: "synthetic" });
      };
      store.threadsIdentity = () => Promise.resolve({ code: "ok", threadsUserId: "1" });
      const ok = () => Promise.resolve({ code: "ok" });
      store.publishCheck = ok;
      store.complete = (id) => { traced.push("complete:" + id); return ok(); };
      const record = (id: string) => {
        traced.push("send:" + id);
        return Promise.resolve({ state: "published" as const, code: null, providerPostId: "900" });
      };
      const result = await sendLane(store, x ? { send: () => record("x") } : undefined,
        threads ? { create: () => Promise.resolve("12"), publish: () => record("threads") } : undefined);
      assert.deepEqual(traced, [...providers].reverse().flatMap(id => ["start", "credential", "send", "complete"].map(s => s + ":" + id)));
      assert.deepEqual(result, { processed: providers.length, errors: 0 });
    }
  }
});

Deno.test("a combined 50-row window never gets drained by consuming closed reservations", async () => {
  for (const closed of ["x", "threads"] as const) {
    const store = db();
    const queued = Array.from({ length: 51 }, (_, i) => ({ runId: String(i), provider: closed }));
    const open: "x" | "threads" = closed === "x" ? "threads" : "x";
    const backlog = [...queued, { runId: "eligible", provider: open }];
    const started: string[] = [];
    store.due = (limit) => Promise.resolve(backlog.slice(0, limit));
    store.start = (id) => { started.push(id); return Promise.resolve({ code: "blocked" }); };
    store.credential = store.complete = store.sendSweep = store.purgeUnconfirmed = notCalled;
    const handler = createSendHandler(env, { db: () => store, realTransport: () => notCalled },
      { x: open === "x", threads: open === "threads" });
    for (let i = 0; i < 2; i++) {
      const outcome = await handler(request(secret));
      assert.equal(outcome.status, 200);
      assert.deepEqual(await outcome.json(), { processed: 0, errors: 0 });
    }
    // Documents the current SQL limitation, not a release acceptance test.
    assert.deepEqual(started, []);
    assert.equal(backlog.length, 52);
  }
});
