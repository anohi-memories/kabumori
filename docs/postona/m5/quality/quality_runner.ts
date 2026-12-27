// Design 39 §5: isolated future quality trial runner. No default transport,
// no native environment access, no production entry or actual key wiring.
import type { FetchLike } from "../../../../supabase/functions/_shared/ai_provider/adapter.ts";
import type {
  BudgetGuard,
  BudgetReservation,
  BudgetSettlement,
} from "../../../../supabase/functions/_shared/ai_provider/budget.ts";
import {
  AI_PROVIDER_CATALOG_VERSION,
  findModelSpec,
} from "../../../../supabase/functions/_shared/ai_provider/model_catalog.ts";
import type { EnvReader } from "../../../../supabase/functions/_shared/ai_provider/secrets.ts";
import type { FeatureConfig } from "../../../../supabase/functions/_shared/ai_gateway/app_policies.ts";
import type {
  Body,
  Claim,
} from "../../../../supabase/functions/_shared/postona_autopilot/contracts.ts";
import { createSyntheticAutopilotGenerator } from "../../../../supabase/functions/_shared/postona_autopilot/generator.ts";
import { QUALITY_CASES, type QualityCase } from "./cases.ts";

export const QUALITY_APPROVAL_MARK = "POSTONA_M5_QUALITY_APPROVED";
export const QUALITY_CONFIG = Object.freeze({
  maxOutputTokens: 2_000,
  maxInputBytes: 8_192,
  timeoutMs: 30_000,
  reasoningEffort: "medium" as const,
  maxAttempts: 1 as const,
  // Trial policy, not a production policy. The suite-wide cap is separate
  // and mandatory even if the per-operation policy admits the request.
  maxCostUsdPerOperation: 0.1,
});
const UNIT = 100_000_000;
const failure = (code: string) => new Error(code);
const denied = {
  allowed: false,
  reason: "GUARD_UNAVAILABLE",
  limitId: null,
} as const;
function units(amount: number): number {
  return Math.round(amount * UNIT);
}
function capUnits(amount: unknown): number {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    throw failure("QUALITY_CAP_REQUIRED");
  }
  const rounded = Math.round(amount * UNIT);
  const result = rounded / UNIT > amount ? rounded - 1 : rounded;
  if (!Number.isSafeInteger(result) || result <= 0) {
    throw failure("QUALITY_CAP_REQUIRED");
  }
  return result;
}

function feature(model: string): FeatureConfig {
  const spec = findModelSpec(model);
  if (
    !spec || spec.provider !== "openai" ||
    !spec.reasoningEfforts.includes(QUALITY_CONFIG.reasoningEffort)
  ) {
    throw failure("QUALITY_MODEL_NOT_ALLOWED");
  }
  return {
    enabled: true,
    revision: "m5-quality-39-v1",
    provider: "openai",
    model,
    ...QUALITY_CONFIG,
    entitlements: ["postona:x_autopost"],
  };
}

function materials(c: QualityCase, id: string): Claim {
  return {
    claimId: id,
    slotAt: "2026-12-23T00:00:00Z",
    items: [
      { provider: "x", theme: c.theme, tone: c.tone },
      { provider: "threads", theme: c.theme, tone: c.tone },
    ],
  };
}
const histories = (c: QualityCase) => ({
  x: c.previousX,
  threads: c.previousThreads,
});

export type QualityPlan = Readonly<{
  model: string;
  catalogVersion: string;
  config: typeof QUALITY_CONFIG;
  rows: readonly { id: string; upperUsd: number }[];
  totalUpperUsd: number;
}>;

/**
 * Reuse the exact generator prompt/schema and common ledger cost estimator.
 * A synthetic budget always denies at reserve, before any provider request.
 * No hypothetical copy of the system prompt, native env or network is used.
 */
export async function estimateQualityPlan(model: string): Promise<QualityPlan> {
  const config = feature(model);
  const rows: { id: string; upperUsd: number }[] = [];
  for (const c of QUALITY_CASES) {
    let bound: number | undefined, reserveCount = 0, fetchCount = 0;
    const guard: BudgetGuard = {
      reserve(_context, upperBoundUsd) {
        reserveCount++;
        bound = upperBoundUsd;
        return Promise.resolve(denied);
      },
      markSent() {
        throw failure("QUALITY_ESTIMATE_MARK_FORBIDDEN");
      },
      settle() {
        throw failure("QUALITY_ESTIMATE_SETTLE_FORBIDDEN");
      },
      release() {
        return Promise.resolve();
      },
    };
    const generator = createSyntheticAutopilotGenerator({
      feature: config,
      context: { read: () => Promise.resolve(histories(c)) },
      budgetForClaim: () => Promise.resolve(guard),
      fakeReadEnv: (key) =>
        key === "OPENAI_API_KEY" ? "quality-estimate-synthetic-key" : undefined,
      fakeFetch: () => {
        fetchCount++;
        throw failure("QUALITY_ESTIMATE_TRANSPORT_FORBIDDEN");
      },
    });
    try {
      await generator.generate(
        materials(c, crypto.randomUUID()),
        new AbortController().signal,
      );
      throw failure("QUALITY_ESTIMATE_UNEXPECTED_SUCCESS");
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "GENERATION_FAILED") {
        throw error;
      }
    }
    if (
      fetchCount !== 0 || reserveCount !== 1 || typeof bound !== "number" ||
      !Number.isFinite(bound) || bound <= 0
    ) {
      throw failure("QUALITY_ESTIMATE_UNAVAILABLE");
    }
    rows.push({ id: c.id, upperUsd: bound });
  }
  const total = rows.reduce((sum, row) => sum + units(row.upperUsd), 0);
  if (rows.length !== 20 || !Number.isSafeInteger(total)) {
    throw failure("QUALITY_ESTIMATE_UNAVAILABLE");
  }
  return {
    model,
    catalogVersion: AI_PROVIDER_CATALOG_VERSION,
    config: QUALITY_CONFIG,
    rows,
    totalUpperUsd: total / UNIT,
  };
}

export type QualityTrialOptions = Readonly<{
  approval?: string;
  maxUsd?: number;
  model: string;
  signal?: AbortSignal;
}>;
export type QualityTrialDependencies = Readonly<{
  /** Explicit isolated trial injection only. No default live client. */
  fakeReadEnv: EnvReader;
  fakeFetch: FetchLike;
}>;
export type QualityTrialRow = Readonly<{
  id: string;
  status: "generated" | "rejected";
  posts?: readonly Body[];
  outcome?: BudgetSettlement["outcome"];
  errorCode?: string | null;
  review: "pending";
}>;
export type QualityTrialResult = Readonly<{
  plan: QualityPlan;
  cappedUsd: number;
  providerCalls: number;
  reservedUpperUsd: number;
  rows: readonly QualityTrialRow[];
  stopped: boolean;
}>;

/**
 * Gate all execution before touching trial dependencies. A separately
 * approved trial driver may inject its transport later; none is provided
 * by this directory. A marker alone is not real-world spending approval.
 *
 * Use the same M5 generation/validation implementation as the product's
 * explicit synthetic entry; one attempt per case, no retry, and count the
 * entire upper bound as spent even after a refusal/loss. This local trial
 * budget is not the product's durable, user-attributed ledger.
 */
export async function runQualitySuite(
  options: QualityTrialOptions,
  dependencies: QualityTrialDependencies,
): Promise<QualityTrialResult> {
  if (options.approval !== QUALITY_APPROVAL_MARK) {
    throw failure("QUALITY_APPROVAL_REQUIRED");
  }
  const cap = capUnits(options.maxUsd);
  const model = options.model;
  const plan = await estimateQualityPlan(model);
  if (units(plan.totalUpperUsd) > cap) throw failure("QUALITY_CAP_EXCEEDED");
  if (
    typeof dependencies?.fakeReadEnv !== "function" ||
    typeof dependencies.fakeFetch !== "function"
  ) throw failure("QUALITY_TRANSPORT_REQUIRED");
  const readEnv = dependencies.fakeReadEnv;
  const fetchTrial = dependencies.fakeFetch;
  const config = feature(model);
  const signal = options.signal ?? new AbortController().signal;
  const rows: QualityTrialRow[] = [];
  let reserved = 0, providerCalls = 0, stopped = false;
  for (const c of QUALITY_CASES) {
    if (signal.aborted) {
      stopped = true;
      break;
    }
    const estimate = plan.rows.find((row) => row.id === c.id)!;
    const claim = materials(c, crypto.randomUUID());
    let hold: BudgetReservation | undefined,
      marked = false,
      sent = false,
      settled = false,
      breached = false;
    let details: BudgetSettlement | undefined;
    const guard: BudgetGuard = {
      reserve(context, amount) {
        const cost = units(amount);
        if (
          signal.aborted || hold || context.attempt !== 1 ||
          context.provider !== "openai" || context.model !== model ||
          !Number.isSafeInteger(cost) || cost <= 0 ||
          cost > units(estimate.upperUsd) || reserved + cost > cap
        ) return Promise.resolve(denied);
        hold = { id: claim.claimId, reservedUsd: amount, limitIds: [] };
        reserved += cost;
        return Promise.resolve({ allowed: true, reservation: hold });
      },
      markSent(reservation) {
        if (signal.aborted || reservation !== hold || marked) {
          throw failure("QUALITY_SEND_NOT_ALLOWED");
        }
        marked = true;
        return Promise.resolve();
      },
      settle(reservation, cost, settlement) {
        if (reservation !== hold || !marked || !sent || settled) {
          throw failure("QUALITY_SETTLE_NOT_ALLOWED");
        }
        settled = true;
        details = settlement;
        if (
          !Number.isFinite(cost) || cost < 0 ||
          units(cost) > units(reservation.reservedUsd)
        ) breached = true;
        return Promise.resolve();
      },
      release() {
        return Promise.resolve();
      },
    };
    const generator = createSyntheticAutopilotGenerator({
      feature: config,
      context: { read: () => Promise.resolve(histories(c)) },
      budgetForClaim: () => Promise.resolve(guard),
      fakeReadEnv: readEnv,
      fakeFetch: async (input, init) => {
        if (signal.aborted || !marked || sent) {
          throw failure("QUALITY_SEND_NOT_ALLOWED");
        }
        sent = true;
        providerCalls++;
        return await fetchTrial(input, init);
      },
    });
    try {
      const posts = await generator.generate(claim, signal);
      rows.push({
        id: c.id,
        status: "generated",
        posts,
        outcome: details?.outcome,
        errorCode: details?.errorCode,
        review: "pending",
      });
    } catch {
      rows.push({
        id: c.id,
        status: "rejected",
        outcome: details?.outcome,
        errorCode: details?.errorCode,
        review: "pending",
      });
    }
    // No budget release increases the ceiling. Stop on a missing send or
    // missing/unknown settlement; never retry a case in this suite.
    if (
      breached || !sent || !settled || !details || details.outcome === "unknown"
    ) {
      stopped = true;
      break;
    }
  }
  return {
    plan,
    cappedUsd: cap / UNIT,
    providerCalls,
    reservedUpperUsd: reserved / UNIT,
    rows,
    stopped,
  };
}
