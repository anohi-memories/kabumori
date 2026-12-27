import assert from "node:assert/strict";
import { createSinglePostHandler } from "../postona_reservations/single_post.ts";
const user = "11111111-1111-4111-8111-111111111111";
const session = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const authorization = "Bearer " + btoa('{"alg":"HS256"}') + "." + btoa(JSON.stringify({sub:user,session_id:session,is_anonymous:false})).replace(/=+$/u,"") + ".synthetic";
for (const code of ["POSTONA_RESV_SERVICE_BUSY", "POSTONA_RESV_X_REFRESH_REQUIRED", "POSTONA_RESV_X_DAILY_LIMIT"]) {
  Deno.test(code + " returns 409 before credential/send", async () => {
    let calls=0;
    const handler=createSinglePostHandler({enabled:true,transport:"simulated",auth:{verify:()=>Promise.resolve({userId:user})},
      db:{call:()=>{calls++;return Promise.resolve({ok:false,code});}},
      credentials:{available:true,credentialFor:()=>{throw new Error("must not read");}},
      publisherFor:()=>{throw new Error("must not send");}});
    const body=JSON.stringify({socialAccountId:"sa_test",clientRequestId:requestId,text:"synthetic",consent:{confirmed:true,contentSha256:"a".repeat(64)}});
    assert.deepEqual(await handler({method:"POST",authorization,body}),{status:409,body:{ok:false,code}});
    assert.equal(calls,1);
    assert.deepEqual(await handler({method:"POST",authorization,body:JSON.stringify({readiness:{socialAccountId:"sa_test"}})}),{status:409,body:{ok:false,code}});
  });
}
