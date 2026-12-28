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
