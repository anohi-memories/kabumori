import { fakeAi, fakeRevoke, localOrigin, posts, refuseSend, stats } from "./fake.ts";
function check(ok: boolean) { if (!ok) throw Error("assertion"); }
Deno.test("only the journey origin", () => {
  check(localOrigin(new URL("http://127.0.0.1:55721")));
  for (const origin of ["https://127.0.0.1:55721","http://127.0.0.1:55722",
    "http://127.0.0.1:55721.local.invalid","http://localhost:55721",
    "http://x@127.0.0.1:55721","http://[::1]:55721","https://example.invalid"]) {
    try { if (localOrigin(new URL(origin))) throw Error("accepted"); }
    catch (e) { if (!(e instanceof TypeError)) throw e; }
  }
});
Deno.test("one fake response and no external fallback", async () => {
  const answer = await fakeAi("https://api.openai.com/v1/responses",{method:"POST"});
  const item = await answer.json();
  check(item.status === "completed");
  check(JSON.parse(item.output[0].content[0].text).posts[0].provider === "x");
  const ok = fakeRevoke(new URL("https://api.x.com/2/oauth2/revoke"),"POST");
  check(ok.status === 200 && stats.revoke===1 && stats.ai===1 && stats.send===0);
  for (const fail of [() => posts(["outside"]), () => fakeRevoke(new URL("https://example.invalid"),"POST"),
    () => fakeAi("https://example.invalid"), refuseSend]) {
    let failed=false;
    try { await fail(); } catch { failed=true; }
    check(failed);
  }
  check(stats.send===1 && stats.refused===1 && stats.ai===1);
});

import { endpoint,route } from "./entry.ts";
Deno.test("exact disposable endpoint and fixed actions",()=>{
  check(route("/register")==="http://127.0.0.1:55721/register");
  for(const bad of ["http://127.0.0.1:55721/","http://localhost:55721","https://127.0.0.1:55721",
                   "/register?url","/api/..","//outside.invalid","/api#frag"]) {
    let blocked=false;
    try { if(bad.startsWith("/")) route(bad); else endpoint(bad); } catch {blocked=true;}
    check(blocked);
  }
});
