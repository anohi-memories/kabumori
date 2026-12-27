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
  const text = JSON.stringify({posts:posts(["x"])});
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
