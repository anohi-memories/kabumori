// H1-only local rig. No real identity, remote provider, or production routing.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type { PgConnect } from "../../../../supabase/functions/_shared/postona_reservations/postgres_db.ts";
import { createAutopilotApi } from "../../../../supabase/functions/_shared/postona_autopilot_api/api.ts";
import { createAutopilotDb } from "../../../../supabase/functions/_shared/postona_autopilot_api/db.ts";
import { createDbSession } from "../../../../supabase/functions/_shared/postona_autopilot/db.ts";
import { generationLane } from "../../../../supabase/functions/_shared/postona_autopilot/generation_lane.ts";
import { sendLane } from "../../../../supabase/functions/_shared/postona_autopilot/send_lane.ts";
import { mockGenerator, mockXSender, mockThreadsSender } from "../../../../supabase/functions/_shared/postona_autopilot/fakes.ts";

const [socketDir, raw] = Deno.args;
assert(/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/u.test(socketDir));
const fixture = JSON.parse(raw) as { user: string; session: string; brand: string };
const PORT = 18781;
function connect(user: string): PgConnect {
  return async () => {
    const client = new Client({ hostname: socketDir, host_type: "socket", port: 5432, database: "postgres", user, connection: { attempts: 1 } });
    await client.connect();
    return { client, release: () => client.end() };
  };
}
async function query(text: string, args: unknown[] = []) {
  const s = await connect("postgres")();
  try { return (await s.client.queryArray({ text, args })).rows; }
  finally { await s.release(); }
}
assert.deepEqual(await query("SELECT current_setting('listen_addresses')='', inet_server_addr() IS NULL"), [[true, true]]);
const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
const token = [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: fixture.user, role: "authenticated", session_id: fixture.session, is_anonymous: false, exp: Math.floor(Date.now() / 1_000) + 3600 }), "c3ludGg"].join(".");
const api = createAutopilotApi({
  enabled: true,
  auth: { verify: (t: string) => Promise.resolve(t === token ? { userId: fixture.user } : null) } as never,
  db: createAutopilotDb(connect("h3_m2_person")),
});
const db = createDbSession({ daily: connect("h3_m2_daily"), worker: connect("h3_m2_worker") });
let loseSave = false;
let generated = 0, xSent = 0, containers = 0, threadsSent = 0;
let sequence = 0;
async function snapshot(label: string, detail: unknown = null) {
  const state = (await query(
    `SELECT jsonb_build_object(
      'settings',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',provider,'enabled',enabled,'version',settings_version,'theme',theme,'tone',tone,'frequency',frequency,'window',posting_window) ORDER BY provider) FROM postona_ai.settings_v2 WHERE user_id=$1),'[]'),
      'consent',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',provider,'revoked',revoked_at IS NOT NULL,'version',settings_version) ORDER BY provider,granted_at) FROM postona_ai.consents_v2 WHERE user_id=$1),'[]'),
      'controls',coalesce((SELECT jsonb_agg(to_jsonb(c)-'user_id'-'brand_id') FROM postona_ai.controls_v2 c WHERE user_id=$1),'[]'),
      'claims',coalesce((SELECT jsonb_agg(jsonb_build_object('state',state,'slot',slot_at,'reason',reason_code) ORDER BY slot_at) FROM postona_ai.generation_claims_v2 WHERE user_id=$1),'[]'),
      'reservations',coalesce((SELECT jsonb_agg(jsonb_build_object('provider',p,'state',status,'at',scheduled_at,'reason',outcome_code) ORDER BY p,scheduled_at) FROM (
          SELECT 'x' p,status,scheduled_at,outcome_code FROM postona_x_resv.reservations WHERE user_id=$1 AND ai_run_id IS NOT NULL
          UNION ALL SELECT 'threads',status,scheduled_at,outcome_code FROM postona_threads_resv.reservations WHERE user_id=$1 AND ai_run_id IS NOT NULL
      ) r),'[]'))::text`, [fixture.user],
  ))[0][0];
  const record = { sequence: ++sequence, label, detail, db: JSON.parse(String(state)), fakeCalls: { generated, xSent, containers, threadsSent } };
  console.log("RIG_STATE " + JSON.stringify(record));
  return record;
}
function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

const server = Deno.serve({ hostname: "127.0.0.1", port: PORT, onListen({ hostname, port }) {
  console.log(`RIG_READY ${hostname}:${port}`);
} }, async request => {
  const url = new URL(request.url);
  if (url.pathname === "/qa/bootstrap" && request.method === "GET") {
    const slot = String((await query("SELECT to_char((date_trunc('minute',clock_timestamp())+interval '3 minutes') AT TIME ZONE 'Asia/Tokyo','HH24:MI')"))[0][0]);
    await snapshot("bootstrap");
    return json({ brand: fixture.brand, token, slot });
  }
  if (request.headers.get("authorization") !== "Bearer " + token || request.method !== "POST") return json({ error: "TEST_AUTH_REQUIRED" }, 401);
  if (url.pathname === "/api") {
    const body = await request.text();
    const action = (JSON.parse(body) as { action?: string }).action ?? "unknown";
    const answer = await api({ method: "POST", authorization: request.headers.get("authorization"), body });
    await snapshot("api:" + action, { status: answer.status, lostReply: loseSave && action === "save_with_consent" && answer.status === 200 });
    if (loseSave && action === "save_with_consent" && answer.status === 200) {
      loseSave = false;
      // Commit has already completed. An errored HTTP response body simulates
      // a lost reply and exercises the real client's one-read/no-retry path.
      return new Response(new ReadableStream({ start(controller) { controller.error(new Error("SYNTHETIC_LOST_REPLY")); } }), { status: 200 });
    }
    return json(answer.body, answer.status);
  }
  if (url.pathname !== "/qa/control") return json({ error: "NOT_FOUND" }, 404);
  const { action } = await request.json();
  let result: unknown;
  try {
    switch (action) {
      case "generate":
        result = await generationLane(db, { generate(claim, signal) { generated++; return mockGenerator().generate(claim, signal); } });
        break;
      case "send": {
        const x = mockXSender(), threads = mockThreadsSender();
        result = await sendLane(db, { send(input, signal) { xSent++; return x.send(input, signal); } }, {
          create(input, signal) { containers++; return threads.create(input, signal); },
          publish(input, signal) { threadsSent++; return threads.publish(input, signal); },
        });
        break;
      }
      case "lose-next-save": loseSave = true; result = { armed: true }; break;
      case "checkpoint": result = { ok: true }; break;
      case "stop":
        await snapshot("server-stop");
        setTimeout(() => { void server.shutdown(); }, 100);
        return json({ ok: true });
      default: return json({ error: "INVALID_ACTION" }, 422);
    }
    const record = await snapshot("control:" + action, result);
    return json(record);
  } catch {
    return json({ error: "RIG_ACTION_FAILED" }, 500);
  }
});
await server.finished;
await snapshot("server-stopped");
console.log("RIG_STOPPED");
