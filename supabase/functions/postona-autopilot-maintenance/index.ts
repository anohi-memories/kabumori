import { createAutopilotRuntimeParts } from "../_shared/postona_autopilot/runtime.ts";
import { createMaintenanceHandler } from "../_shared/postona_autopilot/worker_http.ts";

const env = { get: (name: string) => Deno.env.get(name) };
export const handler = createMaintenanceHandler(
  env,
  createAutopilotRuntimeParts(env).maintenance,
);
if (import.meta.main) Deno.serve(handler);
