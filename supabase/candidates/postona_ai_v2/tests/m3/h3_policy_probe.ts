// H3 independent design 50 §1 oracle, based on the approved pre-change
// generator and price catalog at daa15e1a. No runtime implementation imported.
import assert from "node:assert/strict";
import type { FeatureConfig } from "./supabase/functions/_shared/ai_gateway/app_policies.ts";
import type { BudgetGuard } from "./supabase/functions/_shared/ai_provider/budget.ts";
import type {
  Body,
  Claim,
} from "./supabase/functions/_shared/postona_autopilot/contracts.ts";
import {
  createSyntheticAutopilotGenerator,
  POSTONA_AUTOPILOT_GENERATION_ENABLED,
} from "./supabase/functions/_shared/postona_autopilot/generator.ts";
import { WORKER_SECRET_HEADER } from "./supabase/functions/_shared/postona_autopilot/worker_http.ts";

// Independent input accounting in ledger units of 10^-8 USD. Sizes are
// frozen from approved prompt/schema bytes, rather than read from candidate.
const promptBytes = 858;
const schemaBytes = 341;
const schemaNameBytes = 23;
const framingTokens = 2048;
const fixedTokens = promptBytes + schemaBytes + schemaNameBytes + framingTokens;
const unit = 100_000_000;
const syntheticKey = "h3-synthetic-provider-key-012345678901";
const workerKey = "h3-synthetic-worker-key-012345678901";
const encoder = new TextEncoder();
const bytes = (s: string) => encoder.encode(s).length;

// For the selected models, input <= 200k bytes + fixed overhead, below the
// higher Sol pricing tier. Prices are integer ledger units per token.
const pricing = {
  "gpt-6-luna": { input: 10, output: 50 },
  "gpt-6.1-sol": { input: 200, output: 1000 },
} as const;
type Model = keyof typeof pricing;
type Config = FeatureConfig & { model: Model };

function operationUnits(
  feature: Pick<
    Config,
    "model" | "maxInputBytes" | "maxOutputTokens" | "maxAttempts"
  >,
): number {
  const price = pricing[feature.model];
  const perAttempt = (fixedTokens + feature.maxInputBytes) * price.input +
    feature.maxOutputTokens * price.output;
  assert.ok(Number.isSafeInteger(perAttempt));
  return perAttempt * feature.maxAttempts;
}

const base: Config = {
  enabled: true,
  revision: "h3-design50",
  provider: "openai",
  model: "gpt-6-luna",
  reasoningEffort: "low",
  maxOutputTokens: 1000,
  timeoutMs: 10000,
  maxAttempts: 1,
  maxInputBytes: 8000,
  maxCostUsdPerOperation: 1,
  entitlements: ["postona:x_autopost"],
};
type Trial = {
  name: string;
  feature: Config;
  inputBytes: number;
  unicode: boolean;
  accepted: boolean;
  retry: boolean;
};
const trials: Trial[] = [];
for (const model of ["gpt-6-luna", "gpt-6.1-sol"] as const) {
  for (const attempts of [1, 2] as const) {
    const feature: Config = { ...base, model, maxAttempts: attempts };
    const units = operationUnits(feature);
    for (const diff of [-1, 0, 1]) {
      const accepted = diff >= 0;
      const cfg = { ...feature, maxCostUsdPerOperation: (units + diff) / unit };
      for (
        const shape of [
          { name: "short", size: 128, unicode: false },
          { name: "full-ascii", size: cfg.maxInputBytes, unicode: false },
          { name: "full-japanese", size: cfg.maxInputBytes, unicode: true },
        ]
      ) {
        trials.push({
          name: `${model}/${attempts}/${
            diff === 0 ? "equal" : diff < 0 ? "below" : "above"
          }/${shape.name}`,
          feature: cfg,
          inputBytes: shape.size,
          unicode: shape.unicode,
          accepted,
          retry: false,
        });
      }
      // Only an actual measured 429 followed by a successful second
      // attempt may exercise both reservations under the same operation cap.
      if (attempts === 2 && accepted) {
        trials.push({
          name: `${model}/2/${diff === 0 ? "equal" : "above"}/full-retry`,
          feature: cfg,
          inputBytes: cfg.maxInputBytes,
          unicode: true,
          accepted: true,
          retry: true,
        });
      }
    }
  }
}

function makeClaim(inputBytes: number, unicode: boolean): Claim {
  const claim: Claim = {
    claimId: crypto.randomUUID(),
    slotAt: "2026-12-24T00:00:00Z",
    items: [{ provider: "x", theme: "", tone: "plain" }],
  };
  const data = () =>
    JSON.stringify({ materials: [{ ...claim.items[0], previousPosts: [] }] });
  const remain = inputBytes - bytes(data());
  assert.ok(remain >= 0);
  claim.items[0].theme = unicode
    ? "日".repeat(Math.floor(remain / 3)) + "a".repeat(remain % 3)
    : "a".repeat(remain);
  assert.equal(bytes(data()), inputBytes);
  return claim;
}

type Counters = {
  context: number;
  budgetFactory: number;
  reserve: number;
  marked: number;
  settled: number;
  release: number;
  provider: number;
  env: number;
};
function emptyCounts(): Counters {
  return {
    context: 0,
    budgetFactory: 0,
    reserve: 0,
    marked: 0,
    settled: 0,
    release: 0,
    provider: 0,
    env: 0,
  };
}

/** Actual product generator with only explicit synthetic dependencies. */
async function actualGeneration(trial: Trial) {
  const c = emptyCounts();
  const claim = makeClaim(trial.inputBytes, trial.unicode);
  const reservationAmounts: number[] = [];
  const attempts: number[] = [];
  const expectedBody: Body[] = [{
    provider: "x",
    body: "朝の散歩を楽しみました。",
  }];
  const ledger: BudgetGuard = {
    reserve: (ctx, amount) => {
      c.reserve++;
      reservationAmounts.push(amount);
      assert.notEqual(ctx.attempt, undefined);
      attempts.push(ctx.attempt!);
      return Promise.resolve({
        allowed: true,
        reservation: {
          id: crypto.randomUUID(),
          limitIds: [],
          reservedUsd: amount,
        },
      });
    },
    markSent: () => {
      c.marked++;
      return Promise.resolve();
    },
    settle: () => {
      c.settled++;
      return Promise.resolve();
    },
    release: () => {
      c.release++;
      return Promise.resolve();
    },
  };
  const generator = createSyntheticAutopilotGenerator({
    feature: trial.feature,
    context: {
      read: (id) => {
        c.context++;
        assert.equal(id, claim.claimId);
        return Promise.resolve({ x: [] });
      },
    },
    budgetForClaim: () => {
      c.budgetFactory++;
      return Promise.resolve(ledger);
    },
    fakeReadEnv: (name) => {
      c.env++;
      assert.equal(name, "OPENAI_API_KEY");
      return syntheticKey;
    },
    fakeFetch: (url, init) => {
      c.provider++;
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(init?.method, "POST");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, trial.feature.model);
      assert.equal(
        bytes(body.input),
        trial.inputBytes,
        "real serialized content size",
      );
      assert.equal(
        bytes(body.instructions),
        promptBytes,
        "approved real prompt length",
      );
      assert.equal(body.text.format.name, "postona_autopilot_posts");
      assert.equal(bytes(body.text.format.name), schemaNameBytes);
      assert.equal(body.text.format.schema.type, "object");
      assert.deepEqual(body.text.format.schema.required, ["posts"]);
      assert.equal(body.text.format.schema.properties.posts.type, "array");
      assert.deepEqual(
        body.text.format.schema.properties.posts.items.properties.provider.enum,
        ["x", "threads"],
      );
      assert.equal(body.max_output_tokens, trial.feature.maxOutputTokens);
      if (trial.retry && c.provider === 1) {
        return Promise.resolve(Response.json({
          error: { type: "rate_limit_error", message: "synthetic" },
        }, { status: 429, headers: { "retry-after": "0" } }));
      }
      return Promise.resolve(Response.json({
        status: "completed",
        model: trial.feature.model,
        usage: { input_tokens: 100, output_tokens: 30 },
        output: [{
          content: [{
            type: "output_text",
            text: JSON.stringify({ posts: expectedBody }),
          }],
        }],
      }));
    },
    sleep: async () => {},
  });
  let accepted = false, error: string | null = null;
  try {
    const result = await generator.generate(
      claim,
      new AbortController().signal,
    );
    assert.deepEqual(result, expectedBody);
    accepted = true;
  } catch (e) {
    error = String(e);
    assert.equal(error, "Error: GENERATION_FAILED");
  }
  return { accepted, error, counters: c, claim, reservationAmounts, attempts };
}

type RuntimeObservation = {
  /** Actual runtime deps followed by the actual generation handler. */
  status: number;
  body: unknown;
  dbConnections: number;
  generationClaims: number;
  providerCalls: number;
  /** Whether the runtime produced a usable generation adapter. */
  configured: boolean;
  /** Synthetic saved bodies observed in the actual handler path. */
  saved: number;
};
/** Bind only when H4 has reported its fixed runtime interface.
 * The implementation-specific binding must count the real connection and
 * claim operations; absence of a binding must never count as a runtime PASS.
 */
export type RuntimeBinding = (input: {
  feature: Config;
  claim: Claim;
  workerKey: string;
  providerKey: string;
  retry: boolean;
}) => Promise<RuntimeObservation>;
export type PolicyBinding = (feature: Config) => unknown;

// Pass this request directly to the shipped handler; never open a listener.
export function syntheticWorkerRequest(key: string): Request {
  return new Request("https://h3.invalid/generation", {
    method: "POST",
    headers: { [WORKER_SECRET_HEADER]: key },
  });
}

export async function runPolicySuite(
  bindings?: { policy: PolicyBinding; runtime: RuntimeBinding },
) {
  assert.equal(POSTONA_AUTOPILOT_GENERATION_ENABLED, false);
  const observations = [];
  for (const trial of trials) {
    const result = await actualGeneration(trial);
    const failures: string[] = [];
    const check = (name: string, fn: () => void) => {
      try {
        fn();
      } catch (e) {
        failures.push(`${name}: ${String(e)}`);
      }
    };
    check(
      "generation acceptance",
      () => assert.equal(result.accepted, trial.accepted),
    );
    if (trial.accepted) {
      const count = trial.retry ? 2 : 1;
      check("actual provider/ledger calls", () => {
        assert.equal(result.counters.context, 1);
        assert.equal(result.counters.budgetFactory, 1);
        assert.equal(result.counters.reserve, count);
        assert.equal(result.counters.marked, count);
        assert.equal(result.counters.settled, count);
        assert.equal(result.counters.provider, count);
        assert.deepEqual(result.attempts, trial.retry ? [1, 2] : [1]);
        assert.ok(
          result.reservationAmounts.every((n) => Number.isFinite(n) && n > 0),
        );
        // Each full input uses the independently measured request bound.
        assert.ok(
          result.reservationAmounts.reduce((a, b) => a + b, 0) <=
            trial.feature.maxCostUsdPerOperation,
        );
        if (trial.inputBytes === trial.feature.maxInputBytes) {
          const attempt =
            (operationUnits(trial.feature) / trial.feature.maxAttempts) / unit;
          assert.ok(
            result.reservationAmounts.every((n) =>
              Math.abs(n - attempt) < 1e-12
            ),
          );
        }
      });
    } else {
      check(
        "refused generation side effects",
        () => assert.deepEqual(result.counters, emptyCounts()),
      );
    }
    let policyResult: unknown = "NOT_RUN";
    let runtimeResult: RuntimeObservation | string = "NOT_RUN";
    if (bindings) {
      // No real I/O permissions. The exported synchronous policy sees only config.
      const p = bindings.policy(trial.feature);
      policyResult = p === null ? null : "usable";
      check("policy synchronous and acceptance", () => {
        assert.ok(!(p instanceof Promise));
        assert.notEqual(p, undefined);
        assert.equal(p !== null, trial.accepted);
        assert.ok(
          !JSON.stringify(p).includes("あなたはPOSTONAの自動投稿文"),
          "policy leaks instructions",
        );
        if (p && typeof p === "object") {
          assert.ok(!Object.hasOwn(p, "systemInstructions"));
        }
      });
      runtimeResult = await bindings.runtime({
        feature: trial.feature,
        claim: result.claim,
        workerKey,
        providerKey: syntheticKey,
        retry: trial.retry,
      });
      const observed = runtimeResult;
      check(
        "runtime and actual generator agree",
        () => assert.equal(observed.configured, trial.accepted),
      );
      if (!trial.accepted) {
        check("fail closed before DB", () => {
          assert.equal(observed.status, 503);
          assert.deepEqual(observed.body, { processed: 0, errors: 1 });
          assert.equal(observed.dbConnections, 0);
          assert.equal(observed.generationClaims, 0);
          assert.equal(observed.providerCalls, 0);
          assert.equal(observed.saved, 0);
        });
      } else {
        check("actual handler accepts configured full input", () => {
          assert.equal(observed.status, 200);
          assert.equal(observed.generationClaims, 1);
          assert.equal(observed.providerCalls, trial.retry ? 2 : 1);
          assert.equal(observed.saved, 1);
        });
      }
    }
    observations.push({
      name: trial.name,
      expected: trial.accepted,
      maxCost: trial.feature.maxCostUsdPerOperation,
      inputBytes: trial.inputBytes,
      generation: result.accepted,
      counters: result.counters,
      reservationAmounts: result.reservationAmounts,
      policy: policyResult,
      runtime: runtimeResult,
      failures,
      result: failures.length
        ? "FAIL"
        : bindings
        ? "PASS"
        : "CONTROL_PASS_RUNTIME_NOT_RUN",
    });
  }
  return {
    state: observations.some((r) => r.failures.length)
      ? "FAIL"
      : bindings
      ? "PASS"
      : "CONTROL_PASS_RUNTIME_NOT_RUN",
    count: trials.length,
    passed: observations.filter((r) => !r.failures.length).length,
    runtimeBound: !!bindings,
    observations,
  };
}

if (import.meta.main) {
  const result = await runPolicySuite();
  console.log(JSON.stringify(result, null, 2));
  if (result.state === "FAIL") Deno.exit(1);
}
