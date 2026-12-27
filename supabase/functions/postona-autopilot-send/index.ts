import { createAutopilotRuntimeParts } from "../_shared/postona_autopilot/runtime.ts";
import { createSendHandler } from "../_shared/postona_autopilot/worker_http.ts";

const env = { get: (name: string) => Deno.env.get(name) };
export const handler = createSendHandler(
  env,
  createAutopilotRuntimeParts(env).send,
);
if (import.meta.main) Deno.serve(handler);
