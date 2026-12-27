// H4 candidate six. Synthetic input only.
import React, { useState } from 'react';
import { Button, SafeAreaView, Text, View } from 'react-native';
import { AutopilotPanel } from './src/features/autopilot/panel';
import { createAutopilotPort, createAutopilotFetchTransport } from './src/features/autopilot/port';
import { route, endpoint } from './entry';
import { manualTrial } from './manual';
const base=endpoint('http://127.0.0.1:55721');
async function post(path:string,body:unknown={}) {
  const r=await fetch(route(path),{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body)});
  if (!r.ok || r.url!==route(path)) throw Error('H4_LOCAL');
  return await r.json();
}
const steps=[
  ['架空の利用者を登録','/register'],['メールでログイン','/login'],['利用登録','/enroll'],
  ['試験用のXを接続','/connect'],['合成の案を1回生成','/generate'],
  ['停止後の送信0を確認','/check'],['すぐ投稿（同じ依頼を再確認）','/instant'],['手動予約','/book'],
  ['予約確認','/tick'],['接続を確認','/expiry'],['サービス退会','/withdraw'],['もう一度ログイン','/finish'],
];
export default function Journey() {
  const [index,next]=useState(0);
  const [panel,setPanel]=useState<React.ReactNode>(null);
  const [notice,show]=useState('');
  const [trial,setTrial]=useState<ReturnType<typeof manualTrial>|null>(null);
  const [busy,lock]=useState(false);
  const press=async()=>{
    try {
      lock(true);
      if(trial && index>=6 && index<=8){
        if(index===6)show(await trial.immediate());
        if(index===7){show('試験用X　｜　予約時刻を待っています');await trial.plan();show('1件配信');}
        if(index===8)show((await trial.refresh()).message);
        next(index+1);
        return;
      }
      const info=await post(steps[index][1]);
      if(index===3)setTrial(manualTrial(info.account,post));
      if(index===3) {
        const port=createAutopilotPort({brand:info.brand,getAccessToken:()=>Promise.resolve(info.token),
          transport:createAutopilotFetchTransport({supabaseUrl:base,anonKey:'sb_publishable_synthetic_rig',
          fetch:(target,init)=>{
            if(String(target)!==base+'/functions/v1/postona-autopilot-api')throw Error('BLOCKED');
            return fetch(route('/api'),{...init,redirect:'error'});
          }})});
        setPanel(<AutopilotPanel port={port} initialDraft={{theme:'架空の朝の散歩',tone:'plain',perDay:1,
          start:info.slot,end:info.end}} onConnection={()=>show('合成の接続のみ')} />);
      }
      if(index===5)setPanel(null);
      show(info.notice);
      next(index+1);
    } catch {show('条件未達。操作とローカル接続を確認してください。');}
    finally {lock(false);}
  };
  return <SafeAreaView style={{flex:1}}><View><Text>H4　合成データ専用</Text>
    {index<steps.length && <Button title={steps[index][0]} disabled={busy} onPress={press}/>}
    <Text>{notice}</Text></View>{panel}</SafeAreaView>;
}
