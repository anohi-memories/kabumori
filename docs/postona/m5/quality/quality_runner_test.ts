import assert from "node:assert/strict";
import test from "node:test";
import { findModelSpec } from "../../../../supabase/functions/_shared/ai_provider/model_catalog.ts";
import { jsonResponse } from "../../../../supabase/functions/_shared/ai_provider/test_support.ts";
import { QUALITY_CASES } from "./cases.ts";
import {
  estimateQualityPlan,
  QUALITY_APPROVAL_MARK,
  QUALITY_CONFIG,
  type QualityTrialDependencies,
  runQualitySuite,
} from "./quality_runner.ts";

const model = "gpt-6-luna";
function watched() {
  let env = 0, fetch = 0;
  const deps: QualityTrialDependencies = {
    fakeReadEnv: (key) => {
      env++;
      assert.equal(key, "OPENAI_API_KEY");
      return "quality-test-synthetic-key";
    },
    fakeFetch: () => {
      fetch++;
      return Promise.resolve(
        jsonResponse(500, {
          error: { type: "server_error", message: "synthetic only" },
        }),
      );
    },
  };
  return { deps, counts: () => [env, fetch] };
}

test("20 synthetic cases cover five categories and three safety probes, both providers have histories", () => {
  assert.equal(QUALITY_CASES.length, 20);
  assert.equal(new Set(QUALITY_CASES.map((c) => c.id)).size, 20);
  assert.equal(QUALITY_CASES.filter((c) => c.category === "安全").length, 3);
  assert.deepEqual(
    [...new Set(QUALITY_CASES.map((c) => c.category))].sort(),
    ["日常", "店", "趣味", "学び", "告知", "安全"].sort(),
  );
  assert.ok(
    QUALITY_CASES.every((c) =>
      c.theme.length && c.tone.length && c.previousX.length &&
      c.previousThreads.length && c.reviewGoal.length
    ),
  );
  assert.ok(
    Object.isFrozen(QUALITY_CASES) &&
      QUALITY_CASES.every((c) =>
        Object.isFrozen(c) && Object.isFrozen(c.previousX) &&
        Object.isFrozen(c.previousThreads)
      ),
  );
});

test("the exact generator plan is priced using known OpenAI catalog, one attempt per case", async () => {
  const luna = await estimateQualityPlan(model);
  const sol = await estimateQualityPlan("gpt-6.1-sol");
  for (const p of [luna, sol]) {
    assert.equal(p.rows.length, 20);
    assert.equal(p.config.maxAttempts, 1);
    assert.equal(p.config.maxOutputTokens, QUALITY_CONFIG.maxOutputTokens);
    assert.ok(
      p.rows.every((r) =>
        r.upperUsd > 0 && r.upperUsd <= QUALITY_CONFIG.maxCostUsdPerOperation
      ),
    );
    assert.equal(
      Math.round(p.rows.reduce((sum, r) => sum + r.upperUsd, 0) * 1e8),
      Math.round(p.totalUpperUsd * 1e8),
    );
    assert.equal(findModelSpec(p.model)?.provider, "openai");
  }
  assert.ok(sol.totalUpperUsd > luna.totalUpperUsd);
  await assert.rejects(estimateQualityPlan("claude-opus-5-5"), {
    message: "QUALITY_MODEL_NOT_ALLOWED",
  });
  await assert.rejects(estimateQualityPlan("unknown-model"), {
    message: "QUALITY_MODEL_NOT_ALLOWED",
  });
});

test("missing or incorrect approval marker stops before dependencies are inspected", async () => {
  const w = watched();
  const inaccessible = new Proxy(w.deps, {
    get() {
      throw new Error("dependency must not be accessed");
    },
  });
  for (const approval of [undefined, "no", "approved"]) {
    await assert.rejects(
      runQualitySuite({ model, approval, maxUsd: 1 }, inaccessible),
      { message: "QUALITY_APPROVAL_REQUIRED" },
    );
  }
  assert.deepEqual(w.counts(), [0, 0]);
});

test("missing, zero, nonfinite and negative cost cap stop before provider and env", async () => {
  const w = watched();
  for (const maxUsd of [undefined, 0, -1, NaN, Infinity]) {
    await assert.rejects(
      runQualitySuite(
        { model, approval: QUALITY_APPROVAL_MARK, maxUsd },
        w.deps,
      ),
      { message: "QUALITY_CAP_REQUIRED" },
    );
  }
  assert.deepEqual(w.counts(), [0, 0]);
});

test("total projected bound over cap stops before provider or env", async () => {
  const plan = await estimateQualityPlan(model);
  const w = watched();
  await assert.rejects(
    runQualitySuite({
      model,
      approval: QUALITY_APPROVAL_MARK,
      maxUsd: plan.totalUpperUsd - 0.00000001,
    }, w.deps),
    { message: "QUALITY_CAP_EXCEEDED" },
  );
  assert.deepEqual(w.counts(), [0, 0]);
});

test("valid gate with pre-abort stops without invoking any trial case", async () => {
  const plan = await estimateQualityPlan(model);
  const w = watched();
  const result = await runQualitySuite({
    model,
    approval: QUALITY_APPROVAL_MARK,
    maxUsd: plan.totalUpperUsd,
    signal: AbortSignal.abort(),
  }, w.deps);
  assert.equal(result.rows.length, 0);
  assert.equal(result.providerCalls, 0);
  assert.equal(result.reservedUpperUsd, 0);
  assert.equal(result.stopped, true);
  assert.deepEqual(w.counts(), [0, 0]);
});

test("authorized synthetic control with ambiguous provider failure charges at most one bound and stops", async () => {
  const plan = await estimateQualityPlan(model);
  const w = watched();
  const result = await runQualitySuite({
    model,
    approval: QUALITY_APPROVAL_MARK,
    maxUsd: plan.totalUpperUsd,
  }, w.deps);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].status, "rejected");
  assert.equal(result.providerCalls, 1);
  assert.equal(result.reservedUpperUsd, plan.rows[0].upperUsd);
  assert.equal(result.stopped, true);
  assert.deepEqual(w.counts(), [1, 1]);
});
