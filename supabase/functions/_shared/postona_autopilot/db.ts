import type { PgConnect, PgQueryClient } from "../postona_reservations/postgres_db.ts";
import { boundedConnect } from "./db_connection.ts";
import { type Answer, type Claim, type DbSession, isProvider, isUuid } from "./contracts.ts";
import type { MaintenanceDb } from "./maintenance_lane.ts";

// No SQL, role name, or function name is supplied by callers.
const daily = "postona_ai_daily_runner";
const worker = "postona_resv_worker";
type Role = typeof daily | typeof worker;
type Row = Record<string, unknown>;

function object(value: unknown): Row {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("AUTOPILOT_DB_ANSWER");
  return value as Row;
}
function answer(value: unknown): Answer {
  const r = object(value);
  if (typeof r.code !== "string") throw new Error("AUTOPILOT_DB_ANSWER");
  return { code: r.code };
}
function ok(value: unknown): void {
  if (answer(value).code !== "ok") throw new Error("AUTOPILOT_DB_REFUSED");
}
function claims(value: unknown): Claim[] {
  const row = object(value);
  ok(row);
  if (!Array.isArray(row.claims)) throw new Error("AUTOPILOT_DB_ANSWER");
  return row.claims.map((entry: unknown) => {
    const c = object(entry);
    if (!isUuid(c.claimId) || typeof c.slotAt !== "string" || !Array.isArray(c.items) || c.items.length < 1 || c.items.length > 2) {
      throw new Error("AUTOPILOT_DB_ANSWER");
    }
    const items = c.items.map((entry: unknown) => {
      const i = object(entry);
      if (!isProvider(i.provider) || typeof i.theme !== "string" || typeof i.tone !== "string") throw new Error("AUTOPILOT_DB_ANSWER");
      return { provider: i.provider, theme: i.theme, tone: i.tone };
    });
    if (new Set(items.map((i) => i.provider)).size !== items.length) throw new Error("AUTOPILOT_DB_ANSWER");
    return { claimId: c.claimId, slotAt: c.slotAt, items };
  });
}

// Each answer becomes usable only after a successful COMMIT. Uncertain
// transaction results are deliberately surfaced as a fixed, redacted error.
export function createDbSession(connections: { daily: PgConnect; worker: PgConnect }): DbSession & { maintenance: MaintenanceDb } {
  async function call(role: Role, sql: string, args: unknown[] = []): Promise<unknown> {
    let session;
    try {
      session = await boundedConnect(role === daily ? connections.daily : connections.worker)();
    } catch {
      throw new Error("AUTOPILOT_DB_UNAVAILABLE");
    }
    const client: PgQueryClient = session.client;
    try {
      await client.queryArray({ text: "BEGIN ISOLATION LEVEL READ COMMITTED" });
      await client.queryArray({ text: role === daily ? "SET LOCAL ROLE postona_ai_daily_runner" : "SET LOCAL ROLE postona_resv_worker" });
      await client.queryArray({ text: "SET LOCAL statement_timeout = '3s'" });
      const { rows } = await client.queryArray({ text: sql, args });
      if (rows.length !== 1 || rows[0].length !== 1 || typeof rows[0][0] !== "string") throw new Error("AUTOPILOT_DB_ANSWER");
      const value: unknown = JSON.parse(rows[0][0]);
      await client.queryArray({ text: "COMMIT" });
      return value;
    } catch {
      await client.queryArray({ text: "ROLLBACK" }).catch(() => undefined);
      throw new Error("AUTOPILOT_DB_OUTCOME_UNKNOWN");
    } finally {
      await session.release().catch(() => undefined);
    }
  }
  function count(value: unknown): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("AUTOPILOT_DB_ANSWER");
    return value;
  }
  const maintenance: MaintenanceDb = {
    async recoverGenerationLedger() {
      const row = object(await call(daily, "SELECT postona_ai.generation_ledger_recover_v2(100)::text"));
      ok(row);
      const total = count(row.released) + count(row.unknown);
      if (total > 100) throw new Error("AUTOPILOT_DB_ANSWER");
      return total;
    },
    async sweepGeneration() {
      return count(await call(daily, "SELECT to_jsonb(postona_ai.generation_sweep_v2())::text"));
    },
    async sweepSend() {
      const value = object(await call(worker, "SELECT postona_ai.sweep_v2(clock_timestamp())::text"));
      ok(value);
      return count(value.processed);
    },
    async purgeExpiredEvidence() {
      const removed = count(await call(worker, "SELECT to_jsonb(postona_ai.unconfirmed_purge_v2(100))::text"));
      if (removed > 100) throw new Error("AUTOPILOT_DB_ANSWER");
      return removed;
    },
  };
  return {
    maintenance,
    async generationSweep() {
      await maintenance.sweepGeneration();
    },
    async claim(limit) {
      const found = claims(await call(daily, "SELECT postona_ai.generation_claim_v2($1::int)::text", [limit]));
      if (found.length > limit) throw new Error("AUTOPILOT_DB_ANSWER");
      return found;
    },
    async save(id, bodies, final = false) {
      return answer(await call(daily, "SELECT postona_ai.generation_save_v2($1::uuid,$2::jsonb,$3::boolean)::text", [id, JSON.stringify(bodies), final]));
    },
    async fail(id, code) {
      return answer(await call(daily, "SELECT postona_ai.generation_fail_v2($1::uuid,$2::text)::text", [id, code]));
    },
    async sendSweep() {
      await maintenance.sweepSend();
    },
    async purgeUnconfirmed() {
      await maintenance.purgeExpiredEvidence();
    },
    async due(limit, providers) {
      const rows = await call(worker,
        `SELECT coalesce(jsonb_agg(jsonb_build_object('runId', d.run_id, 'provider', d.provider)
            ORDER BY d.ordinality), '[]')::text
          FROM postona_ai.due_provider_runs_v2($1::text[], $2::int)
          WITH ORDINALITY d(run_id, provider, ordinality)`,
        [providers, limit]);
      if (!Array.isArray(rows) || rows.length > limit) throw new Error("AUTOPILOT_DB_ANSWER");
      return rows.map((value: unknown) => {
        const row = object(value);
        if (!isUuid(row.runId) || !isProvider(row.provider) || !providers.includes(row.provider)) {
          throw new Error("AUTOPILOT_DB_ANSWER");
        }
        return { runId: row.runId, provider: row.provider };
      });
    },
    async start(runId, attempt) {
      const value = object(await call(worker, "SELECT postona_ai.start_v2($1::uuid,$2::uuid)::text", [runId, attempt]));
      const result = answer(value);
      if (result.code !== "ok") return result;
      if (!isUuid(value.reservationId) || typeof value.body !== "string" || typeof value.bodySha256 !== "string") throw new Error("AUTOPILOT_DB_ANSWER");
      const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value.body)))].map((b) => b.toString(16).padStart(2, "0")).join("");
      if (hash !== value.bodySha256) throw new Error("AUTOPILOT_DB_ANSWER");
      return { ...result, reservationId: value.reservationId, body: value.body };
    },
    async credential(provider, reservationId, attempt) {
      const sql = provider === "x"
        ? "SELECT to_jsonb(r)::text FROM postona_ai.x_credential_for_ai_start_v2($1::uuid,$2::uuid) r"
        : "SELECT to_jsonb(r)::text FROM postona_ai.threads_credential_for_ai_start_v2($1::uuid,$2::uuid) r";
      const row = object(await call(worker, sql, [reservationId, attempt]));
      const result = answer(row);
      if (result.code !== "ok") return result;
      if (typeof row.access_token !== "string" || row.access_token.length === 0 || typeof row.credential_generation !== "string" ||
          !/^[0-9a-f]{64}$/u.test(row.credential_generation)) throw new Error("AUTOPILOT_DB_ANSWER");
      return { ...result, accessToken: row.access_token, generation: row.credential_generation };
    },
    async threadsIdentity(reservationId, attempt) {
      const row = object(await call(worker, "SELECT postona_ai.threads_send_identity_v2($1::uuid,$2::uuid)::text", [reservationId, attempt]));
      const result = answer(row);
      if (result.code !== "ok") return result;
      if (typeof row.threadsUserId !== "string" || !/^[1-9][0-9]{0,31}$/u.test(row.threadsUserId)) throw new Error("AUTOPILOT_DB_ANSWER");
      return { ...result, threadsUserId: row.threadsUserId };
    },
    async publishCheck(id, attempt) {
      return answer(await call(worker, "SELECT postona_ai.publish_check_v2($1::uuid,$2::uuid)::text", [id, attempt]));
    },
    async complete(id, attempt, result) {
      return answer(await call(worker, "SELECT postona_ai.complete_v2($1::uuid,$2::uuid,$3::text,$4::text,$5::text)::text",
        [id, attempt, result.state, result.providerPostId, result.code]));
    },
  };
}
