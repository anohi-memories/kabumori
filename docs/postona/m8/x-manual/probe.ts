// Synthetic fixtures only. Real local database adapters, Unix socket only, fake provider.
import { createRequire } from "node:module";
import type { PgConnect } from "../../../../supabase/functions/_shared/postona_reservations/postgres_db.ts";
import { manualXSource } from "../../../../supabase/functions/_shared/postona_reservations/x_manual_source.ts";
import { createSinglePostDb } from "../../../../supabase/functions/_shared/postona_reservations/single_post_db.ts";
import { createSinglePostHttpHandler } from "../../../../supabase/functions/postona-x-single-post/http.ts";
import { createWorkerHandler } from "../../../../supabase/functions/postona-x-reservation-worker/http.ts";
import assert from "node:assert/strict";

const { Client } = createRequire(import.meta.url)(Deno.args[1]) as {
  Client: new (options: Record<string, unknown>) => {
    connect(): Promise<void>;
    end(): Promise<void>;
    query(options: { text: string; values?: unknown[]; rowMode: "array" }): Promise<{ rows: unknown[][] }>;
  };
};
const [socket] = Deno.args;
const raw = await new Response(Deno.stdin.readable).text();
assert(/^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/u.test(socket));
type Person = { user: string; session: string; brand: string; x: string; threads: string };
const profiles = (JSON.parse(raw) as { profiles: string[] }).profiles;
const fixture = JSON.parse(raw) as Person & {
  only: Person;
  busy: Person;
  lost: Person;
  legacy: Person;
  ai: Person;
  g0: Person;
  g1: Person;
  g2: Person;
  other: Person;
};
const trace: string[] = [];
function connect(user: string): PgConnect {
  return async () => {
    const client = new Client({
      host: socket,
      port: 5432,
      database: "postgres",
      user,
      ssl: false,
      connectionTimeoutMillis: 5000,
    });
    trace.push("open");
    await client.connect().catch((error) => {
      trace.push(error instanceof Error ? error.name.replace(/[^A-Za-z]/g, "").slice(0, 22) : "other");
      throw Error("connect");
    });
    trace.push("open-ok");
    return {
      client: {
        queryArray: ({ text, args }) =>
          client.query({ text, values: args, rowMode: "array" }).catch((error) => {
            trace.push(
              "sql-" + text.split(" ")[0].replace(/[^A-Z]/g, "").slice(0, 12) + "-" +
                (/^[A-Z0-9]{5}$/u.test(error.code) ? error.code : "error"),
            );
            // Match deno-postgres' PostgreSQL error shape; only the refusal code crosses this seam.
            throw { fields: { code: error.code, message: error.message } };
          }),
      },
      release: () => client.end(),
    };
  };
}
async function query(text: string, args: unknown[] = [], role = "postgres") {
  const conn = await connect(role)();
  try {
    return (await conn.client.queryArray({ text, args })).rows;
  } finally {
    await conn.release();
  }
}
async function scalar(text: string, args: unknown[] = [], role = "postgres") {
  return (await query(text, args, role))[0]?.[0];
}
const b64 = (v: unknown) => btoa(JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
const tokenOf = (who: Person) =>
  [
    b64({ alg: "HS256", typ: "JWT" }),
    b64({
      sub: who.user,
      role: "authenticated",
      session_id: who.session,
      is_anonymous: false,
      amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - 5 }],
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
    "c3ludGg",
  ].join(".");
const userConnect = connect("h3_m2_api");
const workerConnect = connect("h3_m2_worker");
const offline = { get: () => "synthetic-only".repeat(4) };
const probe = "ephemeral synthetic manual draft";
let sends = 0, lost = false;
let refusal = 0;
const responses: string[] = [];
const dataIds = new Set<string>();
const gates: string[] = [];
const tick = "stub-worker-key-only".repeat(2);
const fake = async (url: string, opts?: RequestInit) => {
  assert(url === "https://api.x.com/2/tweets" && opts?.method === "POST", "transport");
  dataIds.add(String(new Headers(opts.headers).get("authorization")).slice(7));
  assert(new Headers(opts.headers).get("authorization")?.startsWith("Bearer "), "no synthetic credential");
  assert(JSON.parse(String(opts?.body)).text === probe, "unexpected synthetic post");
  sends++;
  if (refusal) return new Response("{}", { status: refusal });
  if (lost) throw Error("synthetic reply lost");
  return new Response(JSON.stringify({ data: { id: String(1800000000000000000n + BigInt(sends)) } }), {
    status: 201,
  });
};
const sum = async (s: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))).map((x) =>
    x.toString(16).padStart(2, "0")
  ).join("");
async function post(p: Person, id = crypto.randomUUID(), read = false, db = userConnect, missing = false) {
  const handler = createSinglePostHttpHandler(offline, {
    enabled: true,
    auth: { verify: () => Promise.resolve({ userId: p.user }) },
    connect: db,
    createCredentials: (c) =>
      missing ? { available: true, credentialFor: async () => null } : manualXSource(c, "now"),
    xFetch: fake,
  });
  const result = await handler(
    new Request("https://synthetic.invalid/", {
      method: "POST",
      headers: { authorization: "Bearer " + tokenOf(p) },
      body: JSON.stringify(
        read ? { readiness: { socialAccountId: p.x } } : {
          socialAccountId: p.x,
          clientRequestId: id,
          text: probe,
          consent: { confirmed: true, contentSha256: await sum(probe) },
        },
      ),
    }),
  );
  const answer = await result.text();
  responses.push(answer);
  return JSON.parse(answer);
}
async function dispatch(missing = false) {
  const env = { get: (k: string) => k === "POSTONA_RESV_WORKER_SECRET" ? tick : undefined };
  const handler = createWorkerHandler(env, {
    enabled: true,
    connect: workerConnect,
    createCredentials: (c) =>
      missing ? { available: true, credentialFor: async () => null } : manualXSource(c, "scheduled"),
    fetch: fake,
  });
  const res = await handler(
    new Request("https://synthetic.invalid/", {
      method: "POST",
      headers: { "x-postona-worker-secret": tick },
      body: "{}",
    }),
  );
  const reply = await res.text();
  responses.push(reply);
  return JSON.parse(reply);
}

async function asApi(p: Person, sql: string, args: unknown[]) {
  const session = await userConnect();
  const q = async (text: string, args?: unknown[]) => (await session.client.queryArray({ text, args })).rows;
  try {
    await q("BEGIN ISOLATION LEVEL READ COMMITTED");
    await q("SET LOCAL ROLE postona_resv_api");
    await q("SELECT set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: p.user, role: "authenticated", session_id: p.session, is_anonymous: false }),
    ]);
    const result = await q(sql, args);
    await q("COMMIT");
    return result;
  } finally {
    await session.release();
  }
}
const uid = () => crypto.randomUUID();
const subject = (p: Person) => ({ userId: p.user, sessionId: p.session, isAnonymous: false as const });
async function begin(p: Person) {
  const x = await createSinglePostDb(userConnect).call(
    "begin",
    [p.x, uid(), probe, await sum(probe)],
    subject(p),
  );
  assert(x.ok, "begin refused");
  const { reservation_id, lease_token } = x.rows[0];
  const a = {
    reservationId: String(reservation_id),
    leaseToken: String(lease_token),
    sessionId: p.session,
    userId: p.user,
  };
  dataIds.add(a.leaseToken);
  dataIds.add(a.reservationId);
  return a;
}
async function plan(p: Person) {
  const id = uid();
  const cells = await asApi(
    p,
    `SELECT reservation_id::text FROM postona_x_resv.create_batch($1,$2,1,'manual_exact',NULL,
    jsonb_build_array(jsonb_build_object('draft_id','manual:'||$2::uuid::text,'scheduled_at',clock_timestamp()+interval '3 hours','body',$3::text,
      'consent',jsonb_build_object('confirmed',true,'content_sha256',$4::text))))`,
    [p.x, id, probe, await sum(probe)],
  );
  const rid = String(cells[0][0]);
  dataIds.add(rid);
  await query(
    "UPDATE postona_x_resv.reservations SET scheduled_at=now()-interval '1 minute',consent_scheduled_at=now()-interval '1 minute',expires_at=now()+interval '6 hours' WHERE id=$1",
    [rid],
  );
  return rid;
}
const assertCase = (ok: unknown, name: string) => {
  if (!ok) throw Error(name);
  gates.push(name);
};
const ports = {
  connect,
  post,
  plan,
  dispatch,
  scalar,
  query,
  userConnect,
  uid,
  fixture,
  assertCase,
  calls: () => sends,
  reject: (code: number) => {
    refusal = code;
  },
};
export type ManualTestPorts = typeof ports;
export type { Person };

async function main(through: "20" | "21", extra?: (ports: ManualTestPorts) => Promise<void>) {
  if (extra) {
    await extra(ports);
    assertCase(refusal === 0, "refusal-reset");
    sends = 0;
  }
  const who = fixture;
  const rid = crypto.randomUUID();
  const out = await post(who, rid);
  assertCase(out.status === "sent" && sends === 1, "immediate-" + (out.code ?? out.status ?? "refused"));
  const again = await post(who, rid);
  assertCase(again.status === "sent" && sends === 1, "replay");
  const initialPlan = await plan(who);
  const w = await dispatch();
  assertCase(
    w.ok && w.report?.published === 1 && sends === 2,
    "scheduled-" + (w.code ?? w.report?.claimed ?? "refused"),
  );
  await dispatch();
  assertCase(sends === 2, "repeat-scheduled");
  assertCase(
    await scalar(
      "SELECT status='published' AND provider_post_id IS NOT NULL FROM postona_x_resv.reservations WHERE id=$1",
      [initialPlan],
    ),
    "reservation-recorded",
  );
  const now = manualXSource(userConnect, "now");
  const later = manualXSource(workerConnect, "scheduled");
  const a = await begin(who);
  const read = () => now.credentialFor(who.x, a);
  assertCase(!!await read(), "valid-lease");
  const admin = connect("postgres");
  assertCase(!await now.credentialFor(fixture.other.x, a), "wrong-account");
  for (const [name, role] of [["now", "postona_resv_worker"], ["scheduled", "postona_resv_api"]]) {
    assertCase(
      await scalar("SELECT has_function_privilege($1::name,$2::text,'EXECUTE')", [
        role,
        "postona_ai.x_credential_for_manual_" + name + "_v2(uuid,uuid)",
      ]) === false,
      "no-execute-" + name,
    );
  }
  const count = async (p: Person) =>
    Number(
      await scalar(
        "SELECT count(*)::int FROM postona_ai.x_daily_quota_v2 WHERE user_id=$1 AND released_at IS NULL AND jst_date=(clock_timestamp() AT TIME ZONE 'Asia/Tokyo')::date",
        [p.user],
      ),
    );
  const deny = async (name: string, sql: string, args: unknown[], restore: string) => {
    await query(sql, args);
    assertCase(await read() === null, name);
    await query(restore, args.slice(0, 1));
    assertCase(!!await read(), name + "-restored");
  };
  const scheduled = { reservationId: a.reservationId, leaseToken: a.leaseToken };
  assertCase(!await later.credentialFor(who.x, scheduled), "role-swapped");
  for (
    const [name, props] of Object.entries({
      foreign: { userId: fixture.other.user, sessionId: fixture.other.session },
      wrongSession: { sessionId: fixture.other.session },
      noSession: { sessionId: null },
      invalidSubject: { userId: fixture.other.user },
      stale: { leaseToken: uid() },
      wrongRow: { reservationId: uid() },
    })
  ) {
    assertCase(!await now.credentialFor(who.x, { ...a, ...props }), name);
  }
  const id = a.reservationId;
  await query("UPDATE postona_x_resv.reservations SET lease_token=gen_random_uuid() WHERE id=$1", [id]);
  assertCase(!await read(), "lease-reissued");
  await query("UPDATE postona_x_resv.reservations SET lease_token=$2 WHERE id=$1", [id, a.leaseToken]);
  assertCase(!!await read(), "reissue-restored");
  await deny(
    "disabled",
    "UPDATE public.social_accounts SET publish_enabled=false WHERE id=$1",
    [who.x],
    "UPDATE public.social_accounts SET publish_enabled=true WHERE id=$1",
  );
  const due = (span: string) =>
    query(
      "UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+$2::interval,last_refreshed_at=clock_timestamp() WHERE social_account_id=$1",
      [who.x, span],
    );
  await due("-1 second");
  assertCase(!await read(), "expired");
  await due("1 hour");
  assertCase(!!await read(), "expiry-recovered");
  await deny(
    "short",
    "UPDATE postona_x_resv.reservations SET lease_expires_at=clock_timestamp()-interval '1s' WHERE id=$1",
    [id],
    "UPDATE postona_x_resv.reservations SET lease_expires_at=clock_timestamp()+interval '60s' WHERE id=$1",
  );
  await deny(
    "stale-pin",
    "UPDATE postona_x_resv.single_post_bindings SET credential_generation=repeat('0',64) WHERE reservation_id=$1",
    [id],
    "UPDATE postona_x_resv.single_post_bindings SET credential_generation=postona_x_resv.x_credential_generation((SELECT social_account_id FROM postona_x_resv.reservations WHERE id=$1)) WHERE reservation_id=$1",
  );
  await deny(
    "wrong-workspace",
    "UPDATE postona_x_resv.single_post_bindings SET brand_id=$2 WHERE reservation_id=$1",
    [id, fixture.other.brand],
    "UPDATE postona_x_resv.single_post_bindings SET brand_id=(SELECT brand_id FROM postona_x_resv.reservations WHERE id=$1) WHERE reservation_id=$1",
  );
  assertCase(await count(who) === 2, "reader-no-charge");
  const submissions = sends;
  const p = fixture.only;
  const req = crypto.randomUUID();
  await Promise.all([post(p, req), post(p, req)]);
  assertCase(sends === submissions + 1, "same-request-race");
  lost = true;
  const retry = crypto.randomUUID();
  await post(p, retry);
  lost = false;
  await post(p, retry);
  assertCase(sends === submissions + 2, "lost-network-once");
  lost = true;
  await plan(p);
  await dispatch();
  lost = false;
  await dispatch();
  assertCase(sends === submissions + 3, "scheduled-lost-once");
  const quotaStart = await count(p);
  await post(p, uid(), false, userConnect, true);
  const afterNow = await count(p);
  await plan(p);
  await dispatch(true);
  const afterLater = await count(p);
  assertCase(sends === submissions + 3, "missing-no-call");
  // The expected contract comes from the requested install plan, never from measured usage.
  const charge = through === "20" ? 1 : 0;
  assertCase(
    afterNow === quotaStart + charge && afterLater === afterNow + charge,
    through === "20" ? "missing-slot-deltas-1-1" : "missing-slot-deltas-0-0",
  );
  const near = fixture.busy;
  const until = (delta: string) =>
    query(
      "UPDATE public.x_account_refresh_state_v2 SET access_expires_at=clock_timestamp()+$2::interval,last_refreshed_at=clock_timestamp() WHERE social_account_id=$1",
      [near.x, delta],
    );
  await until("90 seconds");
  const first = await post(near, uid(), true);
  assertCase(
    await scalar("SELECT count(*)::int FROM postona_ai.x_refresh_requests_v2 WHERE social_account_id=$1", [
          near.x,
        ]) === 1 && await count(near) === 0,
    "readiness-one-request-zero-quota",
  );
  const second = await post(near);
  assertCase(first.code === "POSTONA_RESV_X_REFRESH_REQUIRED" && second.code === first.code, "near-expiry");
  assertCase(
    await scalar("SELECT count(*)::int FROM postona_ai.x_refresh_requests_v2 WHERE social_account_id=$1", [
      near.x,
    ]) === 1,
    "one-request",
  );
  assertCase(
    await scalar("SELECT count(*)::int FROM postona_x_resv.reservations WHERE user_id=$1", [near.user]) === 0 &&
      await count(near) === 0,
    "no-rows",
  );
  await until("1 hour");
  const prev = sends;
  await post(near);
  assertCase(sends === prev + 1, "after-refresh");

  const same = await begin(fixture.other);
  const reqNow = () => now.credentialFor(fixture.other.x, same);
  assertCase(!!(await reqNow()), "owner-valid");
  const planned = await plan(fixture.other);
  const claimed = await query(
    "SELECT reservation_id::text,lease_token::text FROM postona_x_resv.claim_due('manual-worker',120,4)",
    [],
    "h3_m2_worker",
  );
  const lease = String(claimed.find((r) => r[0] === planned)?.[1]);
  dataIds.add(lease);
  const work = { reservationId: planned, leaseToken: lease };
  const reqLater = () => later.credentialFor(fixture.other.x, work);
  assertCase(!!await reqLater(), "worker-valid");
  assertCase(!await later.credentialFor(fixture.x, work), "worker-wrong-account");
  await query("UPDATE postona_x_resv.reservations SET claim_credential_generation=repeat('0',64) WHERE id=$1", [
    planned,
  ]);
  assertCase(!await reqLater(), "worker-generation");
  await query(
    "UPDATE postona_x_resv.reservations SET claim_credential_generation=postona_x_resv.x_credential_generation(social_account_id) WHERE id=$1",
    [planned],
  );
  assertCase(!!await reqLater(), "worker-generation-restored");
  // Real M2 insert with a real AI run ID. Fabricate a worker lease only in this throwaway world.
  const ai = fixture.ai, aid = uid(), aiLease = uid();
  await query(
    "SELECT postona_ai.insert_reservation_v2($1,$2,'x',$3,gen_random_uuid(),$4,clock_timestamp()+interval '1 hour',$5,(SELECT bound_lifecycle_version FROM postona_x_resv.reservations WHERE id=$6))",
    [ai.user, ai.brand, ai.x, aid, probe, planned],
  );
  const aiSession = await connect("postgres")();
  try {
    await aiSession.client.queryArray({ text: "SET ROLE postona_ai_g3_owner" });
    await aiSession.client.queryArray({
      text:
        "UPDATE postona_x_resv.reservations SET status='claimed',claimed_by='ai',lease_token=$2,lease_expires_at=clock_timestamp()+interval '2 minutes' WHERE id=$1",
      args: [aid, aiLease],
    });
  } finally {
    await aiSession.release();
  }
  assertCase(!await later.credentialFor(ai.x, { reservationId: aid, leaseToken: aiLease }), "ai-denied");
  assertCase(
    !await now.credentialFor(ai.x, {
      reservationId: aid,
      leaseToken: aiLease,
      userId: ai.user,
      sessionId: ai.session,
    }),
    "ai-denied-now",
  );
  await query(
    "UPDATE postona_x_resv.reservations SET status='uncertain',lease_token=NULL,lease_expires_at=NULL WHERE id=$1",
    [aid],
  );
  assertCase(
    !await now.credentialFor(fixture.other.x, {
      ...work,
      userId: fixture.other.user,
      sessionId: fixture.other.session,
    }),
    "scheduled-as-now",
  );
  assertCase(!await later.credentialFor(fixture.other.x, { ...work, leaseToken: uid() }), "bad-worker-lease");
  assertCase(!await manualXSource(workerConnect, "now").credentialFor(who.x, a), "cross-api");
  assertCase(
    !await manualXSource(userConnect, "scheduled").credentialFor(fixture.other.x, work),
    "cross-worker",
  );
  // Synthetic T13 logout; the second subject has a separate live login.
  await query("DELETE FROM auth.sessions WHERE id=$1", [who.session]);
  assertCase(!await read(), "signed-out");
  const ended = fixture.lost;
  const last = await begin(ended);
  const prevExpiry = await scalar("SELECT lease_expires_at FROM postona_x_resv.reservations WHERE id=$1", [
    last.reservationId,
  ]);
  assertCase(!!prevExpiry, "time-seeded");
  const r1 = await now.credentialFor(ended.x, last);
  assertCase(!!r1, "live-before-end");
  await query(
    "UPDATE postona_x_resv.reservations SET status='failed',outcome_code='SYNTHETIC_ENDED' WHERE id=$1",
    [last.reservationId],
  );
  assertCase(!await now.credentialFor(ended.x, last), "ended-row");
  const r2 = await begin(ended);
  const canSend = () => now.credentialFor(ended.x, r2);
  assertCase(!!(await canSend()), "live-before-profile-change");
  const saved = String(
    await scalar(
      "SELECT pg_get_functiondef('public.complete_social_mobile_x_oauth_connection(uuid,text,text,text,text)'::regprocedure)",
    ),
  );

  const pg = await connect("postgres")();
  const local = async (text: string) => await pg.client.queryArray({ text });
  try {
    // Complete bodies from the three historical candidates, inside this throwaway world only.
    for (const [i, body] of profiles.entries()) {
      const guardPerson = [fixture.g0, fixture.g1, fixture.g2][i];
      const targetRow = await plan(guardPerson);
      const callsBefore = sends;
      const reset = i === 1
        ? String(
          await scalar(
            "SELECT pg_get_functiondef('postona_g4_x_oauth.require_owner_epoch(text)'::regprocedure)",
          ),
        )
        : saved;
      await local(body);
      const blocked = await scalar("SELECT public.postona_x_connect_profile_v1()='mismatch'");
      assertCase(blocked === true, "profile-" + i);
      assertCase(!await canSend() && !await reqLater(), "profile-off-" + i);
      await post(guardPerson);
      await dispatch();
      assertCase(sends === callsBefore, "no-profile-outbound-" + i);
      await local(reset);
      await query(
        "UPDATE postona_x_resv.reservations SET status='cancelled' WHERE id=$1 AND status='planned'",
        [
          targetRow,
        ],
      );
      assertCase(!!await canSend() && !!await reqLater(), "profile-restored-" + i);
    }

    const state = await scalar("SELECT gen_random_uuid()::text");
    const params = [state, ended.user, ended.brand, ended.x];
    await query(
      "INSERT INTO public.social_account_oauth_states(id,social_account_id,brand_id,state_hash,initiated_by_user_id) VALUES($1,$4,$3,encode(sha256(convert_to($1::uuid::text,'UTF8')),'hex'),$2)",
      params,
    );
    await query(
      `INSERT INTO postona_g4_x_oauth.state_bindings(oauth_state_id,initiated_by,brand_id,social_account_id,owner_epoch,connection_epoch)
    SELECT $1::uuid,$2::uuid,$3,$4,c.lifecycle_version,a.connection_epoch FROM public.common_accounts c,postona_g4_x_oauth.connections a
    WHERE c.user_id=$2 AND a.social_account_id=$4`,
      params,
    );
    await query("UPDATE postona_g4_x_oauth.connections SET latest_state_id=$1 WHERE social_account_id=$2", [
      state,
      ended.x,
    ]);
    const before = await scalar("SELECT platform_user_id FROM public.social_accounts WHERE id=$1", [ended.x]);
    const actor = await connect("h3_m2_person")();
    try {
      await actor.client.queryArray({
        text: "SELECT set_config('request.jwt.claims',$1,false)",
        args: [
          JSON.stringify({
            sub: ended.user,
            role: "authenticated",
            session_id: ended.session,
            is_anonymous: false,
          }),
        ],
      });
      let reason = "";
      try {
        await actor.client.queryArray({
          text: "SELECT public.complete_social_mobile_x_oauth_connection($1,$2,$3,$4,$5)",
          args: [state, "99911122233344455566", "synthetic", uid(), uid()],
        });
      } catch (err) {
        const name = (err as { fields?: { message: string } }).fields?.message;
        reason = /^[A-Z_]{1,55}$/u.test(name ?? "") ? String(name) : "masked";
      }
      assertCase(reason === "X_IDENTITY_ACCOUNT_MISMATCH", "identity-" + (reason || "accepted"));
    } finally {
      await actor.release();
    }
    assertCase(
      before === await scalar("SELECT platform_user_id FROM public.social_accounts WHERE id=$1", [ended.x]),
      "owner-unchanged",
    );
  } finally {
    await pg.release();
  }
  // Synthetic legacy state transition, not an OAuth exchange. Keep the original waiting batch out of other races.
  const prior = await begin(fixture.legacy);
  const oldSend = () => now.credentialFor(fixture.legacy.x, prior);
  const queued = await plan(fixture.legacy);
  assertCase(!!await oldSend(), "old-before-change");
  const oldEpoch = await scalar(
    "SELECT connection_epoch FROM postona_g4_x_oauth.connections WHERE social_account_id=$1",
    [fixture.legacy.x],
  );
  await query(profiles[0]);
  await query("UPDATE public.social_accounts SET platform_user_id=NULL,publish_enabled=false WHERE id=$1", [
    fixture.legacy.x,
  ]);
  await query("UPDATE public.social_accounts SET platform_user_id='99911122233344455566' WHERE id=$1", [
    fixture.legacy.x,
  ]);
  assertCase(!await oldSend(), "legacy-id-blocked");
  await query(saved);
  assertCase(!await oldSend(), "publish-still-disabled");
  await query("UPDATE public.social_accounts SET publish_enabled=true WHERE id=$1", [fixture.legacy.x]);
  assertCase(
    oldEpoch ===
      await scalar("SELECT connection_epoch FROM postona_g4_x_oauth.connections WHERE social_account_id=$1", [
        fixture.legacy.x,
      ]),
    "legacy-same-epoch",
  );
  gates.push(await oldSend() ? "observation-live-now-permitted" : "observation-live-now-blocked");
  await query(
    "UPDATE postona_x_resv.reservations SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
    [prior.reservationId],
  );
  gates.push(await oldSend() ? "observation-expired-now-permitted" : "observation-expired-now-blocked");
  const priorCalls = sends;
  await dispatch();
  const confirmed = await scalar("SELECT status FROM postona_x_resv.reservations WHERE id=$1", [queued]);
  gates.push(sends > priorCalls ? "observation-pending-sent" : "observation-pending-blocked");
  assertCase(confirmed != null, "pending-checked");
  const swap = await scalar(
    "select exists(select 1 from postona_x_resv.reservations r join public.social_accounts a on r.social_account_id=a.id where r.id=$1 and a.platform_user_id='99911122233344455566' and r.status='published')",
    [queued],
  );
  gates.push(swap ? "observation-moved-id-confirmed" : "observation-not-confirmed");
  await query(
    "UPDATE postona_g4_x_oauth.connections SET connection_epoch=connection_epoch+1 WHERE social_account_id=$1",
    [fixture.other.x],
  );
  assertCase(!await reqNow(), "epoch-change-now");
  assertCase(!await reqLater(), "epoch-change-scheduled");
  assertCase(priorCalls === prev + 1, "no-extra-call");

  await query(
    "UPDATE public.service_entitlements SET status='suspended' WHERE user_id=$1 AND service_key='x_autopost'",
    [who.user],
  );
  assertCase(!await read(), "service-ended");
  await query(
    "UPDATE public.service_entitlements SET status='suspended' WHERE user_id=$1 AND service_key='x_autopost'",
    [ended.user],
  );
  assertCase(!await canSend(), "service-active-lease-refused");
  const q = sends;
  await plan(near);
  await post(near);
  // Two further AI slot claims, then a real instant and scheduled final check race for the fifth.
  await query(
    "SELECT postona_ai.x_quota_claim_v2($1::uuid,gen_random_uuid(),'ai_generated') FROM generate_series(1,2)",
    [near.user],
  );
  assertCase(await count(near) === 4, "ai-plus-manual");
  await Promise.all([
    post(near),
    dispatch(),
    query("SELECT postona_ai.x_quota_claim_v2($1::uuid,gen_random_uuid(),'ai_generated')", [near.user]),
  ]);
  const aiWins = Number(
    await scalar(
      "select count(*) from postona_ai.x_daily_quota_v2 where user_id=$1 and released_at is null and origin='ai_generated'",
      [near.user],
    ),
  ) === 3;
  assertCase(await count(near) === 5 && sends === (aiWins ? q + 1 : q + 2), "shared-fifth");
  const atMax = sends;
  await post(near);
  await dispatch();
  assertCase(sends === atMax && await count(near) === 5, "quota-refused");
  const origins = await query(
    "select origin from postona_ai.x_daily_quota_v2 where user_id=$1 and released_at is null",
    [near.user],
  );
  assertCase(
    origins.some((r) => r[0] === "ai_generated") && origins.some((r) => r[0] === "manual_now"),
    "shared-ledger",
  );
  for (
    const person of [
      fixture,
      fixture.legacy,
      fixture.g0,
      fixture.g1,
      fixture.g2,
      fixture.lost,
      fixture.only,
      fixture.busy,
      fixture.ai,
      fixture.other,
    ]
  ) {
    for (const item of [person.user, person.x, person.brand, person.session, tokenOf(person)]) {
      dataIds.add(item);
    }
  }
  assertCase(
    !responses.some((s) =>
      /lease_token|access_token|credential_generation|postgres|synthetic reply lost/i.test(s)
    ),
    "no-internal-fields",
  );
  for (const key of [...dataIds, probe, who.user, who.brand, who.x]) {
    assert(key.length > 5 && !responses.some((s) => s.includes(key)), "no-echo");
  }
  gates.push("no-echo");
}
export async function runManual(through: "20" | "21", extra?: (ports: ManualTestPorts) => Promise<void>) {
  try {
    await scalar("SELECT 1", [], "h3_m2_api");
    await main(through, extra);
    console.log(JSON.stringify({ status: "PASS", checks: gates, sends, external: 0 }));
  } catch (error) {
    const info = error instanceof Error ? error.message : "failure";
    const where = (error as Error)?.stack?.match(/probe.ts:\d+/gu) ?? [];
    console.log(JSON.stringify({
      status: "FAIL",
      trace: trace.slice(-8),
      checks: gates,
      sends,
      at: where.map((s) => s.split(":")[1]),
      reason: /^[A-Za-z][\w-]{0,54}$/u.test(info) ? info : "masked",
      sqlState: /^[0-9A-Z]{5}$/.test(String((error as { code?: string })?.code))
        ? (error as { code?: string }).code
        : null,
    }));
    Deno.exitCode = 1;
  }
}

if (import.meta.main) {
  const through = Deno.args[2] ?? "20";
  assert(through === "20" || through === "21", "expected SQL 20 or 21");
  await runManual(through);
}
