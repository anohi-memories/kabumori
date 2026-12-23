// H3's independent transport observations. Only fake HTTP and the owned Unix socket.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import { createThreadsRefreshDb } from "./supabase/functions/_shared/postona_autopilot/threads_refresh_db.ts";
import { createThreadsRefreshHandler, POSTONA_AUTOPILOT_THREADS_REFRESH_ENABLED } from "./supabase/functions/_shared/postona_autopilot/threads_refresh_http.ts";
import { threadsRefreshLane, type ThreadsRefreshDb } from "./supabase/functions/_shared/postona_autopilot/threads_refresh_lane.ts";
import { handler as shipped } from "./supabase/functions/postona-autopilot-threads-refresh/index.ts";
import { WORKER_SECRET_HEADER } from "./supabase/functions/_shared/postona_autopilot/worker_http.ts";
import type { PgConnect } from "./supabase/functions/_shared/postona_reservations/postgres_db.ts";

const [mode,socket,raw] = Deno.args;
const key="synthetic-h3-threads-worker-01234567890";
const env={get:(name:string)=>{assert.equal(name,"POSTONA_AUTOPILOT_WORKER_SECRET");return key;}};
const req=(secret?:string)=>new Request("https://example.invalid/threads-refresh",{method:"POST",headers:secret===undefined?{}:{[WORKER_SECRET_HEADER]:secret}});
const counts=async(r:Response)=>{const result=await r.json();assert.deepEqual(Object.keys(result).sort(),["errors","processed"]);return result;};
if(mode==="entry"){
  let factories=0, calls=0;
  const deps={db:()=>{factories++;throw Error("unexpected DB");},transport:()=>{factories++;return async()=>{calls++;throw Error("unexpected transport");};}};
  assert.equal(POSTONA_AUTOPILOT_THREADS_REFRESH_ENABLED,false);
  const responses=[await shipped(req(key)),await createThreadsRefreshHandler(env,deps,true)(req()),
    await createThreadsRefreshHandler(env,deps,true)(req("wrong")),await createThreadsRefreshHandler(env,undefined,true)(req(key))];
  for(const r of responses)await counts(r);
  console.log(JSON.stringify({results:responses.map(r=>r.status),connections:factories,provider_calls:calls,response_keys_only_counts:true}));
}else{
  assert.match(socket,/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/);
  const config=JSON.parse(raw) as {accounts:string[]; operation?:string};
  const allowed=new Set<string>(config.accounts);
  let open=0, calls=0, dbDuringTransport=false, redirects=false, host="", lastOp="";
  const marker="h3_synthetic_raw_reply_marker";
  const newToken="h3-synthetic-renewed-credential-0000001";
  const connect:PgConnect=async()=>{
    const c=new Client({hostname:socket,port:5432,host_type:"socket",user:"h3_m6_refresh",database:"postgres",connection:{attempts:1}});
    await c.connect();open++;
    return {client:{queryArray:(q)=>c.queryArray(q)},release:async()=>{try{await c.end();}finally{open--;}}};
  };
  const real=createThreadsRefreshDb(connect);
  let lost=false, commitCalls=0, outcomeReads=0, storedArgs: unknown[]|undefined, commitResult:string|null=null;
  const initialTime=Date.now();
  let measuredTime=initialTime;
  const db:ThreadsRefreshDb={...real,candidates:async(limit)=>{
    // Real SQL candidate selection; restrict this test to its exact fixture accounts.
    return (await real.candidates(limit)).filter(a=>allowed.has(a));
  },begin:async(account,op)=>{lastOp=op;return await real.begin(account,op);},
  commit:async(...args)=>{
    commitCalls++;
    if(storedArgs)assert.deepEqual(args,storedArgs,"retry must reuse exact arguments");
    else storedArgs=args;
    if(mode==="retry_busy"&&commitCalls===1)return "busy";
    if(mode==="retry_busy_twice")return "busy";
    if(mode==="retry_deadline"){measuredTime=initialTime+60_000;return "busy";}
    if(mode==="retry_lost_started"&&commitCalls===1)throw Error(marker);
    if(mode==="retry_lease_lost")return "lease_lost";
    if(mode==="retry_account_changed")return "account_changed";
    if(mode==="retry_invalid_argument")return "invalid_argument";
    const result=await real.commit(...args);commitResult=result;
    if(mode==="commit_response_loss"&&!lost){lost=true;throw Error(marker);}
    return result;
  },outcome:async(op)=>{outcomeReads++;return await real.outcome(op);}};
  async function observeCredential(){
    const c=new Client({hostname:socket,port:5432,host_type:"socket",user:"postgres",database:"postgres",connection:{attempts:1}});
    await c.connect();
    try{
      const result=await c.queryArray({text:"SELECT md5(v.decrypted_secret),c.expires_at::text FROM public.threads_account_credential_custody c JOIN vault.decrypted_secrets v ON v.id=c.vault_secret_id WHERE c.social_account_id=$1",args:[config.accounts[0]]});
      assert.equal(result.rows.length,1);
      return JSON.stringify(result.rows[0]);
    } finally{await c.end();}
  }
  const before=mode==="success"?await observeCredential():null;
  let during:string|null=null;
  const fake=async(url:string,init:RequestInit)=>{
    calls++;const u=new URL(url);host=u.hostname;
    assert.equal(u.pathname,"/refresh_access_token");
    assert.equal(u.searchParams.get("grant_type"),"th_refresh_token");
    assert.ok(u.searchParams.get("access_token"));
    assert.equal(init.method,"GET");
    redirects=init.redirect!=="error";dbDuringTransport ||= open!==0;
    if(mode==="success")during=await observeCredential();
    if(mode==="late_result"){
      // Simulate a delayed provider reply: only this exact synthetic op
      // expires, through a different observer connection, then real sweep.
      const observer=new Client({hostname:socket,port:5432,host_type:"socket",user:"postgres",database:"postgres",connection:{attempts:1}});
      await observer.connect();
      try {
        await observer.queryArray({text:"UPDATE postona_ai.threads_refresh_ops_v2 SET started_at=statement_timestamp()-interval '61 seconds',lease_expires_at=statement_timestamp()-interval '1 second' WHERE id=$1 AND outcome='started'",args:[lastOp]});
      }finally{await observer.end();}
      assert.equal(await real.sweep(),1);
    }
    if(mode==="transport_loss")throw Error(marker);
    if(mode==="malformed")return new Response(marker,{status:200});
    if(mode==="190")return Response.json({error:{code:190,message:marker}},{status:400});
    if(["400","403","429","500","503"].includes(mode))return Response.json({error:{code:17,message:marker}},{status:Number(mode)});
    return Response.json({access_token:newToken,token_type:"bearer",expires_in:60*86400,marker});
  };
  let result;
  if(mode==="batch"){
    const response=await createThreadsRefreshHandler(env,{db:()=>db,transport:()=>fake},true)(req(key));
    assert.equal(response.status,200);result=await counts(response);
  }else{
    result=await threadsRefreshLane(db,fake,mode==="retry_deadline"?()=>measuredTime:Date.now);
  }
  assert.equal(open,0);
  const outcome=lastOp?await real.outcome(lastOp):null;
  const after=mode==="success"?await observeCredential():null;
  const atomicObserved=mode==="success"&&before===during&&before!==after&&outcome==="refreshed";
  console.log(JSON.stringify({result,calls,host,redirects,dbDuringTransport,operation:lastOp,outcome,commitCalls,outcomeReads,commitResult,atomicObserved}));
}
