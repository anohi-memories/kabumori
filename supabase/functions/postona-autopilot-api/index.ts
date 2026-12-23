// Source only. No login role is created and no production configuration is changed.
import { createDriverConnect } from "../_shared/postona_reservations/postgres_driver.ts";
import { createHttpHandler } from "./http.ts";

Deno.serve(
  createHttpHandler(Deno.env, {
    createConnect: (url) => createDriverConnect({ databaseUrl: url }),
  }),
);
