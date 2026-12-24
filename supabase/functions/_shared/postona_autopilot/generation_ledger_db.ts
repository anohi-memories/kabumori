// M5 candidate, design 35 §3: fixed claim-bound DB calls. No connection,
// environment, HTTP transport or caller-supplied ledger identity is created.
import type {
  BudgetCallContext,
  BudgetDecision,
  BudgetDenyReason,
  BudgetGuard,
  BudgetReservation,
  BudgetSettlement,
} from "../ai_provider/budget.ts";
import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import { isUuid } from "./contracts.ts";
import { boundedConnect } from "./db_connection.ts";

const unavailable = () => new Error("GENERATION_LEDGER_UNAVAILABLE");
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export async function claimCallId(claimId: string): Promise<string> {
  if (!isUuid(claimId)) throw unavailable();
  const hash = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode("postona-autopilot-generation:" + claimId),
    ),
  );
  return "postona-auto:" +
    Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

const SQL = {
  reserve:
    "SELECT postona_ai.generation_ai_reserve_v2($1::uuid,$2::integer,$3::text,$4::numeric)::text",
  markSent:
    "SELECT postona_ai.generation_ai_mark_sent_v2($1::uuid,$2::integer)::text",
  settle:
    "SELECT postona_ai.generation_ai_settle_v2($1::uuid,$2::integer,$3::jsonb)::text",
  release:
    "SELECT postona_ai.generation_ai_release_v2($1::uuid,$2::integer)::text",
} as const;

function deny(reason: BudgetDenyReason): BudgetDecision {
  return { allowed: false, reason, limitId: null };
}

function denyReason(code: unknown): BudgetDenyReason {
  switch (code) {
    case "NO_MATCHING_POLICY":
      return "NO_MATCHING_LIMIT";
    case "CALL_LIMIT":
    case "COST_LIMIT":
    case "PER_CALL_LIMIT":
    case "ATTEMPT_FINALIZED":
      return code;
    case "ATTEMPT_IN_FLIGHT":
    case "SEND_NOT_CONFIRMED":
      return "SEND_NOT_CONFIRMED";
    case "INVALID_ARGUMENT":
      return "INVALID_AMOUNT";
    default:
      return "GUARD_UNAVAILABLE";
  }
}

function ceilUsd(value: number): number {
  return Math.ceil(value * 100_000_000) / 100_000_000;
}

function identifier(
  value: string | null | undefined,
  max = 128,
): string | null {
  return typeof value === "string" && value.length <= max &&
      /^[A-Za-z0-9][A-Za-z0-9_.:/-]*$/u.test(value)
    ? value
    : null;
}

function settlementResult(
  cost: number,
  held: number,
  details?: BudgetSettlement,
): Record<string, unknown> {
  const settlement = details ?? {
    outcome: "unknown",
    costBasis: "upper_bound",
    usage: null,
    errorCode: null,
    actualModel: null,
    providerRequestId: null,
    httpStatus: null,
    latencyMs: 0,
    catalogVersion: "unspecified",
  };
  const result: Record<string, unknown> = {
    outcome: settlement.outcome,
    cost_basis: settlement.costBasis,
    estimated_cost_usd: ceilUsd(
      Number.isFinite(cost) && cost >= 0 ? cost : held,
    ),
    price_catalog_version: identifier(settlement.catalogVersion, 64) ??
      "unspecified",
    latency_ms: Number.isFinite(settlement.latencyMs)
      ? Math.max(0, Math.round(settlement.latencyMs))
      : 0,
  };
  if (settlement.costBasis === "measured" && settlement.usage) {
    const usage = settlement.usage;
    result.input_tokens = usage.inputTokens;
    result.cache_read_input_tokens = usage.cacheReadInputTokens;
    result.cache_write_5m_input_tokens = usage.cacheWrite5mInputTokens;
    result.cache_write_1h_input_tokens = usage.cacheWrite1hInputTokens;
    result.output_tokens = usage.outputTokens;
    if (
      usage.reasoningOutputTokens !== null &&
      usage.reasoningOutputTokens <= usage.outputTokens
    ) {
      result.reasoning_output_tokens = usage.reasoningOutputTokens;
    }
  }
  const actualModel = identifier(settlement.actualModel);
  if (actualModel) result.actual_model = actualModel;
  const requestId = identifier(settlement.providerRequestId);
  if (requestId) result.provider_request_id = requestId;
  if (
    settlement.errorCode && /^[A-Z][A-Z0-9_]{0,63}$/u.test(settlement.errorCode)
  ) {
    result.error_code = settlement.errorCode;
  }
  if (
    Number.isInteger(settlement.httpStatus) && settlement.httpStatus! >= 100 &&
    settlement.httpStatus! <= 599
  ) {
    result.http_status = settlement.httpStatus;
  }
  return result;
}

function validCall(context: BudgetCallContext, callId: string): boolean {
  return context.callId === callId &&
    (context.attempt === 1 || context.attempt === 2) &&
    context.provider === "openai" && context.application === "postona" &&
    context.feature === "autopilot_generation" &&
    context.logicalRole === "postona.autopilot.generate" &&
    (context.subject === undefined || context.subject.kind === "system") &&
    identifier(context.model) !== null;
}

/**
 * The caller injects the existing daily-runner connection. Each call commits
 * before an allow result can escape. An ambiguous mark_sent is never retried.
 * The local reservation handle carries no DB reservation ID or user identity.
 */
export function createGenerationLedgerBudget(connect: PgConnect) {
  return async (
    claimId: string,
    callId: string,
    signal: AbortSignal,
  ): Promise<BudgetGuard> => {
    if (signal.aborted || await claimCallId(claimId) !== callId) {
      throw unavailable();
    }
    const held = new Map<string, { attempt: number; amount: number }>();
    async function query(
      action: keyof typeof SQL,
      args: unknown[],
      cancellable: boolean,
    ): Promise<Record<string, unknown>> {
      const active = () => !cancellable || !signal.aborted;
      if (!active()) throw unavailable();
      let session;
      try {
        session = await boundedConnect(
          connect,
          () => active() ? Infinity : 0,
        )();
        if (!active()) throw unavailable();
        const { client } = session;
        await client.queryArray({
          text: "BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE",
        });
        await client.queryArray({
          text: "SET LOCAL ROLE postona_ai_daily_runner",
        });
        await client.queryArray({ text: "SET LOCAL statement_timeout = '4s'" });
        const { rows } = await client.queryArray({ text: SQL[action], args });
        if (
          rows.length !== 1 || rows[0].length !== 1 ||
          typeof rows[0][0] !== "string"
        ) throw unavailable();
        const result: unknown = JSON.parse(rows[0][0]);
        if (!isRecord(result) || typeof result.code !== "string") {
          throw unavailable();
        }
        await client.queryArray({ text: "COMMIT" });
        if (!active()) throw unavailable();
        return result;
      } catch {
        await session?.client.queryArray({ text: "ROLLBACK" }).catch(() =>
          undefined
        );
        throw unavailable();
      } finally {
        await session?.release().catch(() => undefined);
      }
    }
    function lookup(reservation: BudgetReservation) {
      const row = held.get(reservation.id);
      if (!row) throw unavailable();
      return row;
    }
    return {
      async reserve(context, amount) {
        if (!validCall(context, callId) || signal.aborted) {
          return deny("GUARD_UNAVAILABLE");
        }
        if (!(Number.isFinite(amount) && amount > 0 && amount <= 1000)) {
          return deny("INVALID_AMOUNT");
        }
        const attempt = context.attempt!;
        const rounded = ceilUsd(amount);
        const args = [claimId, attempt, context.model, rounded];
        // An uncertain reserve is safe to repeat with the identical claim,
        // attempt, model and amount; only the database can give a send permit.
        let result: Record<string, unknown> | undefined;
        for (let n = 0; n < 2 && !signal.aborted; n++) {
          try {
            result = await query("reserve", args, true);
            if (result.code !== "BUSY") break;
          } catch {
            result = undefined;
          }
        }
        if (result?.code !== "ok" || signal.aborted) {
          return deny(denyReason(result?.code));
        }
        const id = callId + "#" + attempt;
        held.set(id, { attempt, amount: rounded });
        return {
          allowed: true,
          reservation: { id, limitIds: [], reservedUsd: rounded },
        };
      },
      async markSent(reservation) {
        const row = lookup(reservation);
        const result = await query("markSent", [claimId, row.attempt], true);
        if (result.code !== "ok" || result.maySend !== true) {
          throw unavailable();
        }
      },
      async settle(reservation, amount, details) {
        const row = lookup(reservation);
        // Settlement must still be attempted after runtime cancellation or
        // deletion of the claim. Only the DB's historical identity is used.
        const result = await query("settle", [
          claimId,
          row.attempt,
          JSON.stringify(settlementResult(amount, row.amount, details)),
        ], false);
        if (result.code !== "ok") throw unavailable();
      },
      async release(reservation) {
        const row = lookup(reservation);
        const result = await query("release", [claimId, row.attempt], false);
        if (result.code !== "ok") throw unavailable();
      },
    };
  };
}
