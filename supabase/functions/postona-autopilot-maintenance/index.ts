// Candidate only. Independent maintenance gate defaults to false.
import { createMaintenanceHandler } from "../_shared/postona_autopilot/worker_http.ts";

export const handler = createMaintenanceHandler({ get: (name) => Deno.env.get(name) });
if (import.meta.main) Deno.serve(handler);
