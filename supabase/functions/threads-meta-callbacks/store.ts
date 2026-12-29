// A new connection per transaction. Only this loader uses the dedicated database role.
import type { PgConnect } from "../_shared/postona_reservations/postgres_db.ts";
import { createDriverConnect } from "../_shared/postona_reservations/postgres_driver.ts";
import type { Env, StoreLoader } from "./http.ts";

const codePattern = /^[a-f0-9]{32}$/u;
const failure = () => new Error("STORE_UNAVAILABLE");

export function callbackStore(connect: PgConnect): NonNullable<ReturnType<StoreLoader>> {
  async function call(text: string, args: unknown[]): Promise<unknown> {
    const { client, release } = await connect();
    try {
      await client.queryArray({ text: "BEGIN ISOLATION LEVEL READ COMMITTED" });
      await client.queryArray({ text: "SET LOCAL ROLE postona_meta_callback" });
      await client.queryArray({ text: "SET LOCAL statement_timeout='3s'" });
      const { rows } = await client.queryArray({ text, args });
      if (rows.length !== 1 || rows[0].length !== 1) throw failure();
      await client.queryArray({ text: "COMMIT" });
      return rows[0][0];
    } catch {
      try { await client.queryArray({ text: "ROLLBACK" }); } catch { /* close below */ }
      throw failure();
    } finally {
      await release();
    }
  }

  async function receive(event: Parameters<NonNullable<ReturnType<StoreLoader>>["markDeauthorized"]>[1]) {
    const bytes = new TextEncoder().encode("threads:" + event.providerUserId);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hash = Array.from(digest, (v) => v.toString(16).padStart(2, "0")).join("");
    const result = await call("SELECT postona_meta.receive($1,$2,$3,$4::bigint)", [
      event.kind === "deauthorization" ? "stop" : "erase", hash, event.eventKey, event.issuedAt,
    ]);
    if (typeof result !== "string" || !codePattern.test(result)) throw failure();
    return result;
  }

  return {
    // Binding resolution is deferred to the locked receipt transaction, including unknown users.
    accountByProviderUser: () => Promise.resolve(null),
    async recordUnboundStop(event) { await receive(event); },
    async markDeauthorized(_account,event) { await receive(event); },
    async requestDeletion(_account, providerUserId, event) {
      if (providerUserId !== event.providerUserId) throw failure();
      const code = await receive(event);
      const state = await call("SELECT postona_meta.resume($1::uuid)", [code]);
      if (state !== "received" && state !== "completed") throw failure();
      return code;
    },
    async deletionStatus(code) {
      if (!codePattern.test(code)) return null;
      const state = await call("SELECT postona_meta.lookup($1::uuid)", [code]);
      if (state === null || state === "completed" || state === "received") return state;
      throw failure();
    },
  };
}

export function configuredStore(env: Env): ReturnType<StoreLoader> {
  const databaseUrl = env.get("THREADS_META_CALLBACK_DATABASE_URL");
  if (!databaseUrl) return null;
  try {
    return callbackStore(createDriverConnect({databaseUrl}));
  } catch {
    return null;
  }
}
