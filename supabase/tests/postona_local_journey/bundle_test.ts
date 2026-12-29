// Independently check the application gates in a pinned, materialised directory.
import {createHttpHandler} from "./supabase/functions/postona-autopilot-api/http.ts";
import { createSinglePostHttpHandler } from "./supabase/functions/postona-x-single-post/http.ts";
import { createWorkerHandler as reservationWorker } from "./supabase/functions/postona-x-reservation-worker/http.ts";
import { createHttpHandler as schedulePost } from "./supabase/functions/postona-x-reservations/http.ts";
import {createGenerateHandler,createSendHandler} from "./supabase/functions/_shared/postona_autopilot/worker_http.ts";
import {createHandler as withdraw} from "./supabase/functions/account-delete/http.ts";
import {createHandler as legacy} from "./supabase/functions/social-mobile-account-delete/http.ts";
import {createSyntheticAutopilotGenerator} from "./supabase/functions/_shared/postona_autopilot/generator.ts";
import {fakeAi, fakeRevoke, refuseSend, stats} from "./fake.ts";

const fail=():never=>{throw Error("dependency reached");};
const env={get:fail};
Deno.test("production gates stay closed before any I/O",async()=>{
  const handlers=[createSinglePostHttpHandler(env),schedulePost(env),reservationWorker(env),
    createHttpHandler(env),createGenerateHandler(env),createSendHandler(env)];
  for(const fn of handlers) {
    const r=await fn(new Request("http://127.0.0.1:8000/",{method:"POST"}));
    if(r.status!==503)throw Error("PRODUCT_OPEN");
  }
});
Deno.test("new saga does not accept the old direct verb or delete a login",async()=>{
  for(const [fn,action] of [[withdraw(env,fail),"delete"],[legacy({get:()=>"synthetic"},fail),"withdraw_postona"]] as const){
    const r=await fn(new Request("http://127.0.0.1:8000/",{method:"POST",body:JSON.stringify({action})}));
    // Legacy may require synthetic setup before parsing. In either case no remote call is possible.
    if(r.status!==400)throw Error("WRONG_DISPATCH");
  }
});
Deno.test("no AI transport or sender in the closed copy", () => {
 if(typeof createSyntheticAutopilotGenerator!=="function" || stats.ai!==0 || stats.send!==0) throw Error("WRONG_DEFAULT");
 try {refuseSend();} catch {if(Number(stats.send)!==1)throw Error("unobserved");return;}
 throw Error("sent");
});

import { createXSender } from "./supabase/functions/_shared/postona_autopilot/x_sender.ts";
import { createThreadsSender } from "./supabase/functions/_shared/postona_autopilot/threads_sender.ts";
import {sns,arrivals,wire} from "./fake.ts";
Deno.test("positive transport and loss after acceptance, no provider network", async()=>{
  const x=createXSender(sns);
  const threads=createThreadsSender(sns);
  const user={accessToken:"synthetic-in-process-only",threadsUserId:"10102030405"};
  const signal=new AbortController().signal;
  for(const lost of [false,true]){
    const body=lost?"試験返信切断":"試験応答あり";
    const expected=lost?"uncertain":"published";
    const tweet=await x.send({...user,body},signal);
    if(tweet.state!==expected)throw Error("X_RESULT");
    const containerId=await threads.create({...user,body},signal);
    const post=await threads.publish({...user,containerId},signal);
    if(post.state!==expected)throw Error("THREADS_RESULT");
    const hits=arrivals.filter(a=>a.body===body && a.lost===lost);
    if(hits.length!==2 || new Set(hits.map(a=>a.provider)).size!==2)throw Error("ARRIVALS");
  }
  if(wire.x!==2 || wire.create!==2 || wire.status!==2 || wire.publish!==2 || wire.read!==1 || wire.rejected)throw Error("HTTP_COUNTS");
  let refused=false;
  try { await sns("https://example.invalid"); } catch { refused=true; }
  if(!refused || Number(wire.rejected)!==1 || arrivals.length!==4) throw Error("OUTSIDE");
});

import {createDbSession} from "./supabase/functions/_shared/postona_autopilot/db.ts";
import {sendLane} from "./supabase/functions/_shared/postona_autopilot/send_lane.ts";

Deno.test("missing SQL 25 blocks all sender paths; no fallback to the old queue",async()=>{
  for (const active of [["x"],["threads"],["x","threads"]]) {
    let lookups=0,starts=0,requests=0,unfiltered=0;
    const connect=async()=>({
      client:{async queryArray(q:{text:string;args?:unknown[]}) {
        if(q.text.includes("due_provider_runs_v2")){
          if (JSON.stringify(q.args)!==JSON.stringify([active,50])) throw Error("FILTER");
          lookups++;
          throw Object.assign(Error("missing candidate function"),{code:"42883"});
        }
        if(/due_runs_v2/u.test(q.text)){unfiltered++;throw Error("LEGACY_FALLBACK");}
        return {rows:[["0"]]};
      }},
      release:()=>Promise.resolve(),
    });
    const db=createDbSession({daily:connect,worker:connect} as never);
    const fail=async()=>{requests++;throw Error("UNEXPECTED_SEND");};
    let blocked=false;
    try {
      await sendLane({...db,sendSweep:async()=>{},purgeUnconfirmed:async()=>{},start:async()=>{starts++;throw Error("NO_START");}},
        active.includes("x")?createXSender(fail):undefined,
        active.includes("threads")?createThreadsSender(fail):undefined);
    } catch {blocked=true;}
    if(!blocked || lookups!==1 || starts || requests || unfiltered)throw Error("SQL25_REQUIRED");
  }
});
