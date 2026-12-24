import { createAutopilotGenerateRuntime } from "../_shared/postona_autopilot/runtime_generate.ts";
import { createGenerateHandler } from "../_shared/postona_autopilot/worker_http.ts";

const env = { get: (name: string) => Deno.env.get(name) };
export const handler = createGenerateHandler(
  env,
  createAutopilotGenerateRuntime(env),
);
if (import.meta.main) Deno.serve(handler);
