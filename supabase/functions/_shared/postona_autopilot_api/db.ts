import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import type { ReservationSubject } from "../postona_reservations/api.ts";

export const API_ROLE = "authenticated";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const calls = {
  overview: { sql: "SELECT postona_ai.ai_overview_v2($1::text)::text", arity: 1 },
  posts: {
    sql: "SELECT postona_ai.ai_posts_v2($1::text,$2::timestamptz,$3::timestamptz)::text",
    arity: 3,
  },
  save_with_consent: {
    sql:
      "SELECT postona_ai.update_settings_with_consent_v2($1::text,$2::text,$3::jsonb,$4::bigint,$5::text)::text",
    arity: 5,
  },
  enabled: {
    sql: "SELECT postona_ai.set_enabled_v2($1::text,$2::text,$3::boolean)::text",
    arity: 3,
  },
  stopped: { sql: "SELECT postona_ai.stop_v2($1::text,$2::text,$3::boolean)::text", arity: 3 },
} as const;
export type DbCall = keyof typeof calls;
export type AutopilotDb = {
  call(fn: DbCall, args: readonly unknown[], subject: ReservationSubject): Promise<unknown>;
};

// The only SQL executed here is constant text. The verified person and session
// claims are transaction-local; every owner RPC rechecks the brand in SQL.
export function createAutopilotDb(connect: PgConnect): AutopilotDb {
  return {
    async call(fn, args, subject) {
      if (
        !Object.hasOwn(calls, fn) || args.length !== calls[fn].arity ||
        subject.isAnonymous !== false || !UUID.test(subject.userId) || !UUID.test(subject.sessionId)
      ) {
        throw new Error("DB_REQUEST_INVALID");
      }
      const session = await connect();
      try {
        await session.client.queryArray({ text: "BEGIN ISOLATION LEVEL READ COMMITTED" });
        await session.client.queryArray({ text: "SET LOCAL ROLE authenticated" });
        await session.client.queryArray({ text: "SET LOCAL statement_timeout = '15s'" });
        await session.client.queryArray({
          text:
            "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', '', true)",
          args: [
            JSON.stringify({
              sub: subject.userId,
              role: API_ROLE,
              session_id: subject.sessionId,
              is_anonymous: false,
            }),
          ],
        });
        const result = await session.client.queryArray({ text: calls[fn].sql, args: [...args] });
        if (result.rows.length !== 1 || result.rows[0].length !== 1) {
          throw new Error("DB_ANSWER_INVALID");
        }
        const cell = result.rows[0][0];
        if (cell !== null && typeof cell !== "string") throw new Error("DB_ANSWER_INVALID");
        const data: unknown = cell === null ? null : JSON.parse(cell);
        await session.client.queryArray({ text: "COMMIT" });
        return data;
      } catch {
        // A lost COMMIT response may have committed: clients must read back.
        await session.client.queryArray({ text: "ROLLBACK" }).catch(() => undefined);
        throw new Error("DB_OUTCOME_UNKNOWN");
      } finally {
        await session.release().catch(() => undefined);
      }
    },
  };
}
