// Independent design 42 §1 plus inherited 39 §2.1; no H4 test oracle.
// Runs the actual generation validation against a single synthetic AI response.
import assert from 'node:assert/strict';
import {createSyntheticAutopilotGenerator} from './supabase/functions/_shared/postona_autopilot/generator.ts';
import type {BudgetGuard} from './supabase/functions/_shared/ai_provider/budget.ts';
import type {Claim} from './supabase/functions/_shared/postona_autopilot/contracts.ts';

const cases: [string,boolean][] = [
  ['詳しくはexample.aiへ',false], ['公式はfoo.ioです',false],
  ['新しいmyapp.appを公開',false], ['163.com',false],
  ['youtu.be',false], ['amzn.to',false], ['discord.gg',false], ['lin.ee',false],
  ['OK.AIの話',false], ['foo.so',false], ['foo.im',false], ['foo.cc',false],
  ['foo.fm',false], ['foo.eu',false], ['foo.link',false], ['foo.page',false],
  ['foo.store',false], ['foo.news',false], ['alpha-123.ai',false],
  ['日本語.jp',false], ['日本語.org',false], ['123.net',false], ['123.jp',false],
  ['数字123.net',false], ['数123.ai',true], ['1.AIを使う',true], ['2.TVを見る',true],
  ['3.App',true], ['今日は休み.AIの話をします',true], ['1.朝ごはん',true],
  ['Mr.田中さん',true], ['散歩.楽しかった',true], ['data: ',true],
  ['晴れた朝の散歩',true], ['https://example.com',false],
  ['ｈｔｔｐｓ：／／example.com',false], ['www.example.jp',false], ['mailto:a@example.jp',false],
  ['xn--example.jp',false], ['192.0.2.1',true], ['192.0.2.1/path',false],
  ['192.0.2.1:80',false], ['a\u200Bb.com',false], ['ａｂｃ．ｃｏｍ',false],
  ['α.ai',false], ['abc123.aiへ',false],
];
const claim:Claim={claimId:crypto.randomUUID(),slotAt:'2026-12-23T00:00:00Z',items:[{provider:'x',theme:'synthetic',tone:'plain'}]};
const results=[];
for(const [body,expected] of cases){
  let calls=0;
  const budget:BudgetGuard={reserve:async(_ctx,amount)=>({allowed:true,reservation:{id:crypto.randomUUID(),limitIds:[],reservedUsd:amount}}),
    markSent:async()=>{},settle:async()=>{},release:async()=>{}};
  const generator=createSyntheticAutopilotGenerator({
    feature:{enabled:true,revision:'synthetic-v1',provider:'openai',model:'gpt-6-luna',reasoningEffort:'low',
      maxOutputTokens:1200,timeoutMs:10000,maxAttempts:1,maxCostUsdPerOperation:0.5,maxInputBytes:8000,entitlements:['postona:x_autopost']},
    context:{read:async()=>({x:[]})},budgetForClaim:async()=>budget,
    fakeReadEnv:()=> "synthetic-only-token-123456789",fakeFetch:async(input,init)=>{
      calls++;assert.equal(input,'https://api.openai.com/v1/responses');assert.equal(init?.method,'POST');
      return Response.json({status:'completed',model:'gpt-6-luna',usage:{input_tokens:100,output_tokens:30},
        output:[{content:[{type:'output_text',text:JSON.stringify({posts:[{provider:'x',body}]})}]}]});
    }});
  let actual=false;
  try{assert.deepEqual(await generator.generate(claim,new AbortController().signal),[{provider:'x',body}]);actual=true;}
  catch(e){assert.equal(String(e),'Error: GENERATION_FAILED');}
  assert.equal(calls,1);
  results.push({body,expected,actual,result:actual===expected?'PASS':'FAIL'});
}
console.log(JSON.stringify({results,passed:results.filter(r=>r.result==='PASS').length,total:results.length},null,2));
if(results.some(r=>r.result==='FAIL'))Deno.exit(1);
