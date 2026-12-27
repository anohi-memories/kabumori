import { createAutopilotRuntimeParts } from "../_shared/postona_autopilot/runtime.ts";
import { createThreadsRefreshHandler } from "../_shared/postona_autopilot/threads_refresh_http.ts";

const env = { get: (name: string) => Deno.env.get(name) };
export const handler = createThreadsRefreshHandler(
  env,
  createAutopilotRuntimeParts(env).threadsRefresh,
);
if (import.meta.main) Deno.serve(handler);
