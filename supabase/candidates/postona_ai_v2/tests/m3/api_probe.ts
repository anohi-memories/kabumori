// Independent M4b API contract, local disposable PG17 only.
import { Client } from 'jsr:@db/postgres@0.19.5';
import { createAutopilotApi } from './supabase/functions/_shared/postona_autopilot_api/api.ts';
import { createAutopilotDb } from './supabase/functions/_shared/postona_autopilot_api/db.ts';
import assert from 'node:assert/strict';
const [socket, port, raw] = Deno.args;
assert(/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/.test(socket));
const p=JSON.parse(raw);
let calls=0;
const db=createAutopilotDb(async()=>{
  calls++;
  const client=new Client({hostname:socket,host_type:'socket',port:Number(port),database:'postgres',user:'postgres',connection:{attempts:1}});
  try {await client.connect();} catch(e) {console.log('local connector failure',String(e));throw e;}
  return {client:{queryArray:async(query)=>{try{return await client.queryArray(query);}catch(e){console.log('local DB query failure',query.text,String(e));throw e;}}},release:()=>client.end()};
});
const api=createAutopilotApi({enabled:true,auth:{verify:async()=>({userId:p.user})},db:{call:async(...args)=>{const r=await db.call(...args);return r;}}});
const b64=(v: unknown)=>btoa(JSON.stringify(v)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const token=(extra={})=>[b64({alg:'HS256',typ:'JWT'}),b64({sub:p.user,session_id:p.session,role:'authenticated',is_anonymous:false,exp:Math.floor(Date.now()/1000)+600,...extra}),'c3ludGhldGlj'].join('.');
const call=(action:string,body:Record<string,unknown>={},auth:string|null=token(),brand=p.brand)=>api({method:'POST',authorization:auth===null?null:'Bearer '+auth,body:JSON.stringify({action,brand,...body})});
const ok=async(action:string,body:Record<string,unknown>={})=>{const r=await call(action,body);assert.equal(r.status,200,`${action}: ${JSON.stringify(r)}`);assert.equal(r.body.ok,true);console.log('PASS '+action);return r.body;};
const overview=async()=>((await ok('overview')).overview as {providers:{provider:string,state:string,settingsVersion:number}[],terms:{version:string,text:string}});
let v=await overview(); const provider=()=>v.providers.find(x=>x.provider==='x')!;
assert.equal(provider().state,'running');
assert.ok(v.terms.version && v.terms.text);
const settings={theme:'synthetic new theme',tone:'plain',perDay:2,start:'08:00',end:'12:00'};
await ok('save_with_consent',{provider:'x',settings,expectedSettingsVersion:provider().settingsVersion,termsVersion:v.terms.version});
v=await overview();const version=provider().settingsVersion;
await ok('enable',{provider:'x'});v=await overview();assert.equal(provider().state,'running');
await ok('pause',{scope:'x'});v=await overview();assert.equal(provider().state,'paused');
await ok('resume',{scope:'x'});v=await overview();assert.equal(provider().state,'running');
await ok('disable',{provider:'x'});v=await overview();assert.equal(provider().state,'off');
const time={from:new Date(Date.now()-86400000).toISOString(),to:new Date(Date.now()+86400000).toISOString()};
const posts=await ok('posts',time);assert.ok(Array.isArray(posts.posts));assert.equal(posts.posts.length,2,'actual persisted AI reservations');assert.ok(posts.posts.every((post:Record<string,unknown>)=>post.state==='scheduled'&&post.body==='synthetic M2 test'));
for(const action of ['overview','posts']){
 const r=await call(action,action==='posts'?time:{},token(),p.otherBrand);
 assert.deepEqual(r,{status:503,body:{ok:false,code:'STORE_UNAVAILABLE'}});console.log('KNOWN 31 §2.3 other brand '+action+' -> 503');
}
const forbiddenWrite=await call('pause',{scope:'all'},token(),p.otherBrand);assert.equal(forbiddenWrite.status,403,'other owner mutation rejected');
const before=calls;
for(const t of [null,token({exp:Math.floor(Date.now()/1000)-1}),token({is_anonymous:true})]){
 const r=await call('overview',{},t);assert.equal(r.status,401);
}
const stale=await call('save_with_consent',{provider:'x',settings,expectedSettingsVersion:version,termsVersion:'old-version'});
assert.deepEqual(stale,{status:409,body:{ok:false,code:'TERMS_CHANGED'}});assert.equal(calls,before,'invalid sessions and old terms do not call DB');
console.log('PASS missing/expired/anonymous and old consent version, zero DB calls');
