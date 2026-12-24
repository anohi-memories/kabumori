import assert from "node:assert/strict";
import {
  runPolicySuite,
  type RuntimeBinding,
  syntheticWorkerRequest,
} from "./h3_policy_probe.ts";
import {
  autopilotGenerationPolicy,
  createSyntheticAutopilotGenerator,
} from "./supabase/functions/_shared/postona_autopilot/generator.ts";
import {
  AUTOPILOT_RUNTIME_ENV,
  createAutopilotRuntimeParts,
} from "./supabase/functions/_shared/postona_autopilot/runtime.ts";
import {
  createGenerateHandler,
  WORKER_SECRET_NAME,
} from "./supabase/functions/_shared/postona_autopilot/worker_http.ts";

const runtime: RuntimeBinding = async ({
  feature,
  claim,
  workerKey,
  providerKey,
  retry,
}) => {
  const dbUrl = "postgresql://h3_synthetic:synthetic@db.h3.invalid/autopilot";
  const responses = new Map([
    [AUTOPILOT_RUNTIME_ENV.daily, dbUrl],
    [AUTOPILOT_RUNTIME_ENV.feature, JSON.stringify(feature)],
    [AUTOPILOT_RUNTIME_ENV.openai, providerKey],
    [WORKER_SECRET_NAME, workerKey],
  ]);
  const env = { get: (name: string) => responses.get(name) };
  let dbConnections = 0, generationClaims = 0, providerCalls = 0, saved = 0;
  let factories = 0, generatorFactories = 0, released = 0, claimQueries = 0;
  let pendingTransactions = 0;
  const dispatchErrors: string[] = [];
  const output = [{ provider: "x", body: "朝の散歩を楽しみました。" }];
  const ledgerEvents: string[] = [];
  const parts = createAutopilotRuntimeParts(env, {
    connectFactory: ({ databaseUrl }) => {
      factories++;
      assert.equal(databaseUrl, dbUrl);
      return () => {
        dbConnections++;
        let transaction = false;
        return Promise.resolve({
          client: {
            queryArray({ text, args }) {
              const rows = (value: unknown) =>
                Promise.resolve({ rows: [[JSON.stringify(value)]] });
              try {
                if (text.startsWith("BEGIN ISOLATION LEVEL READ COMMITTED")) {
                  assert.equal(transaction, false);
                  transaction = true;
                  pendingTransactions++;
                  return Promise.resolve({ rows: [] });
                }
                assert.equal(transaction, true);
                if (text === "COMMIT" || text === "ROLLBACK") {
                  transaction = false;
                  pendingTransactions--;
                  return Promise.resolve({ rows: [] });
                }
                if (
                  text === "SET LOCAL ROLE postona_ai_daily_runner" ||
                  /^SET LOCAL statement_timeout = '[34]s'$/.test(text)
                ) return Promise.resolve({ rows: [] });
                if (
                  text ===
                    "SELECT to_jsonb(postona_ai.generation_sweep_v2())::text"
                ) {
                  return rows(0);
                }
                const rpc = /^SELECT postona_ai\.(generation_[a-z_]+_v2)\(/
                  .exec(text)?.[1];
                switch (rpc) {
                  case "generation_claim_v2":
                    assert.deepEqual(args, [1]);
                    if (claimQueries++ > 0) {
                      return rows({ code: "ok", claims: [] });
                    }
                    generationClaims++;
                    return rows({ code: "ok", claims: [claim] });
                  case "generation_context_v2":
                    assert.deepEqual(args, [claim.claimId]);
                    return rows({ x: [] });
                  case "generation_ai_reserve_v2":
                    assert.equal(args?.[0], claim.claimId);
                    assert.equal(args?.[1], providerCalls + 1);
                    assert.equal(args?.[2], feature.model);
                    assert.ok(typeof args?.[3] === "number" && args[3] > 0);
                    ledgerEvents.push("reserve");
                    return rows({ code: "ok" });
                  case "generation_ai_mark_sent_v2":
                    assert.deepEqual(args, [claim.claimId, providerCalls + 1]);
                    ledgerEvents.push("mark");
                    return rows({ code: "ok", maySend: true });
                  case "generation_ai_settle_v2":
                    assert.equal(args?.[0], claim.claimId);
                    assert.equal(args?.[1], providerCalls);
                    ledgerEvents.push("settle");
                    return rows({ code: "ok" });
                  case "generation_save_v2":
                    assert.equal(args?.[0], claim.claimId);
                    assert.deepEqual(JSON.parse(String(args?.[1])), output);
                    saved++;
                    return rows({ code: "ok" });
                  case "generation_fail_v2":
                    assert.deepEqual(args, [
                      claim.claimId,
                      "GENERATION_FAILED",
                    ]);
                    return rows({ code: "ok" });
                  default:
                    throw new Error("unexpected synthetic SQL operation");
                }
              } catch (e) {
                dispatchErrors.push(String(e));
                return Promise.reject(e);
              }
            },
          },
          release() {
            released++;
            assert.equal(transaction, false);
            return Promise.resolve();
          },
        });
      };
    },
    generatorFactory: (options) => {
      assert.ok(options);
      generatorFactories++;
      return createSyntheticAutopilotGenerator({
        ...options,
        fakeReadEnv: options.readEnv,
        fakeFetch: options.fetch,
        sleep: () => Promise.resolve(),
      });
    },
    fetch: (input, init) => {
      try {
        providerCalls++;
        assert.equal(pendingTransactions, 0);
        assert.equal(String(input), "https://api.openai.com/v1/responses");
        assert.equal(init?.method, "POST");
        assert.equal(init.redirect, "error");
        const request = JSON.parse(String(init.body));
        const material = JSON.stringify({
          materials: [{ ...claim.items[0], previousPosts: [] }],
        });
        assert.equal(request.input, material);
        assert.equal(request.model, feature.model);
        assert.deepEqual(ledgerEvents.slice(-2), ["reserve", "mark"]);
        if (retry && providerCalls === 1) {
          return Promise.resolve(Response.json({
            error: { type: "rate_limit_error", message: "synthetic" },
          }, { status: 429, headers: { "retry-after": "0" } }));
        }
        return Promise.resolve(Response.json({
          status: "completed",
          model: feature.model,
          usage: { input_tokens: 100, output_tokens: 30 },
          output: [{
            content: [{
              type: "output_text",
              text: JSON.stringify({ posts: output }),
            }],
          }],
        }));
      } catch (e) {
        dispatchErrors.push(String(e));
        return Promise.reject(e);
      }
    },
  });
  const handler = createGenerateHandler(env, parts.generate, {
    enabled: true,
    realSendEnabled: false,
  });
  assert.equal(factories, 0, "parts construction must be lazy");
  const response = await handler(syntheticWorkerRequest(workerKey));
  const body = await response.json();
  assert.deepEqual(dispatchErrors, []);
  assert.equal(released, dbConnections);
  assert.equal(pendingTransactions, 0);
  if (response.status === 503) {
    assert.equal(factories, 0);
    assert.equal(generatorFactories, 0);
    assert.equal(claimQueries, 0);
    assert.deepEqual(ledgerEvents, []);
  } else {
    assert.ok(factories > 0 && generatorFactories > 0);
    assert.equal(claimQueries, 2, "one claimed job followed by empty read");
    assert.deepEqual(
      ledgerEvents,
      Array.from({ length: providerCalls }, () => ["reserve", "mark", "settle"])
        .flat(),
    );
    assert.deepEqual(body, { processed: 1, errors: 0 });
  }
  return {
    status: response.status,
    body,
    dbConnections,
    generationClaims,
    providerCalls,
    configured: generatorFactories > 0,
    saved,
  };
};

const result = await runPolicySuite({
  policy: autopilotGenerationPolicy,
  runtime,
});
console.log(JSON.stringify(result, null, 2));
if (result.state !== "PASS") Deno.exit(1);
