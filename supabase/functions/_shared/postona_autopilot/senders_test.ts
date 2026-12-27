import assert from "node:assert/strict";
import { createXSender } from "./x_sender.ts";
import { createThreadsSender } from "./threads_sender.ts";
import { sendLane } from "./send_lane.ts";
import { mockXSender } from "./fakes.ts";
import { abortable, type DbSession, type Outcome } from "./contracts.ts";
import { X_CREATE_POST_URL } from "../postona_reservations/x_publisher.ts";
import type { FetchLike } from "../social/threads_publish_contract.ts";

const token = "synthetic-credential-never-log";
const body = "synthetic 投稿本文";
const responseSecret = "synthetic-provider-response-never-log";
const signal = () => new AbortController().signal;
function redacted(value: unknown) {
  const serialized = JSON.stringify(value);
  for (const secret of [token, body, responseSecret]) assert.ok(!serialized.includes(secret));
}

type XCase = {name: string; response: () => Promise<Response>; state: Outcome["state"]; code?: string; abort?: boolean};
const xCases: XCase[] = [
  {name:"201",response:()=>Promise.resolve(Response.json({data:{id:"1234567890123456789",text:responseSecret}},{status:201})),state:"published"},
  {name:"201 unreadable",response:()=>Promise.resolve(new Response(responseSecret,{status:201})),state:"uncertain"},
  {name:"201 number id",response:()=>Promise.resolve(Response.json({data:{id:123}},{status:201})),state:"uncertain"},
  {name:"201 invalid id",response:()=>Promise.resolve(Response.json({data:{id:"0"}},{status:201})),state:"uncertain"},
  ...[400,401,403,429].map(status=>({name:String(status),response:()=>Promise.resolve(new Response(responseSecret,{status})),state:"failed" as const,code:"X_REJECTED_"+status})),
  ...[500,503,302,307,200].map(status=>({name:String(status),response:()=>Promise.resolve(new Response(responseSecret,{status,headers:{location:"https://never-follow.invalid"}})),state:"uncertain" as const})),
  {name:"connection loss",response:()=>Promise.reject(new Error(token+body+responseSecret)),state:"uncertain"},
  {name:"timeout even ignoring signal",response:()=>new Promise(()=>{}),state:"uncertain",abort:true},
];
for(const t of xCases) {
  Deno.test("X once: "+t.name,async()=>{
    const controller=new AbortController();
    let calls=0;
    const sender=createXSender((url,init)=>{
      calls++;
      assert.equal(url,X_CREATE_POST_URL);
      assert.equal(init?.method,"POST");
      assert.equal(init?.redirect,"error");
      assert.equal(new Headers(init?.headers).get("authorization"),"Bearer "+token);
      assert.deepEqual(JSON.parse(String(init?.body)),{text:body});
      assert.ok(init?.signal);
      if(t.abort) setTimeout(()=>controller.abort(),5);
      return t.response();
    });
    const result=await sender.send({body,accessToken:token},controller.signal);
    assert.equal(calls,1);
    assert.equal(result.state,t.state);
    if(t.code) assert.equal(result.code,t.code);
    if(t.state==="published") assert.equal(result.providerPostId,"1234567890123456789");
    else assert.equal(result.providerPostId,null);
    redacted(result);
  });
}
Deno.test("X pre-abort and invalid token are refused before transport",async()=>{
  let calls=0;
  const sender=createXSender(()=>{calls++;throw new Error("unexpected");});
  const abort=new AbortController();abort.abort();
  assert.equal((await sender.send({body,accessToken:token},abort.signal)).state,"failed");
  assert.equal((await sender.send({body,accessToken:""},signal())).state,"failed");
  assert.equal(calls,0);
});

const user="1234567", container="88888", media="99999";
const reservation="00000000-0000-4000-8000-000000000001";
type Step = { method: string; path: string; result: () => Response | Promise<Response> };
const result = (data:unknown,status=200) => () => Response.json(data,{status});
const create = (reply:Step["result"]=result({id:container})) : Step => ({method:"POST",path:`/v1.0/${user}/threads`,result:reply});
const status = (state:string,reply:Step["result"]=result({id:container,status:state})) : Step => ({method:"GET",path:`/v1.0/${container}`,result:reply});
const publish = (reply:Step["result"]=result({id:media})) : Step => ({method:"POST",path:`/v1.0/${user}/threads_publish`,result:reply});
const read = (id=media,owner=user) : Step => ({method:"GET",path:`/v1.0/${media}`,result:result({id,owner:{id:owner},permalink:"https://www.threads.net/@synthetic/post/xxx"})});
function scripted(steps:Step[]) {
  let calls=0,publications=0;
  const fetch:FetchLike=async(input,init)=>{
    const step=steps[calls++];
    const url=new URL(input);
    assert.ok(step,"unexpected request");
    assert.equal(url.origin,"https://graph.threads.net");
    assert.equal(url.pathname,step.path);
    assert.equal(init?.method,step.method);
    assert.equal(init?.redirect,"error");
    assert.ok(init?.signal);
    if(step.method==="POST") {
      const fields=new URLSearchParams(String(init?.body));
      assert.equal(fields.get("access_token"),token);
      assert.equal(fields.has("auto_publish_text"),false);
      if(url.pathname.endsWith("/threads_publish")) {
        publications++;
        assert.equal(fields.get("creation_id"),container);
      } else {
        assert.equal(fields.get("text"),body);
      }
    }
    return await step.result();
  };
  return {fetch,calls:()=>calls,pubs:()=>publications};
}
function localDb(allowed:boolean, completions:Outcome[], onCheck:()=>void):DbSession {
  const none=()=>Promise.resolve();
  const ok=()=>Promise.resolve({code:"ok"});
  return {
    generationSweep:none,claim:()=>Promise.resolve([]),save:ok,fail:ok,sendSweep:none,purgeUnconfirmed:none,
    due:()=>Promise.resolve([{provider:"threads",runId:reservation}]),
    start:()=>Promise.resolve({code:"ok",reservationId:reservation,body}),
    credential:()=>Promise.resolve({code:"ok",accessToken:token}),
    threadsIdentity:()=>Promise.resolve({code:"ok",threadsUserId:user}),
    publishCheck:()=>{onCheck();return Promise.resolve({code:allowed?"ok":"STOPPED_AFTER_START"});},
    complete:(_id,_attempt,o)=>{completions.push(o);return ok();},
  };
}
const broken=()=>Promise.reject(new Error(token+body+responseSecret));
const threadCases: {name:string;steps:Step[];allowed:boolean;pubs:number;state:Outcome["state"];checks:number}[]=[
  {name:"confirmed",steps:[create(),status("FINISHED"),publish(),read()],allowed:true,pubs:1,state:"published",checks:1},
  {name:"container rejected",steps:[create(result({error:{message:responseSecret,code:190}},400))],allowed:true,pubs:0,state:"failed",checks:0},
  {name:"container lost",steps:[create(broken)],allowed:true,pubs:0,state:"failed",checks:0},
  {name:"container not ready",steps:[create(),status("IN_PROGRESS"),status("IN_PROGRESS"),status("IN_PROGRESS")],allowed:true,pubs:0,state:"failed",checks:0},
  {name:"container error",steps:[create(),status("ERROR")],allowed:true,pubs:0,state:"failed",checks:0},
  {name:"container expired",steps:[create(),status("EXPIRED")],allowed:true,pubs:0,state:"failed",checks:0},
  {name:"container already published",steps:[create(),status("PUBLISHED")],allowed:true,pubs:0,state:"uncertain",checks:0},
  {name:"stop before publish",steps:[create(),status("FINISHED")],allowed:false,pubs:0,state:"failed",checks:1},
  {name:"disconnect after publish",steps:[create(),status("FINISHED"),publish(broken)],allowed:true,pubs:1,state:"uncertain",checks:1},
  {name:"public refusal",steps:[create(),status("FINISHED"),publish(result({error:{message:responseSecret}},403))],allowed:true,pubs:1,state:"uncertain",checks:1},
  {name:"wrong readback id",steps:[create(),status("FINISHED"),publish(),read("99998")],allowed:true,pubs:1,state:"uncertain",checks:1},
  {name:"wrong readback owner",steps:[create(),status("FINISHED"),publish(),read(media,"7654321")],allowed:true,pubs:1,state:"uncertain",checks:1},
  {name:"readback disconnect",steps:[create(),status("FINISHED"),publish(),{...read(),result:broken}],allowed:true,pubs:1,state:"published",checks:1},
  {name:"readback 503",steps:[create(),status("FINISHED"),publish(),{...read(),result:result({error:{message:responseSecret}},503)}],allowed:true,pubs:1,state:"published",checks:1},
  {name:"readback malformed",steps:[create(),status("FINISHED"),publish(),{...read(),result:()=>new Response(responseSecret)}],allowed:true,pubs:1,state:"published",checks:1},
  {name:"readback missing id",steps:[create(),status("FINISHED"),publish(),{...read(),result:result({owner:{id:user}})}],allowed:true,pubs:1,state:"published",checks:1},
  {name:"publish response malformed",steps:[create(),status("FINISHED"),publish(()=>new Response(responseSecret))],allowed:true,pubs:1,state:"uncertain",checks:1},
];
for(const t of threadCases) {
  Deno.test("Threads: "+t.name,async()=>{
    const transport=scripted(t.steps);
    const completions:Outcome[]=[];
    let checks=0;
    const sender=createThreadsSender(transport.fetch,{sleep:()=>Promise.resolve()});
    const db=localDb(t.allowed,completions,()=>{
      checks++;
      assert.equal(transport.pubs(),0,"check is before actual public write");
    });
    const report=await sendLane(db,mockXSender(),sender);
    assert.equal(checks,t.checks);
    assert.equal(transport.pubs(),t.pubs);
    assert.equal(transport.calls(),t.steps.length);
    assert.equal(completions.length,1);
    assert.equal(completions[0].state,t.state);
    if(t.state==="published") assert.equal(completions[0].providerPostId,media);
    else assert.equal(completions[0].providerPostId,null);
    redacted(completions); redacted(report);
  });
}
Deno.test("Threads failed prep exposes a fixed code only",async()=>{
  const sender=createThreadsSender(()=>Promise.reject(new Error(token+body+responseSecret)));
  await assert.rejects(sender.create({body,accessToken:token,threadsUserId:user},signal()),(e:unknown)=>{
    assert.equal(String(e),"Error: THREADS_PREPUBLISH_FAILED");redacted(String(e));return true;
  });
});

Deno.test("X response body timeout cannot become confirmed",async()=>{
  const controller=new AbortController();let calls=0;
  const sender=createXSender(()=>{calls++;setTimeout(()=>controller.abort(),5);return Promise.resolve(new Response(new ReadableStream({pull(){}}),{status:201}));});
  assert.equal((await sender.send({body,accessToken:token},controller.signal)).state,"uncertain");
  assert.equal(calls,1);
});
Deno.test("Threads abort during prep ignores a late transport, never publishes",async()=>{
  const controller=new AbortController();let calls=0;
  const sender=createThreadsSender((_url,init)=>{
    calls++;assert.ok(init?.signal);setTimeout(()=>controller.abort(),5);return new Promise(()=>{});
  });
  await assert.rejects(sender.create({body,accessToken:token,threadsUserId:user},controller.signal),/THREADS_PREPUBLISH_FAILED/);
  assert.equal(calls,1);
});
Deno.test("Threads abort after public write remains uncertain, no readback or retry",async()=>{
  const controller=new AbortController();let calls=0;
  const sender=createThreadsSender((url,init)=>{
    calls++;assert.match(url,/threads_publish$/);assert.ok(init?.signal);
    setTimeout(()=>controller.abort(),5);return new Promise(()=>{});
  });
  const result=await sender.publish({containerId:container,accessToken:token,threadsUserId:user},controller.signal);
  assert.equal(result.state,"uncertain");assert.equal(calls,1);
});

Deno.test("abort before scheduled transport invocation never starts the transport",async()=>{
  const controller=new AbortController();let calls=0;
  const pending=abortable(controller.signal,()=>{calls++;return Promise.resolve("unexpected");});
  controller.abort();
  await assert.rejects(pending,/SEND_ABORTED/);
  assert.equal(calls,0);
});

Deno.test("Threads deadline after valid publication preserves the id without retry", async () => {
  const controller = new AbortController();
  let posts = 0, reads = 0;
  const sender = createThreadsSender((url, init) => {
    assert.ok(init?.signal);
    if (init.method === "POST") {
      posts++;
      assert.match(url, /threads_publish$/);
      return Promise.resolve(Response.json({ id: media }));
    }
    reads++;
    setTimeout(() => controller.abort(), 5);
    return new Promise(() => {});
  });
  const outcome = await sender.publish({ containerId: container, accessToken: token, threadsUserId: user }, controller.signal);
  assert.deepEqual(outcome, { state: "published", providerPostId: media, code: null });
  assert.deepEqual([posts, reads], [1, 1]);
  redacted(outcome);
});
