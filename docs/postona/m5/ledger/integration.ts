// Executed exclusively by run-tests.py with a new private Unix socket,
// synthetic PostgreSQL records and a fake OpenAI transport.
import assert from "node:assert/strict";
import { Client } from "jsr:@db/postgres@0.19.5";
import type {
  PgConnect,
  PgQueryClient,
} from "../../../../supabase/functions/_shared/postona_reservations/postgres_db.ts";
import { listModelSpecs } from "../../../../supabase/functions/_shared/ai_provider/model_catalog.ts";
import {
  fakeEnv,
  jsonResponse,
  openAiBody,
  recordingFetch,
} from "../../../../supabase/functions/_shared/ai_provider/test_support.ts";
import type { FeatureConfig } from "../../../../supabase/functions/_shared/ai_gateway/app_policies.ts";
import type { Claim } from "../../../../supabase/functions/_shared/postona_autopilot/contracts.ts";
import { createGenerationContextReader } from "../../../../supabase/functions/_shared/postona_autopilot/generation_context_db.ts";
import {
  claimCallId,
  createGenerationLedgerBudget,
} from "../../../../supabase/functions/_shared/postona_autopilot/generation_ledger_db.ts";
import { createSyntheticAutopilotGenerator } from "../../../../supabase/functions/_shared/postona_autopilot/generator.ts";

const [socketDir, portString] = Deno.args;
assert.match(socketDir, /^\/private\/tmp\/pgh-[A-Za-z0-9_-]+$/u);
assert.equal(portString, "5432");
const port = Number(portString);
const user = "00000000-0000-4000-8000-000000000081";
const sessionId = "00000000-0000-4000-8000-000000000082";
function connectAs(role: "postgres" | "h4_m5_daily_test"): PgConnect {
  return async () => {
    const client = new Client({
      hostname: socketDir,
      host_type: "socket",
      port,
      database: "postgres",
      user: role,
      connection: { attempts: 1 },
    });
    await client.connect();
    return { client, release: () => client.end() };
  };
}
const owner = connectAs("postgres"), daily = connectAs("h4_m5_daily_test");
async function query(text: string, args: unknown[] = []): Promise<unknown[][]> {
  const session = await owner();
  try {
    return (await session.client.queryArray({ text, args })).rows;
  } finally {
    await session.release();
  }
}
async function scalar(text: string, args: unknown[] = []): Promise<unknown> {
  return (await query(text, args))[0]?.[0];
}
const brand = String(
  await scalar(
    "SELECT brand_id FROM postona_ai.generation_claims_v2 WHERE user_id=$1::uuid",
    [user],
  ),
);
const base = String(
  await scalar(
    "SELECT id::text FROM postona_ai.generation_claims_v2 WHERE user_id=$1::uuid",
    [user],
  ),
);
const model = listModelSpecs().find((s) => s.provider === "openai")!;
const feature: FeatureConfig = {
  enabled: true,
  revision: "m5-ledger-synthetic",
  provider: "openai",
  model: model.id,
  reasoningEffort: model.reasoningEfforts[0],
  maxOutputTokens: 1000,
  timeoutMs: 1000,
  maxAttempts: 2,
  maxCostUsdPerOperation: 1,
  maxInputBytes: 8000,
  entitlements: ["postona:x_autopost"],
};
const posts = [{ provider: "x", body: "今日は新しい一日。" }, {
  provider: "threads",
  body: "明日の準備をします。",
}];
const success = () =>
  jsonResponse(200, openAiBody({ posts }, { model: model.id }));
const rate = () =>
  jsonResponse(429, {
    error: { type: "rate_limit_error", message: "synthetic refusal" },
  }, { "retry-after": "0" });
const server = () =>
  jsonResponse(500, {
    error: { type: "server_error", message: "synthetic failure" },
  });
const cases: string[] = [];
function pass(name: string) {
  cases.push(name);
  console.log("PASS " + name);
}
const signal = () => new AbortController().signal;
async function clone(): Promise<Claim> {
  const [id, at] = (await query(
    "INSERT INTO postona_ai.generation_claims_v2(user_id,brand_id,slot_at,state,items,claimed_at,lease_expires_at) SELECT user_id,brand_id,clock_timestamp(),'claimed',items,now(),now()+interval '10 minutes' FROM postona_ai.generation_claims_v2 WHERE id=$1::uuid RETURNING id::text,slot_at::text",
    [base],
  ))[0];
  return {
    claimId: String(id),
    slotAt: new Date(String(at)).toISOString(),
    items: [
      { provider: "x", theme: "synthetic theme", tone: "plain" },
      { provider: "threads", theme: "synthetic theme", tone: "plain" },
    ],
  };
}
function generator(
  transport: ReturnType<typeof recordingFetch>,
  connection: PgConnect = daily,
) {
  return createSyntheticAutopilotGenerator({
    feature,
    context: createGenerationContextReader(daily),
    budgetForClaim: createGenerationLedgerBudget(connection),
    fakeReadEnv: fakeEnv().readEnv,
    fakeFetch: transport.fetch,
    sleep: () => Promise.resolve(),
  });
}
async function ledgerRows(claim: Claim): Promise<unknown[][]> {
  return query(
    "SELECT attempt::int,status, user_id::text,brand_id::text FROM ai_ledger.reservations WHERE request_id=$1 ORDER BY attempt",
    [await claimCallId(claim.claimId)],
  );
}
async function eventCount(claim: Claim): Promise<number> {
  return Number(
    await scalar(
      "SELECT count(*)::int FROM ai_ledger.usage_events WHERE request_id=$1",
      [await claimCallId(claim.claimId)],
    ),
  );
}
// Wrap a real committed operation's response, never the database result.
// A mark reply lost after COMMIT cannot authorize any new provider send.
function afterCommit(
  action: "reserve" | "mark_sent",
  after: () => Promise<void>,
): PgConnect {
  let done = false;
  return async () => {
    const session = await daily();
    let matched = false;
    return {
      client: {
        async queryArray(q: Parameters<PgQueryClient["queryArray"]>[0]) {
          if (q.text.includes("generation_ai_" + action + "_v2")) {
            matched = true;
          }
          const result = await session.client.queryArray(q);
          if (q.text === "COMMIT" && matched && !done) {
            done = true;
            await after();
          }
          return result;
        },
      },
      release: session.release,
    };
  };
}
async function asAuthenticated(
  text: string,
  args: unknown[],
): Promise<unknown[][]> {
  const session = await owner();
  try {
    const client = session.client;
    await client.queryArray({ text: "BEGIN" });
    await client.queryArray({
      text:
        "SELECT set_config('request.jwt.claims',$1,true),set_config('request.jwt.claim.sub',$2,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.session_id',$3,true),set_config('request.jwt.claim.is_anonymous','false',true)",
      args: [
        JSON.stringify({
          sub: user,
          role: "authenticated",
          session_id: sessionId,
          is_anonymous: false,
        }),
        user,
        sessionId,
      ],
    });
    await client.queryArray({ text: "SET LOCAL ROLE authenticated" });
    const { rows } = await client.queryArray({ text, args });
    await client.queryArray({ text: "COMMIT" });
    return rows;
  } finally {
    await session.release();
  }
}
async function stopAll(stopped: boolean) {
  const rows = await asAuthenticated(
    "SELECT postona_ai.stop_v2($1,'all',$2)->>'code'",
    [brand, stopped],
  );
  assert.equal(rows[0][0], "ok");
}
async function turnOffBoth() {
  for (const provider of ["x", "threads"]) {
    const rows = await asAuthenticated(
      "SELECT postona_ai.set_enabled_v2($1,$2,false)->>'code'",
      [brand, provider],
    );
    assert.equal(rows[0][0], "ok");
  }
}
async function changeBothSettings() {
  for (const provider of ["x", "threads"]) {
    const version = await scalar(
      "SELECT settings_version::text FROM postona_ai.settings_v2 WHERE user_id=$1::uuid AND provider=$2",
      [user, provider],
    );
    const rows = await asAuthenticated(
      "SELECT postona_ai.update_settings_v2($1,$2,$3::jsonb,$4::bigint)->>'code'",
      [
        brand,
        provider,
        JSON.stringify({ theme: "changed synthetic theme" }),
        version,
      ],
    );
    assert.equal(rows[0][0], "ok");
  }
}
async function renewAndClaim(offset: number): Promise<Claim> {
  const due = String(
    await scalar(
      "SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Tokyo' + $1::int*interval '1 minute','HH24:MI')",
      [offset],
    ),
  );
  const newSettings = JSON.stringify({
    theme: "synthetic theme",
    tone: "plain",
    frequency: { perDay: 1 },
    posting_window: { start: due, end: due },
  });
  for (const provider of ["x", "threads"]) {
    const version = await scalar(
      "SELECT settings_version::text FROM postona_ai.settings_v2 WHERE user_id=$1::uuid AND provider=$2",
      [user, provider],
    );
    const rows = await asAuthenticated(
      "SELECT postona_ai.update_settings_with_consent_v2($1,$2,$3::jsonb,$4::bigint,repeat('a',64))->>'code'",
      [brand, provider, newSettings, version],
    );
    assert.equal(rows[0][0], "ok");
    const enabled = await asAuthenticated(
      "SELECT postona_ai.set_enabled_v2($1,$2,true)->>'code'",
      [brand, provider],
    );
    assert.equal(enabled[0][0], "ok");
  }
  const session = await daily();
  try {
    await session.client.queryArray({ text: "BEGIN" });
    await session.client.queryArray({
      text: "SET LOCAL ROLE postona_ai_daily_runner",
    });
    const { rows } = await session.client.queryArray({
      text: "SELECT postona_ai.generation_claim_v2(1)::text",
    });
    await session.client.queryArray({ text: "COMMIT" });
    const result = JSON.parse(String(rows[0][0]));
    assert.equal(result.code, "ok");
    assert.equal(result.claims.length, 1);
    assert.equal(result.claims[0].items.length, 2);
    return result.claims[0] as Claim;
  } finally {
    await session.release();
  }
}
async function startServiceDeletion() {
  const session = await owner();
  try {
    await session.client.queryArray({ text: "BEGIN" });
    await session.client.queryArray({ text: "SET LOCAL ROLE service_role" });
    const { rows } = await session.client.queryArray({
      text:
        "SELECT public.begin_service_deletion($1::uuid,'x_autopost')->>'operation_id'",
      args: [user],
    });
    assert.ok(rows[0][0]);
    await session.client.queryArray({ text: "COMMIT" });
  } finally {
    await session.release();
  }
}

const missing = await clone();
const missingTransport = recordingFetch(success);
await assert.rejects(generator(missingTransport).generate(missing, signal()), {
  message: "GENERATION_FAILED",
});
assert.equal(missingTransport.calls.length, 0);
assert.equal((await ledgerRows(missing)).length, 0);
pass("real ledger missing policy prevents provider");

await query(
  "INSERT INTO ai_ledger.budget_policies(policy_key,scope_provider,scope_application,scope_feature,scope_logical_role,scope_subject_kind,per_user,period,max_estimated_usd,max_usd_per_call,max_calls) VALUES('postona.autopilot.user.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',true,'day',100,1,100),('postona.autopilot.all.day','openai','postona','autopilot_generation','postona.autopilot.generate','user',false,'day',100,1,100)",
);

const concurrent = await clone();
const together = recordingFetch(success);
const both = await Promise.allSettled([
  generator(together).generate(concurrent, signal()),
  generator(together).generate(concurrent, signal()),
]);
assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
assert.equal(together.calls.length, 1);
assert.deepEqual(await ledgerRows(concurrent), [[1, "settled", user, null]]);
assert.equal(await eventCount(concurrent), 1);
await assert.rejects(generator(together).generate(concurrent, signal()), {
  message: "GENERATION_FAILED",
});
assert.equal(together.calls.length, 1);
pass(
  "real concurrent claim gives one provider call and one charge; replay denied",
);

const lostReserve = await clone();
const reserveTransport = recordingFetch(success);
const reserveLoss = afterCommit(
  "reserve",
  () => Promise.reject(new Error("synthetic reserve reply lost")),
);
assert.deepEqual(
  await generator(reserveTransport, reserveLoss).generate(
    lostReserve,
    signal(),
  ),
  posts,
);
assert.equal(reserveTransport.calls.length, 1);
assert.equal(await eventCount(lostReserve), 1);
pass("lost committed reserve safely repeats identical attempt");

const lostMark = await clone();
const markTransport = recordingFetch(success);
const markLoss = afterCommit(
  "mark_sent",
  () => Promise.reject(new Error("synthetic mark reply lost")),
);
await assert.rejects(
  generator(markTransport, markLoss).generate(lostMark, signal()),
  { message: "GENERATION_FAILED" },
);
await assert.rejects(generator(markTransport).generate(lostMark, signal()), {
  message: "GENERATION_FAILED",
});
assert.equal(markTransport.calls.length, 0);
assert.deepEqual(await ledgerRows(lostMark), [[1, "sent", user, null]]);
pass("lost committed mark sends zero, retains hold, replay denied");

const stopped = await clone();
const stopTransport = recordingFetch(success);
const stopBetween = afterCommit("reserve", () => stopAll(true));
try {
  await assert.rejects(
    generator(stopTransport, stopBetween).generate(stopped, signal()),
    { message: "GENERATION_FAILED" },
  );
  assert.equal(stopTransport.calls.length, 0);
  assert.deepEqual(await ledgerRows(stopped), [[1, "released", user, null]]);
  pass("actual stop committed between reserve and mark prevents provider");
} finally {
  await stopAll(false);
}

const retried = await clone();
const rateTransport = recordingFetch((_call, index) =>
  index === 0 ? rate() : success()
);
assert.deepEqual(
  await generator(rateTransport).generate(retried, signal()),
  posts,
);
assert.equal(rateTransport.calls.length, 2);
assert.deepEqual(await ledgerRows(retried), [[1, "settled", user, null], [
  2,
  "settled",
  user,
  null,
]]);
assert.equal(await eventCount(retried), 2);
const statuses = await query(
  "SELECT attempt::int,http_status::int,estimated_cost_usd::text FROM ai_ledger.usage_events WHERE request_id=$1 ORDER BY attempt",
  [await claimCallId(retried.claimId)],
);
assert.deepEqual(statuses[0], [1, 429, "0.00000000"]);
pass("real ledger 429 then one possibly billed attempt");
for (
  const [name, responder] of [
    ["500", server],
    ["timeout", () => new Promise<Response>(() => {})],
  ] as const
) {
  const claim = await clone();
  const transport = recordingFetch(responder);
  await assert.rejects(generator(transport).generate(claim, signal()), {
    message: "GENERATION_FAILED",
  });
  await assert.rejects(generator(transport).generate(claim, signal()), {
    message: "GENERATION_FAILED",
  });
  assert.equal(transport.calls.length, 1);
  assert.deepEqual(await ledgerRows(claim), [[1, "unknown", user, null]]);
  assert.equal(await eventCount(claim), 1);
  pass(name + " has one possibly billed send and no retry");
}

const deleted = await clone();
const erased = recordingFetch(async () => {
  await query("DELETE FROM postona_ai.generation_claims_v2 WHERE id=$1::uuid", [
    deleted.claimId,
  ]);
  return success();
});
assert.deepEqual(await generator(erased).generate(deleted, signal()), posts);
assert.equal(
  await scalar(
    "SELECT count(*)::int FROM postona_ai.generation_claims_v2 WHERE id=$1::uuid",
    [deleted.claimId],
  ),
  0,
);
assert.equal(await eventCount(deleted), 1);
pass("ledger TS adapter settles after synthetic claim removal");

// Explicitly hold the same exclusive advisory key used by erasure. A
// direct reserve must time out with BUSY before touching the ledger.
const busy = await clone();
const eraser = await owner();
const dailySession = await daily();
try {
  await eraser.client.queryArray({ text: "BEGIN" });
  await eraser.client.queryArray({
    text:
      "SELECT pg_advisory_xact_lock(hashtextextended('ai_calls:user:'||$1,0))",
    args: [user],
  });
  await dailySession.client.queryArray({
    text: "BEGIN ISOLATION LEVEL READ COMMITTED",
  });
  await dailySession.client.queryArray({
    text: "SET LOCAL ROLE postona_ai_daily_runner",
  });
  const start = performance.now();
  const { rows } = await dailySession.client.queryArray({
    text:
      "SELECT postona_ai.generation_ai_reserve_v2($1::uuid,1,$2,0.02)->>'code'",
    args: [busy.claimId, model.id],
  });
  assert.equal(rows[0][0], "BUSY");
  assert.ok(performance.now() - start < 4500);
  await dailySession.client.queryArray({ text: "COMMIT" });
} finally {
  await eraser.client.queryArray({ text: "ROLLBACK" });
  await eraser.release();
  await dailySession.release();
}
assert.equal((await ledgerRows(busy)).length, 0);
pass("shared erasure advisory lock yields BUSY and no ledger write");

// Each transition is committed through the existing production-shaped RPC
// after the real ledger reserve returns. The fake provider never runs.
const revoked = await clone();
const revokedTransport = recordingFetch(success);
await assert.rejects(
  generator(revokedTransport, afterCommit("reserve", turnOffBoth)).generate(
    revoked,
    signal(),
  ),
  { message: "GENERATION_FAILED" },
);
assert.equal(revokedTransport.calls.length, 0);
assert.deepEqual(await ledgerRows(revoked), [[1, "released", user, null]]);
pass("actual consent revoke between reserve and mark sends zero");

const changed = await renewAndClaim(5);
const changedTransport = recordingFetch(success);
await assert.rejects(
  generator(changedTransport, afterCommit("reserve", changeBothSettings))
    .generate(changed, signal()),
  { message: "GENERATION_FAILED" },
);
assert.equal(changedTransport.calls.length, 0);
assert.deepEqual(await ledgerRows(changed), [[1, "released", user, null]]);
pass("actual settings change between reserve and mark sends zero");

const ending = await renewAndClaim(8);
const endingTransport = recordingFetch(success);
await assert.rejects(
  generator(endingTransport, afterCommit("reserve", startServiceDeletion))
    .generate(ending, signal()),
  { message: "GENERATION_FAILED" },
);
assert.equal(endingTransport.calls.length, 0);
assert.deepEqual(await ledgerRows(ending), [[1, "released", user, null]]);
pass("actual service deletion between reserve and mark sends zero");

console.log(
  "RESULT " +
    JSON.stringify({
      status: "PASS",
      cases: cases.length,
      checks: cases,
      transport: "synthetic",
      socketOnly: true,
    }),
);
