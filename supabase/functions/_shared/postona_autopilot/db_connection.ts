import type { PgConnect, PgSession } from "../postona_reservations/postgres_db.ts";
import { DeadlineExceeded, until } from "./contracts.ts";

/** Reject a stuck connection in five seconds, and close any late result.
 * Every session is also bounded by the caller's remaining lane budget.
 */
export function boundedConnect(connect: PgConnect, remaining: () => number = () => Infinity): PgConnect {
  return async () => {
    let expired = false;
    let session: PgSession;
    try {
      session = await until(Math.min(5_000, remaining()), async () => {
        const connected = await connect();
        if (expired) {
          await connected.release().catch(() => undefined);
          throw new DeadlineExceeded();
        }
        return connected;
      });
    } catch (error) {
      expired = true;
      throw error;
    }
    let closed = false;
    const release = async () => {
      if (closed) return;
      closed = true;
      // Cleanup continues best effort even if the client never acknowledges.
      const closing = Promise.resolve().then(() => session.release()).catch(() => undefined);
      await until(Math.min(1_000, remaining()), () => closing).catch(() => undefined);
    };
    return {
      client: {
        async queryArray(query) {
          if (closed) throw new DeadlineExceeded();
          try {
            return await until(Math.min(4_000, remaining()), () => session.client.queryArray(query));
          } catch (error) {
            if (error instanceof DeadlineExceeded) await release();
            throw error;
          }
        },
      },
      release,
    };
  };
}
