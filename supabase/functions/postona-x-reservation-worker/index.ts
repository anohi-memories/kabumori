// postona-x-reservation-worker — F3 SOURCE CANDIDATE. NOT deployed; release gate OFF (every request answers 503
// NOT_AVAILABLE); no Cron. Independent security review and explicit user approval are mandatory before any deploy.
// Required secrets only after approval: POSTONA_RESV_WORKER_SECRET (>= 32 chars, scheduler only) and
// POSTONA_RESV_WORKER_DATABASE_URL (a login role that is a member of postona_resv_worker -- never service_role).

import { manualXSource } from "../_shared/postona_reservations/x_manual_source.ts";
// M8 source candidate only. Both role gates remain closed pending review.
import { createDriverConnect } from "../_shared/postona_reservations/postgres_driver.ts";
import { createWorkerHandler } from "./http.ts";

Deno.serve(createWorkerHandler(Deno.env, { createConnect: (databaseUrl) => createDriverConnect({ databaseUrl }), createCredentials: (session) => manualXSource(session, "scheduled") }));
