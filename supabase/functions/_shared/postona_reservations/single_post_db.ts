/**
 * Database adapter for the POSTONA X single manual post (F3 SOURCE CANDIDATE, 2026-10-18, M1). Not deployed.
 *
 * Same discipline as postgres_db.ts (the reservation API adapter): one call = one session = ONE READ COMMITTED
 * transaction as postona_resv_api, the VERIFIED subject in request.jwt.claims (local to the transaction), every value a
 * bind parameter, one fixed function. In addition the claims carry the token's session_id: G5's T13 guard (inside
 * post_now_begin / post_now_preflight) requires it to be a live row of auth.sessions, so a signed-out token cannot send.
 * The steps are 006's (M1-F1): begin, preflight (answers the verdict and the credential generation), record (outcome +
 * transport + after_freeze) and readback (adds after_freeze / simulated); 005's check / finish / get are not called.
 * Outcomes: { ok: true, rows } | { ok: false, code } (a POSTONA_RESV_* refusal: rolled back, nothing written) | THROW
 * (connection failure or an error after the call: the outcome is unknown -- the caller must read back, never resend).
 * Nothing is logged.
 */
import type { PgConnect } from "./postgres_db.ts";

export type SinglePostFunction = "begin" | "preflight" | "record" | "readback" | "readiness" | "refresh";
export type SinglePostDbResult = { ok: true; rows: Record<string, unknown>[] } | { ok: false; code: string };
/** The verified caller and its token's explicit non-anonymous claim (only the literal false: anything else never reaches the database). */
export type SinglePostSubject = { userId: string; sessionId: string; isAnonymous: false };
export type SinglePostDb = { call(fn: SinglePostFunction, args: readonly unknown[], subject: SinglePostSubject): Promise<SinglePostDbResult> };

export const SINGLE_POST_ROLE = "postona_resv_api";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const CODE_RE = /^POSTONA_RESV_[A-Z_]{1,60}$/u;
const CALLS: Record<SinglePostFunction, { sql: string; arity: number; scalar: boolean }> = {
  begin: { sql: "postona_x_resv.post_now_begin($1::text, $2::uuid, $3::text, $4::text)", arity: 4, scalar: false },
  preflight: { sql: "postona_x_resv.post_now_preflight($1::uuid, $2::uuid)", arity: 2, scalar: false },
  record: { sql: "postona_x_resv.post_now_record($1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::text)", arity: 6, scalar: true },
  readback: { sql: "postona_x_resv.post_now_readback($1::uuid)", arity: 1, scalar: false },
  // 006 checks the owner before 009 can queue a refresh. No begin, quota or post on this path.
  readiness: { sql: "postona_x_resv.post_now_readiness($1::text)", arity: 1, scalar: true },
  refresh: { sql: "postona_ai.x_refresh_request_v2($1::text)", arity: 1, scalar: true },
};

function serverError(error: unknown): { code: string; message: string } | null {
  if (typeof error !== "object" || error === null) return null;
  const fields = (error as { fields?: unknown }).fields;
  if (typeof fields !== "object" || fields === null) return null;
  const { code, message } = fields as { code?: unknown; message?: unknown };
  return typeof code === "string" && typeof message === "string" ? { code, message } : null;
}

export function createSinglePostDb(connect: PgConnect): SinglePostDb {
  return {
    async call(fn, args, subject) {
      const target = CALLS[fn];
      if (!target || args.length !== target.arity || !UUID_RE.test(subject.userId) || !UUID_RE.test(subject.sessionId) || subject.isAnonymous !== false) {
        return { ok: false, code: "DB_REQUEST_INVALID" };
      }
      const session = await connect();
      const { client } = session;
      let phase: "before_call" | "after_call" = "before_call";
      try {
        await client.queryArray({ text: "BEGIN ISOLATION LEVEL READ COMMITTED" });
        await client.queryArray({ text: `SET LOCAL ROLE ${SINGLE_POST_ROLE}` });
        await client.queryArray({ text: "SET LOCAL statement_timeout = '15s'" });
        await client.queryArray({
          text: "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', '', true)",
          // G3-34 F1: is_anonymous is the token's own explicit false carried in the subject (checked above), never a default.
          args: [JSON.stringify({ sub: subject.userId, role: "authenticated", session_id: subject.sessionId, is_anonymous: subject.isAnonymous })],
        });
        const text = target.scalar ? `SELECT json_build_array(json_build_object('answer', ${target.sql}))::text` : `SELECT coalesce(json_agg(r), '[]'::json)::text FROM ${target.sql} r`;
        const result = await client.queryArray({ text, args: args.map((v) => (v === null || v === undefined ? null : String(v))) });
        phase = "after_call";
        await client.queryArray({ text: "COMMIT" });
        const cell = result.rows[0]?.[0];
        if (typeof cell !== "string") throw new Error("SINGLE_POST_DB_ANSWER_INVALID");
        const rows = JSON.parse(cell);
        if (!Array.isArray(rows)) throw new Error("SINGLE_POST_DB_ANSWER_INVALID");
        return { ok: true, rows };
      } catch (error) {
        const server = serverError(error);
        await client.queryArray({ text: "ROLLBACK" }).catch(() => undefined);
        if (phase === "after_call" || !server) throw new Error("SINGLE_POST_DB_OUTCOME_UNKNOWN");
        if (CODE_RE.test(server.message)) return { ok: false, code: server.message };
        if (server.code === "55P03") return { ok: false, code: "POSTONA_RESV_SERVICE_BUSY" };
        return { ok: false, code: "DB_ERROR" };
      } finally {
        await session.release().catch(() => undefined);
      }
    },
  };
}
