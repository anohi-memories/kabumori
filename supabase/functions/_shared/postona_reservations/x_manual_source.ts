/** M8, design 83 §3. Only a leased manual reservation can name a credential.
 * The database resolves the account; the last generation check still belongs to 006/015.
 * Never include a row, query argument or driver exception in the answer on refusal.
 */
import type { PgConnect } from "./postgres_db.ts";
import { WORKER_ROLE } from "./postgres_delivery_store.ts";
import { SINGLE_POST_ROLE } from "./single_post_db.ts";
import {
  CREDENTIAL_GENERATION_RE,
  X_ACCESS_TOKEN_RE,
  type XPostingGenerationCredentialSource,
} from "./x_credential_generation.ts";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const targets = {
  now: {
    role: SINGLE_POST_ROLE,
    sql:
      "SELECT code, access_token, credential_generation FROM postona_ai.x_credential_for_manual_now_v2($1::uuid, $2::uuid)",
  },
  scheduled: {
    role: WORKER_ROLE,
    sql:
      "SELECT code, access_token, credential_generation FROM postona_ai.x_credential_for_manual_scheduled_v2($1::uuid, $2::uuid)",
  },
} as const;

export function manualXSource(
  connect: PgConnect,
  lane: keyof typeof targets,
): XPostingGenerationCredentialSource {
  const target = targets[lane];
  return {
    available: true,
    async credentialFor(account, attempt) {
      if (
        !attempt || !UUID.test(attempt.reservationId) || !UUID.test(attempt.leaseToken) ||
        !/^[A-Za-z0-9_:-]{1,128}$/u.test(account)
      ) return null;
      if (lane === "now") {
        if (
          !attempt.sessionId || !attempt.userId || !UUID.test(attempt.sessionId) || !UUID.test(attempt.userId)
        ) return null;
      } else if (attempt.sessionId != null || attempt.userId != null) return null;

      try {
        const session = await connect();
        const { client } = session;
        try {
          await client.queryArray({ text: "BEGIN ISOLATION LEVEL READ COMMITTED" });
          await client.queryArray({ text: `SET LOCAL ROLE ${target.role}` });
          await client.queryArray({ text: "SET LOCAL statement_timeout = '10s'" });
          // The optional account pin can only narrow the lease-derived target.
          await client.queryArray({
            text: "SELECT set_config('postona.manual_x_account', $1, true)",
            args: [account],
          });
          if (lane === "now") {
            await client.queryArray({
              text:
                "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', '', true)",
              args: [
                JSON.stringify({
                  sub: attempt.userId,
                  role: "authenticated",
                  session_id: attempt.sessionId,
                  is_anonymous: false,
                }),
              ],
            });
          }
          const { rows } = await client.queryArray({
            text: target.sql,
            args: [attempt.reservationId, attempt.leaseToken],
          });
          await client.queryArray({ text: "COMMIT" });
          if (rows.length !== 1 || rows[0].length !== 3) return null;
          const [code, token, generation] = rows[0];
          if (
            code !== "ok" || typeof token !== "string" || !X_ACCESS_TOKEN_RE.test(token) ||
            typeof generation !== "string" || !CREDENTIAL_GENERATION_RE.test(generation)
          ) return null;
          return { token, generation };
        } catch {
          await client.queryArray({ text: "ROLLBACK" }).catch(() => undefined);
          return null;
        } finally {
          await session.release();
        }
      } catch {
        return null;
      }
    },
  };
}
