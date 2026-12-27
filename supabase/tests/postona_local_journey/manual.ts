// Use the fixed application's request builder and response discriminator.
import { singlePostRequest, singlePostResultOf, X_REFRESH_REQUIRED } from './src/features/manual-publish/single-post-contract';
import { sha256Hex } from './src/features/manual-publish/manual-publish-hash';
const REFRESH_MESSAGE = 'Xとの接続を更新しています。少し待ってから、もう一度お試しください。';
type Dispatch=(path:string,body?:unknown)=>Promise<any>;
const id=(n:number)=>'41000000-0000-4000-8000-'+String(n).padStart(12,'0');

// Only the synthetic actor. The application contract builds the signed request
// and parses the server response. Neither a token nor a network destination is supplied by the UI.
export function manualTrial(account:string,post:Dispatch) {
  function request(text:string,n:number) {
    return singlePostRequest({socialAccountId:account,clientRequestId:id(n),text:text,contentSha256:sha256Hex(text)});
  }
  return {
    async immediate(){
      const result=singlePostResultOf(200,await post('/instant',request('H4 now',1)));
      if(result.kind!=='sent' || !result.simulated)throw Error("NO_CONFIRMATION");
      return 'テスト用Xで受付を確認　｜　同じ送信IDで再確認しても1件';
    },
    async plan(){
      const note='H4 scheduled';
      const at=new Date(Date.now()+335000).toISOString();
      const reply=await post('/book',{action:'create',payload:{
        socialAccountId:account,clientBatchId:id(2),revision:1,mode:'manual_exact',band:null,
        items:[{draft_id:'trial23',scheduled_at:at,body:note,
          consent:{confirmed:true,content_sha256:sha256Hex(note)}}]}});
      return Date.now()+reply.delay;
    },
    async waitForSlot(due:number){
      await new Promise<void>(ok=>setTimeout(ok,Math.max(0,due-Date.now())+1350));
      await post('/tick');
    },
    async refresh(){
      const draft='H4 refresh';
      const response=await post('/expiry',request(draft,3));
      const result=singlePostResultOf(response.http,{ok:false,code:response.code});
      if(result.kind!=='refused' || result.code!==X_REFRESH_REQUIRED)throw Error("EXPECTED_REFRESH");
      return {draft,message:REFRESH_MESSAGE};
    }
  };
}
