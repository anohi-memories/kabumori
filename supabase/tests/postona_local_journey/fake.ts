/** The only SNS and AI ports accepted by this disposable build. No URL is fetched here. */
export const stats = { ai: 0, send: 0, revoke: 0, refused: 0 };
export function posts(providers: readonly string[]) {
  if (!providers.length || !providers.every((x) => x === "x" || x === "threads")) {
    throw Error("unsupported synthetic provider");
  }
  return providers.map((provider) => ({provider, body: "合成の朝の散歩本文"}));
}

export async function fakeAi(input: string | Request | URL, init?: RequestInit) {
  if (String(input) !== "https://api.openai.com/v1/responses" || init?.method !== "POST") {
    throw Error("NO_OTHER_PROVIDER");
  }
  init.signal?.throwIfAborted();
  const items: {provider:string;theme:string}[]=init?.body
    ? JSON.parse(JSON.parse(String(init.body)).input).materials : [{provider:"x",theme:"test"}];
  const selected=posts(items.map(item=>item.provider));
  const text=JSON.stringify({posts:selected.map((post,i)=>({
    ...post,body:post.body+" "+items[i].theme+" "+post.provider
  }))});
  stats.ai++;
  return Response.json({status:"completed",model:"gpt-6-luna",
    usage:{input_tokens:100,output_tokens:30},output:[{content:[{type:"output_text",text}]}]});
}

export function refuseSend(): never {
  stats.send++;
  throw Error("UNEXPECTED_SEND");
}

// Strictly in-process. No HTTP server, redirects, DNS or external fallbacks.
export function fakeRevoke(url: URL, method: string) {
  if (url.href !== "https://api.x.com/2/oauth2/revoke" || method !== "POST") {
    stats.refused++;
    throw Error("OUTSIDE_JOURNEY");
  }
  stats.revoke++;
  return Response.json({});
}


// The sole mock transport has no network implementation. IDs and counts only.
export const received: string[] = [];
export async function fakeX(input: string, init?: RequestInit) {
  if (input !== "https://api.x.com/2/tweets" || init?.method !== "POST") throw Error("REFUSED_X");
  const id = String(700000001 + received.length);
  received.push(id);
  return Response.json({ data: { id } }, { status: 201 });
}

export function localOrigin(url: URL) {
  return url.origin === "http://127.0.0.1:55721" && !url.username && !url.password;
}

type Arrival={provider:string;body:string;lost:boolean;at:number};
export const arrivals:Arrival[]=[];
const containers=new Map<string,{body:string;user:string}>();
const owners=new Map<string,string>();
export const wire={x:0,create:0,status:0,publish:0,read:0,rejected:0};

function accepted(provider:string,body:string) {
  const lost=body.includes("返信切断");
  arrivals.push({provider,body,lost,at:Date.now()});
  if(lost) throw new TypeError("SYNTHETIC_LOST_REPLY");
}
function rejectPort():never {
  wire.rejected++;
  throw Error("UNEXPECTED_REQUEST");
}
// HTTP boundary only. No fallback, no credentials or request URLs in the audit.
export async function sns(input:string, init?:RequestInit):Promise<Response> {
  init?.signal?.throwIfAborted();
  const url=new URL(input);
  if (input==="https://api.x.com/2/tweets" && init?.method==="POST") {
    const text=JSON.parse(String(init.body)).text;
    if(typeof text!=="string" || !text || !new Headers(init.headers).has("authorization")) return rejectPort();
    wire.x++;
    accepted("x",text);
    return Response.json({data:{id:String(710000000+wire.x)}},{status:201});
  }
  if(url.origin!=="https://graph.threads.net" || url.username || url.password) return rejectPort();
  const path=/^\/v1\.0\/([1-9][0-9]*)(?:\/(threads|threads_publish))?$/u.exec(url.pathname);
  if(!path) return rejectPort();
  const [,id,operation]=path;
  if(init?.method==="GET" && !operation && url.searchParams.has("access_token")){
    if(containers.has(id)){
      wire.status++;
      return Response.json({id,status:"FINISHED"});
    }
    if(owners.has(id)){
      wire.read++;
      return Response.json({id,owner:{id:owners.get(id)},permalink:"https://www.threads.net/@synthetic/post/example"});
    }
  }
  const form=new URLSearchParams(String(init?.body));
  if(init?.method!=="POST" || !form.has("access_token") || url.search) return rejectPort();
  if(operation==="threads" && form.get("media_type")==="TEXT" && form.get("text")){
    const key=String(810000000+(++wire.create));
    containers.set(key,{body:form.get("text")!,user:id});
    return Response.json({id:key});
  }
  if(operation==="threads_publish"){
    const item=containers.get(form.get("creation_id")??"");
    if(!item || item.user!==id) return rejectPort();
    const post=String(910000000+(++wire.publish));
    owners.set(post,id);
    accepted("threads",item.body);
    return Response.json({id:post});
  }
  return rejectPort();
}
