// Design 39 §3. Explicit fixture only. No listeners, OAuth, SNS or AI transports.
import assert from 'node:assert/strict';
import { Client } from 'jsr:@db/postgres@0.19.5';
import { createDbSession } from './supabase/functions/_shared/postona_autopilot/db.ts';
import { createMaintenanceHandler, WORKER_SECRET_HEADER, POSTONA_AUTOPILOT_MAINTENANCE_ENABLED,
  POSTONA_AUTOPILOT_ENABLED, POSTONA_AUTOPILOT_REAL_SEND_ENABLED } from './supabase/functions/_shared/postona_autopilot/worker_http.ts';
import type { MaintenanceDb } from './supabase/functions/_shared/postona_autopilot/maintenance_lane.ts';
import { handler as shipped } from './supabase/functions/postona-autopilot-maintenance/index.ts';
import type { PgConnect } from './supabase/functions/_shared/postona_reservations/postgres_db.ts';

const key = 'h3-synthetic-maintenance-key-0123456789';
const env = {get: (name: string) => {assert.equal(name, 'POSTONA_AUTOPILOT_WORKER_SECRET'); return key;}};
const request = (secret: string|null=key, method='POST') => new Request('https://example.invalid/maintenance', {
  method, headers: secret===null ? {} : {[WORKER_SECRET_HEADER]: secret},
});
async function expect(response: Response, status: number, processed: number, errors: number) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(), {processed,errors});
}
const [socket, port, processed] = Deno.args;
if(socket){
  assert.match(socket,/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/);
  assert.equal(port,'5432');
  const statements:string[]=[];
  let sessions=0, released=0;
  function connect(role:string):PgConnect{return async()=>{
    sessions++;
    const client=new Client({hostname:socket,host_type:'socket',port:Number(port),database:'postgres',user:role,connection:{attempts:1}});
    await client.connect();
    return {client:{queryArray:async(q)=>{statements.push(q.text);return await client.queryArray(q);}},
      release:async()=>{released++;await client.end();}};
  };}
  const db=createDbSession({daily:connect('h3_m2_daily'),worker:connect('h3_m2_worker')});
  await expect(await createMaintenanceHandler(env,{db:()=>db.maintenance},true)(request()),200,Number(processed),0);
  assert.equal(sessions,released);
  const selects=statements.filter(s=>s.startsWith('SELECT'));
  assert.deepEqual(selects.slice(-3),[
    'SELECT to_jsonb(postona_ai.generation_sweep_v2())::text',
    'SELECT postona_ai.sweep_v2(clock_timestamp())::text',
    'SELECT postona_ai.generation_ledger_recover_v2(100)::text',
  ]);
  assert.equal(selects.length,Number(processed)===207?6:4);
  assert.ok(selects.slice(0,-3).every(s=>s==='SELECT to_jsonb(postona_ai.unconfirmed_purge_v2(100))::text'));
  assert.equal(statements.filter(s=>s==='SET LOCAL ROLE postona_ai_daily_runner').length,2);
  assert.equal(statements.filter(s=>s==='SET LOCAL ROLE postona_resv_worker').length,selects.length-2);
  console.log('PASS real maintenance adapter '+processed+' counts, exact sweeps and ledger recovery, all sessions released');
}else{
  assert.equal(POSTONA_AUTOPILOT_MAINTENANCE_ENABLED,false);
  assert.equal(POSTONA_AUTOPILOT_ENABLED,false);
  assert.equal(POSTONA_AUTOPILOT_REAL_SEND_ENABLED,false);
  let factories=0;
  const factory=():MaintenanceDb=>{factories++;return {purgeExpiredEvidence:async()=>0,sweepGeneration:async()=>0,sweepSend:async()=>0,recoverGenerationLedger:async()=>0};};
  await expect(await shipped(request()),503,0,1);
  await expect(await createMaintenanceHandler(env,{db:factory})(request()),503,0,1);
  const handler=createMaintenanceHandler(env,{db:factory},true);
  await expect(await handler(request(null)),401,0,1);
  await expect(await handler(request('wrong')),401,0,1);
  await expect(await handler(request(key,'GET')),405,0,1);
  await expect(await createMaintenanceHandler({get:()=>undefined},{db:factory},true)(request()),503,0,1);
  await expect(await createMaintenanceHandler({get:()=> 'short'},{db:factory},true)(request()),503,0,1);
  await expect(await createMaintenanceHandler(env,undefined,true)(request()),503,0,1);
  assert.equal(factories,0);
  await expect(await handler(request()),200,0,0);
  assert.equal(factories,1);
  console.log('PASS shipped gate, key/method/no-deps, no premature DB factory');
  for(const failure of ['purge','generation','send','recover','none','invalid-count','batch-cap']){
    const trace:string[]=[];
    const value=async(name:string,n:number)=>{
      trace.push(name);
      if(failure===name)throw Error('synthetic-private-marker '+key);
      return n;
    };
    const db:MaintenanceDb={
      purgeExpiredEvidence:()=>value('purge',failure==='batch-cap'?100:failure==='invalid-count'?101:7),
      sweepGeneration:()=>value('generation',3),
      sweepSend:()=>value('send',2),
      recoverGenerationLedger:()=>value('recover',1),
    };
    const count=failure==='batch-cap'?20:1;
    const want=(failure==='purge'||failure==='invalid-count'?0:failure==='batch-cap'?2000:7)+(failure==='generation'?0:3)+(failure==='send'?0:2)+(failure==='recover'?0:1);
    await expect(await createMaintenanceHandler(env,{db:()=>db},true)(request()),200,want,failure==='none'?0:1);
    assert.deepEqual(trace,[...Array(count).fill('purge'),'generation','send','recover']);
    console.log('PASS independent sweeps '+failure);
  }
}
