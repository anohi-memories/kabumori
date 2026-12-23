// M5 candidate entry. Gates are static and live dependencies are unconfigured.
import { createGenerateHandler } from "../_shared/postona_autopilot/worker_http.ts";

export const handler = createGenerateHandler({ get: (name) => Deno.env.get(name) });
if (import.meta.main) Deno.serve(handler);
