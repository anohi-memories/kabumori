import { parseFeatureConfig } from "../ai_gateway/postona_post_assist_edge.ts";
import { resolveProviderApiKey } from "../ai_provider/secrets.ts";
import type { DbSession, TextGenerator } from "./contracts.ts";
import { createDbSession } from "./db.ts";
import { createGenerationContextReader } from "./generation_context_db.ts";
import { createGenerationLedgerBudget } from "./generation_ledger_db.ts";
import {
  autopilotGenerationPolicy,
  createAutopilotGenerator,
  POSTONA_AUTOPILOT_GENERATION_ENABLED,
} from "./generator.ts";
import {
  DAILY_DATABASE_URL,
  databaseUrl,
  guarded,
  type RuntimeEnv,
  type RuntimeOptions,
  runtimePorts,
  unavailable,
  unusedConnection,
} from "./runtime_common.ts";
import type { createGenerateHandler } from "./worker_http.ts";

export const AUTOPILOT_GENERATE_ENV = Object.freeze({
  daily: DAILY_DATABASE_URL,
  feature: "POSTONA_AUTOPILOT_GENERATION_FEATURE",
  openai: "OPENAI_API_KEY",
});

type GenerateOptions =
  & RuntimeOptions
  & Readonly<{
    generatorFactory?: typeof createAutopilotGenerator;
  }>;

function generationFeature(env: RuntimeEnv) {
  const feature = parseFeatureConfig(env.get(AUTOPILOT_GENERATE_ENV.feature));
  if (!feature || !autopilotGenerationPolicy(feature)) throw unavailable();
  return feature;
}

/** Assemble lazy generation dependencies for the authenticated worker factory. */
export function createAutopilotGenerateRuntime(
  env: RuntimeEnv,
  options: GenerateOptions = {},
): NonNullable<Parameters<typeof createGenerateHandler>[1]> {
  const { connect, transport } = runtimePorts(options);
  let generationDb: DbSession | undefined;
  return {
    // worker_http reads generator twice before calling db(), without an
    // await. Each access replaces the snapshot; db() consumes the latest
    // one, so no earlier request can supply its settings to a later one.
    get generator(): TextGenerator | undefined {
      generationDb = undefined;
      // Do not claim and fail work while the production generator's own
      // static gate is still off. Synthetic factories are explicit test seams.
      if (
        !POSTONA_AUTOPILOT_GENERATION_ENABLED && !options.generatorFactory
      ) {
        return undefined;
      }
      return guarded(() => {
        const url = databaseUrl(env, AUTOPILOT_GENERATE_ENV.daily);
        const feature = generationFeature(env);
        const key = resolveProviderApiKey("openai", (name) => env.get(name));
        if (!key.ok) throw unavailable();
        const daily = connect(url);
        const generator =
          (options.generatorFactory ?? createAutopilotGenerator)({
            feature,
            context: createGenerationContextReader(daily),
            budgetForClaim: createGenerationLedgerBudget(daily),
            readEnv: (name) =>
              name === AUTOPILOT_GENERATE_ENV.openai
                ? key.key.reveal()
                : undefined,
            fetch: transport(["https://api.openai.com"], feature.timeoutMs),
          });
        generationDb = createDbSession({ daily, worker: unusedConnection });
        return generator;
      });
    },
    db() {
      const db = generationDb;
      generationDb = undefined;
      if (!db) throw unavailable();
      return db;
    },
  };
}
