import { createDriverConnect } from "../_shared/postona_reservations/postgres_driver.ts";
import { createMaintenanceHandler } from "./http.ts";

const env = { get: (name: string) => Deno.env.get(name) };
export const handler = createMaintenanceHandler(
  env,
  (databaseUrl) => createDriverConnect({ databaseUrl }),
);
if (import.meta.main) Deno.serve(handler);
