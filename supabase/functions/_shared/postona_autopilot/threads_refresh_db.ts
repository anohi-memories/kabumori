import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import { boundedConnect } from "./db_connection.ts";
import { isUuid } from "./contracts.ts";
import type { ThreadsRefreshClaim, ThreadsRefreshDb } from "./threads_refresh_lane.ts";

/** Every call has its own transaction, fixed role and fixed parameterized SQL.
 * An observed response is usable only after COMMIT. */
export function createThreadsRefreshDb(connect: PgConnect): ThreadsRefreshDb {
  async function call(sql: string, args: unknown[] = []): Promise<unknown> {
    let session;
    try { session = await boundedConnect(connect)(); }
    catch { throw new Error("THREADS_REFRESH_DB_UNAVAILABLE"); }
    try {
      await session.client.queryArray({ text: "BEGIN ISOLATION LEVEL READ COMMITTED" });
      await session.client.queryArray({ text: "SET LOCAL ROLE postona_threads_refresh_runner" });
      await session.client.queryArray({ text: "SET LOCAL statement_timeout='3s'" });
      const { rows } = await session.client.queryArray({text:sql,args});
      if (rows.length !== 1 || rows[0].length !== 1 || typeof rows[0][0] !== "string") throw new Error("bad answer");
      const value: unknown = JSON.parse(rows[0][0]);
      await session.client.queryArray({text:"COMMIT"});
      return value;
    } catch {
      await session.client.queryArray({text:"ROLLBACK"}).catch(()=>undefined);
      throw new Error("THREADS_REFRESH_DB_OUTCOME_UNKNOWN");
    } finally { await session.release().catch(()=>undefined); }
  }
  const fixed = (value: unknown, accepted: string[]) => {
    if (typeof value !== "string" || !accepted.includes(value)) throw new Error("THREADS_REFRESH_DB_ANSWER");
    return value;
  };
  return {
    async sweep() {
      const result=await call("SELECT to_jsonb(postona_ai.threads_refresh_sweep_v2())::text");
      if (typeof result!=="number" || !Number.isSafeInteger(result) || result<0) throw new Error("THREADS_REFRESH_DB_ANSWER");
      return result;
    },
    async candidates(limit) {
      const result=await call("SELECT coalesce(jsonb_agg(social_account_id),'[]')::text FROM postona_ai.threads_refresh_candidates_v2($1::int)",[limit]);
      if (!Array.isArray(result)||result.length>5||!result.every(id=>typeof id==="string"&&/^[a-z][a-z0-9_]{1,80}$/.test(id))) throw new Error("THREADS_REFRESH_DB_ANSWER");
      return result;
    },
    async begin(account,operation) {
      const value=await call("SELECT to_jsonb(r)::text FROM postona_ai.threads_refresh_begin_v2($1::text,$2::uuid) r",[account,operation]);
      if (!value || typeof value!=="object") throw new Error("THREADS_REFRESH_DB_ANSWER");
      const r=value as Record<string,unknown>;
      if (r.code==="ok") {
        if (!isUuid(r.lease_token)||typeof r.access_token!=="string"||!/^[A-Za-z0-9._|-]{20,2048}$/.test(r.access_token)) throw new Error("THREADS_REFRESH_DB_ANSWER");
        return {code:"ok",lease:r.lease_token,accessToken:r.access_token};
      }
      if(r.lease_token!==null||r.access_token!==null)throw new Error("THREADS_REFRESH_DB_ANSWER");
      return {code:fixed(r.code,["busy","not_due","unavailable","credential_unavailable","INVALID_ARGUMENT"]) } as ThreadsRefreshClaim;
    },
    async commit(operation,lease,token,expiresAt) {
      return fixed(await call("SELECT to_jsonb(postona_ai.threads_refresh_commit_v2($1::uuid,$2::uuid,$3::text,$4::timestamptz))::text",[operation,lease,token,new Date(expiresAt).toISOString()]),["committed","lease_lost","busy","account_changed","invalid_argument"]);
    },
    async release(operation,lease,code) {
      return fixed(await call("SELECT to_jsonb(postona_ai.threads_refresh_release_v2($1::uuid,$2::uuid,$3::text))::text",[operation,lease,code]),["reauth_required","not_rotated","uncertain","lease_lost","busy","invalid_argument"]);
    },
    async outcome(operation) {
      const value=await call("SELECT coalesce(to_jsonb(postona_ai.threads_refresh_op_v2($1::uuid)),'null')::text",[operation]);
      return value===null?null:fixed(value,["started","refreshed","not_rotated","reauth_required","uncertain"]);
    },
  };
}
