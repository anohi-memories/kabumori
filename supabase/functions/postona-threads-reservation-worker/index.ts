// Manual Threads reservations only. No schedule. No reads while the gate is closed.
import { createThreadsWorkerHandler } from "../_shared/postona_reservations/threads_worker_http.ts";
import { manualThreadsSource } from "../_shared/postona_reservations/threads_worker_store.ts";
import { createDriverConnect } from "../_shared/postona_reservations/postgres_driver.ts";
import { createThreadsSendPort } from "../_shared/social/threads_send_port.ts";

Deno.serve(createThreadsWorkerHandler({ get: (name) => Deno.env.get(name) }, {
  createConnect: (databaseUrl) => createDriverConnect({ databaseUrl }),
  createCredentials: manualThreadsSource,
  sender: createThreadsSendPort((url, init) => fetch(url, init)),
  limit: 1,
}));
