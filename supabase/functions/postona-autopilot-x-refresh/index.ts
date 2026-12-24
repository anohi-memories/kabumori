import { createAutopilotRuntimeParts } from "../_shared/postona_autopilot/runtime.ts";
import { createRefreshHandler } from "../_shared/postona_autopilot/worker_http.ts";

const env = { get: (name: string) => Deno.env.get(name) };
export const handler = createRefreshHandler(
  env,
  createAutopilotRuntimeParts(env).xRefresh,
);
if (import.meta.main) Deno.serve(handler);
