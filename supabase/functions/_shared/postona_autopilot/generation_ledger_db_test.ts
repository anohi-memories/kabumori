import assert from "node:assert/strict";
import test from "node:test";
import type {
  BudgetCallContext,
  BudgetDecision,
  BudgetReservation,
  BudgetSettlement,
} from "../ai_provider/budget.ts";
import type { PgQueryClient } from "../postona_reservations/postgres_db.ts";
import {
  claimCallId,
  createGenerationLedgerBudget,
} from "./generation_ledger_db.ts";

const claim = "00000000-0000-4000-8000-000000000081";
const callId = await claimCallId(claim);
const context: BudgetCallContext = {
  provider: "openai",
  model: "synthetic-model",
  application: "postona",
  feature: "autopilot_generation",
  logicalRole: "postona.autopilot.generate",
  callId,
  attempt: 1,
  subject: { kind: "system" },
};
function mock(
  responder: (action: string, attempt: number) => Record<string, unknown>,
  loseCommit?: string,
) {
  const calls: Parameters<PgQueryClient["queryArray"]>[0][] = [];
  const invocations = new Map<string, number>();
  let lost = false, releases = 0, connections = 0;
  const connect = async () => {
    let action = "";
    connections++;
    return {
      client: {
        async queryArray(query: Parameters<PgQueryClient["queryArray"]>[0]) {
          calls.push(query);
          if (query.text.startsWith("SELECT")) {
            action = /generation_ai_(\w+)_v2/u.exec(query.text)![1];
            const index = (invocations.get(action) ?? 0) + 1;
            invocations.set(action, index);
            return { rows: [[JSON.stringify(responder(action, index))]] };
          }
          if (query.text === "COMMIT" && action === loseCommit && !lost) {
            lost = true;
            throw new Error("LEAK-SYNTHETIC");
          }
          return { rows: [] };
        },
      },
      async release() {
        releases++;
      },
    };
  };
  return { calls, invocations, stats: () => [connections, releases], connect };
}
const ok = (action: string) =>
  action === "mark_sent" ? { code: "ok", maySend: true } : { code: "ok" };
const reservationOf = (value: BudgetDecision): BudgetReservation => {
  assert.ok(value.allowed);
  return value.reservation;
};
const signal = () => new AbortController().signal;
test("fixed claim hash, bound query arguments, commit before permit and no DB identifiers", async () => {
  const m = mock(ok);
  const guard = await createGenerationLedgerBudget(m.connect)(
    claim,
    callId,
    signal(),
  );
  const r = reservationOf(await guard.reserve(context, 0.0123456789));
  assert.equal(r.id, callId + "#1");
  assert.equal(r.reservedUsd, 0.01234568);
  await guard.markSent!(r);
  const settlement: BudgetSettlement = {
    outcome: "failed",
    costBasis: "measured",
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheWrite5mInputTokens: 0,
      cacheWrite1hInputTokens: 0,
      reasoningOutputTokens: 0,
    },
    errorCode: "RATE_LIMIT",
    actualModel: "synthetic-model",
    providerRequestId: "synthetic-request",
    httpStatus: 429,
    latencyMs: 20,
    catalogVersion: "synthetic-v1",
  };
  await guard.settle(r, 0, settlement);
  await guard.release!(r);
  const selected = m.calls.filter((q) => q.text.startsWith("SELECT"));
  assert.deepEqual(selected[0].args, [claim, 1, "synthetic-model", 0.01234568]);
  assert.deepEqual(selected[1].args, [claim, 1]);
  assert.deepEqual(selected[3].args, [claim, 1]);
  assert.deepEqual(JSON.parse(selected[2].args![2] as string), {
    outcome: "failed",
    cost_basis: "measured",
    estimated_cost_usd: 0,
    price_catalog_version: "synthetic-v1",
    latency_ms: 20,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_write_5m_input_tokens: 0,
    cache_write_1h_input_tokens: 0,
    reasoning_output_tokens: 0,
    actual_model: "synthetic-model",
    error_code: "RATE_LIMIT",
    http_status: 429,
  });
  assert.deepEqual(m.stats(), [4, 4]);
  for (let i = 0; i < m.calls.length; i += 5) {
    assert.equal(
      m.calls[i].text,
      "BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE",
    );
    assert.equal(m.calls[i + 1].text, "SET LOCAL ROLE postona_ai_daily_runner");
    assert.equal(m.calls[i + 2].text, "SET LOCAL statement_timeout = '4s'");
    assert.equal(m.calls[i + 4].text, "COMMIT");
  }
});
test("BUSY and lost reserve response retry once with identical parameters", async () => {
  for (
    const m of [
      mock((action, i) =>
        action === "reserve" && i === 1 ? { code: "BUSY" } : ok(action)
      ),
      mock(ok, "reserve"),
    ]
  ) {
    const guard = await createGenerationLedgerBudget(m.connect)(
      claim,
      callId,
      signal(),
    );
    reservationOf(await guard.reserve(context, 0.02));
    const calls = m.calls.filter((q) =>
      q.text.includes("generation_ai_reserve_v2")
    );
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].args, calls[1].args);
  }
});
test("lost mark commit is never repeated; release is distinct; settlement works after abort", async () => {
  const m = mock(ok, "mark_sent");
  const controller = new AbortController();
  const guard = await createGenerationLedgerBudget(m.connect)(
    claim,
    callId,
    controller.signal,
  );
  const r = reservationOf(await guard.reserve(context, 0.02));
  await assert.rejects(guard.markSent!(r), {
    message: "GENERATION_LEDGER_UNAVAILABLE",
  });
  assert.equal(m.invocations.get("mark_sent"), 1);
  controller.abort();
  await guard.release!(r);
  await guard.settle(r, 0.02);
  assert.equal(m.invocations.get("settle"), 1);
  assert.equal(m.invocations.get("release"), 1);
});
test("invalid context, amount and claim handle never send a DB query", async () => {
  const m = mock(ok);
  const guard = await createGenerationLedgerBudget(m.connect)(
    claim,
    callId,
    signal(),
  );
  for (
    const invalid of [
      { ...context, attempt: 3 },
      { ...context, provider: "anthropic" as const },
      { ...context, callId: "other" },
      { ...context, application: "kabumori" },
      { ...context, subject: { kind: "user" as const, userId: claim } },
    ]
  ) assert.equal((await guard.reserve(invalid, 0.02)).allowed, false);
  for (const amount of [0, -1, NaN, Infinity, 1001]) {
    assert.equal((await guard.reserve(context, amount)).allowed, false);
  }
  await assert.rejects(
    guard.markSent!({ id: "foreign", reservedUsd: 0.02, limitIds: [] }),
  );
  await assert.rejects(
    createGenerationLedgerBudget(m.connect)(claim, "incorrect", signal()),
  );
  assert.equal(m.calls.length, 0);
});
test("unknown, retry refusal and not confirmed never allow send", async () => {
  for (
    const code of [
      "NO_MATCHING_POLICY",
      "RETRY_NOT_ALLOWED",
      "INVALID_ARGUMENT",
      "LEDGER_UNAVAILABLE",
      "BUSY",
    ]
  ) {
    const m = mock(() => ({ code }));
    const guard = await createGenerationLedgerBudget(m.connect)(
      claim,
      callId,
      signal(),
    );
    assert.equal((await guard.reserve(context, 0.02)).allowed, false);
    assert.equal(m.invocations.get("reserve"), code === "BUSY" ? 2 : 1);
    assert.equal(m.invocations.get("mark_sent"), undefined);
  }
  const m = mock((action) =>
    action === "mark_sent" ? { code: "ok", maySend: false } : ok(action)
  );
  const guard = await createGenerationLedgerBudget(m.connect)(
    claim,
    callId,
    signal(),
  );
  const r = reservationOf(await guard.reserve(context, 0.02));
  await assert.rejects(guard.markSent!(r), {
    message: "GENERATION_LEDGER_UNAVAILABLE",
  });
});

test("generation never persists a provider ID, including late and repeated settlement", async () => {
  const m = mock(ok);
  const controller = new AbortController();
  const guard = await createGenerationLedgerBudget(m.connect)(claim, callId, controller.signal);
  const r = reservationOf(await guard.reserve(context, 0.02));
  await guard.markSent!(r);
  controller.abort();
  for (const outcome of ["succeeded", "failed", "unknown"] as const) {
    const details = {
      outcome, costBasis: "upper_bound", usage: null, errorCode: null, actualModel: null,
      providerRequestId: "synthetic-1", httpStatus: null, latencyMs: 11, catalogVersion: "synthetic-v1",
    } as const;
    await guard.settle(r, 0.02, details);
    await guard.settle(r, 0.02, details);
    const pair = m.calls.filter((q) => q.text.includes("generation_ai_settle_v2")).slice(-2);
    assert.equal(pair.length, 2);
    assert.deepEqual(pair[0].args, pair[1].args);
    const body = JSON.parse(pair[0].args![2] as string);
    assert.equal(body.outcome, outcome);
    assert.equal(body.estimated_cost_usd, 0.02);
    assert.equal("provider_request_id" in body, false);
  }
  assert.equal(m.invocations.get("mark_sent"), 1);
  assert.equal(m.invocations.get("settle"), 6);
});
