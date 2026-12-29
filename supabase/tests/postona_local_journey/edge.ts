// Test composition root. Copied into an isolated tree with the pinned HTTP handlers.
import {createGetUser,createStore} from "./supabase/functions/social-mobile-threads-publish/http.ts";
import {handleThreadsPublish} from "./supabase/functions/social-mobile-threads-publish/logic.ts";
import { Client } from "jsr:@db/postgres@0.19.5";
import { createHandler as account } from "./supabase/functions/account-delete/http.ts";
import { createSinglePostHttpHandler } from "./supabase/functions/postona-x-single-post/http.ts";
import { createWorkerHandler as reservationWorker } from "./supabase/functions/postona-x-reservation-worker/http.ts";
import { createHttpHandler as schedulePost } from "./supabase/functions/postona-x-reservations/http.ts";
import { manualXSource } from "./supabase/functions/_shared/postona_reservations/x_manual_source.ts";
import { createHandler as innerX } from "./supabase/functions/social-mobile-account-delete/http.ts";
import { createHttpHandler } from "./supabase/functions/postona-autopilot-api/http.ts";
import { createDbSession } from "./supabase/functions/_shared/postona_autopilot/db.ts";
import { createGenerationContextReader } from "./supabase/functions/_shared/postona_autopilot/generation_context_db.ts";
import { createGenerationLedgerBudget } from "./supabase/functions/_shared/postona_autopilot/generation_ledger_db.ts";
import { createSyntheticAutopilotGenerator } from "./supabase/functions/_shared/postona_autopilot/generator.ts";
import { createGenerateHandler, createSendHandler, WORKER_SECRET_HEADER } from "./supabase/functions/_shared/postona_autopilot/worker_http.ts";
import type { PgConnect } from "./supabase/functions/_shared/postona_reservations/postgres_db.ts";
import { createHttpHandler as threadsBooking } from "./supabase/functions/postona-threads-reservations/http.ts";
import { sns, wire, arrivals, fakeX, received, fakeAi, fakeRevoke, stats } from "./fake.ts";

const loop = "http://127.0.0.1:8000";
const original = globalThis.fetch.bind(globalThis);
const env = { get: (name:string) => Deno.env.get(name) };
if (env.get("H4_ISOLATED") !== "synthetic-v1" || env.get("SUPABASE_URL") !== loop) {
  throw Error("H4_TRIAL_ONLY");
}
// Record only local operations, HTTP status and a closed set of error classes.
const trace:{route:string,status:number,fault:string}[]=[];
const localFetch = async (input:string|URL|Request, init?:RequestInit) => {
  const target = new URL(input instanceof Request ? input.url : input);
  if (target.origin !== loop || target.username || target.password) {
    return fakeRevoke(target,init?.method ?? "GET");
  }
  if (!/^\/(auth|rest|functions|storage)\/v1\//u.test(target.pathname)) throw Error("INVALID_PATH");
  const r=await original(input,{...init,redirect:"error"});
  const rpc=target.pathname.startsWith("/rest/v1/rpc/");
  const label=rpc?target.pathname.split("/").pop()!:
    target.pathname.startsWith("/functions/")?"x-saga":"supabase";
  let fault="none";
  if(!r.ok) {
    const t=await r.clone().json().catch(()=>null);
    const code=t?.code??t?.error;
    fault=typeof code==="string"&&/^(?:[0-9A-Z]{5}|PGRST[0-9]{3}|REMOTE_UNVERIFIED_ACK_REQUIRED|FAILED|DELETION_BLOCKED|UNAVAILABLE|REAUTH_REQUIRED)$/u.test(code)
      ? code : "other";
  }
  if(trace.length<128)trace.push({route:/^[a-z_-]{2,90}$/u.test(label)?label:"rpc",status:r.status,fault});
  return r;
};
globalThis.fetch = localFetch;

function connect(user:"h4_api"|"h4_daily"|"h4_sender"|"h4_once"): PgConnect {
  return async () => {
    // The driver derives the Unix socket filename from the directory and port.
    const client = new Client({host_type:"socket",hostname:"/var/run/postgresql",port:5432,user,database:"postgres",
      password:Deno.env.get("H4_FIXTURE_PASSWORD"),connection:{attempts:1}});
    await client.connect();
    return {client,release:()=>client.end()};
  };
}
const daily=connect("h4_daily");
const db=createDbSession({daily,worker:connect("h4_sender")});
const feature={enabled:true,revision:"h3-strict",provider:"openai" as const,model:"gpt-6-luna",
  reasoningEffort:"low" as const,maxOutputTokens:1200,timeoutMs:10000,maxAttempts:2 as const,
  maxCostUsdPerOperation:0.5,maxInputBytes:8000,entitlements:["postona:x_autopost"]};
const generator=createSyntheticAutopilotGenerator({feature,context:createGenerationContextReader(daily),
  budgetForClaim:createGenerationLedgerBudget(daily),fakeReadEnv:()=>"synthetic-secret-0123456789-not-real",fakeFetch:fakeAi});
const make=createGenerateHandler(env,{db:()=>db,generator},true);
// Only these fixed test routes choose providers. The product uses its own defaults.
const sender=(x:boolean,threads:boolean)=>createSendHandler(env,{db:()=>db,realTransport:()=>sns},{x,threads});
const jobs:Readonly<Record<string,(req:Request)=>Promise<Response>>>=Object.freeze({
  generate:make,send:sender(true,true),"send-x":sender(true,false),"send-threads":sender(false,true)
});
const api=createHttpHandler(env,{gates:{viewStop:true,start:true},connect:connect("h4_api"),fetch:localFetch});
const owner=connect("h4_once");
const manualThreads=threadsBooking(env,{enabled:true,connect:owner,fetch:localFetch});
// Disposable DB and signed-in local user. Invoke the owner handler with no external fetch port.
const threadsFixture=()=>({supabaseUrl:loop,anonKey:env.get("SUPABASE_ANON_KEY")!,
  attestationKey:"synthetic-h4-only-no-provider-0000000000000000"});
const threadsNow=(req:Request)=>handleThreadsPublish(req,{
  getUser:createGetUser(threadsFixture(),localFetch),
  store:createStore(threadsFixture(),localFetch),
  fetch:sns,sleep:ms=>new Promise<void>(resolve=>setTimeout(resolve,ms)),now:()=>new Date(),
});
const instant=createSinglePostHttpHandler(env,{
  enabled:true,connect:owner,authFetch:localFetch,xFetch:sns,
  createCredentials:(session)=>manualXSource(session,"now"),
});
// Local SQL 21 fault injection only. Keep the real begin, preflight and record calls.
const noCredential=createSinglePostHttpHandler(env,{
  enabled:true,connect:owner,authFetch:localFetch,xFetch:fakeX,
  credentials:{available:true, credentialFor:async()=>null},
});
const reserve=schedulePost(env,{enabled:true,connect:owner,fetch:localFetch});
// Observe the result of the ordinary source without retaining an input or credential.
let slotRead: 'not_called' | 'declined' | 'returned' | 'threw' = 'not_called';
const deliver=reservationWorker(env,{
  enabled:true,connect:connect("h4_sender"),fetch:fakeX,
  createCredentials:(session)=>{
    const reader=manualXSource(session,"scheduled");
    return {available:reader.available,async credentialFor(account,attempt){
      try {
        const result=await reader.credentialFor(account,attempt);
        slotRead=result?"returned":"declined";
        return result;
      } catch(e){slotRead="threw";throw e;}
    }};
  },
});
const outer=account(env, localFetch);
const saga=innerX(env, localFetch);
const headers={"content-type":"application/json"};
const denied = () => Response.json({ok:false},{status:403});
async function run(request:Request) {
  const path=new URL(request.url).pathname.split("/").pop();
  if (path === "social-mobile-threads-publish") return await threadsNow(request);
  if (path === "health") return Response.json({ready:true});
  if (path === "postona-autopilot-api") return await api(request);
  if (path === "account-delete") return await outer(request);
  if (path === "social-mobile-account-delete") return await saga(request);
  if (path === "gate-control") {
    return Response.json({api:(await createHttpHandler(env)(request.clone())).status,
      worker:(await createGenerateHandler(env)(request.clone())).status});
  }
  if (path === "h4-quota") return await noCredential(request);
  if (path === "postona-threads-reservations") return await manualThreads(request);
  if (path === "postona-x-single-post") return await instant(request);
  if (path === "postona-x-reservations") return await reserve(request);
  if (request.method !== "POST" || !request.headers.has(WORKER_SECRET_HEADER)) return denied();
  if(path==="postona-x-reservation-worker" && request.headers.get(WORKER_SECRET_HEADER)===env.get("POSTONA_AUTOPILOT_WORKER_SECRET")){
    const headers=new Headers({"x-postona-worker-secret":env.get("POSTONA_RESV_WORKER_SECRET")!});
    return await deliver(new Request(loop+"/functions/v1/postona-x-reservation-worker",{method:"POST",headers}));
  }
  if (path==="h4-diagnostics" && request.headers.get(WORKER_SECRET_HEADER)===env.get("POSTONA_AUTOPILOT_WORKER_SECRET")) {
    let auth="BAD_AUTH",db="UNREADABLE";
    try {
      const r=await localFetch(loop+"/auth/v1/user",{headers:{Authorization:request.headers.get("authorization")??"",apikey:env.get("SUPABASE_ANON_KEY")!}});
      if(r.ok)auth="OK";
    } catch {auth="NO_ROUTE";}
    try {
      const session=await connect("h4_api")();
      try {await session.client.queryArray({text:"BEGIN; SET LOCAL ROLE authenticated; SELECT 1; ROLLBACK;"});db="OK";}
      finally {await session.release();}
    } catch(error) {
      // Only constant categories, never driver messages, token data or SQL payloads.
      const e=String(error);
      db=/permission|denied|PermissionDenied/i.test(e)?"DENIED":/authentication failed/i.test(e)?"NO_LOGIN":
        /not found|No such file|socket path/i.test(e)?"NO_SOCKET":/not supported|not implemented|unsupported/i.test(e)?"UNSUPPORTED":
        /connect|broken pipe/i.test(e)?"CONNECTION":/role/i.test(e)?"NO_ROLE":/env/i.test(e)?"ENV":
        /config|invalid options/i.test(e)?"DRIVER_CONFIG":"OTHER";
    }
    return Response.json({auth,db});
  }
  if(path==="h4-audit" && request.headers.get(WORKER_SECRET_HEADER)===env.get("POSTONA_AUTOPILOT_WORKER_SECRET")){
    return Response.json({trace,counts:stats,arrivals,wire,publishedIds:received,slotRead});
  }
  if (path && Object.hasOwn(jobs,path)) {
    const result=await jobs[path](request);
    const state=await result.json();
    return new Response(JSON.stringify({...state,...stats}),{status:result.status,headers});
  }
  return denied();
}
Deno.serve({hostname:"127.0.0.1",port:9000,onListen:()=>{}},async (request)=>{
  try { return await run(request); } catch { return Response.json({ok:false},{status:500}); }
});
