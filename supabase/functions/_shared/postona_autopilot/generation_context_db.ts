// M5: the only new daily-runner DB call. No runtime connection is created here.
import type { PgConnect } from "../postona_reservations/postgres_db.ts";
import { isProvider, isUuid, type Provider } from "./contracts.ts";
import { boundedConnect } from "./db_connection.ts";

export type GenerationContext = Readonly<
  Partial<Record<Provider, readonly string[]>>
>;
export interface GenerationContextReader {
  read(claimId: string, signal: AbortSignal): Promise<GenerationContext | null>;
}

const unavailable = () => new Error("GENERATION_CONTEXT_UNAVAILABLE");

export function parseGenerationContext(
  value: unknown,
): GenerationContext | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw unavailable();
  }
  const entries = Object.entries(value);
  if (entries.length < 1 || entries.length > 2) throw unavailable();
  const result: Partial<Record<Provider, readonly string[]>> = {};
  for (const [provider, history] of entries) {
    if (
      !isProvider(provider) || !Array.isArray(history) || history.length > 10 ||
      !history.every((body) =>
        typeof body === "string" && body.trim().length > 0
      )
    ) throw unavailable();
    result[provider] = Object.freeze([...history] as string[]);
  }
  return Object.freeze(result);
}

/** The injected connection must be the existing daily-runner connection. */
export function createGenerationContextReader(
  connect: PgConnect,
): GenerationContextReader {
  return {
    async read(claimId, signal) {
      if (!isUuid(claimId) || signal.aborted) throw unavailable();
      let session;
      try {
        session = await boundedConnect(
          connect,
          () => signal.aborted ? 0 : Infinity,
        )();
        if (signal.aborted) throw unavailable();
        const { client } = session;
        await client.queryArray({
          text: "BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY",
        });
        await client.queryArray({
          text: "SET LOCAL ROLE postona_ai_daily_runner",
        });
        await client.queryArray({ text: "SET LOCAL statement_timeout = '3s'" });
        const { rows } = await client.queryArray({
          text: "SELECT postona_ai.generation_context_v2($1::uuid)::text",
          args: [claimId],
        });
        if (
          rows.length !== 1 || rows[0].length !== 1 ||
          (rows[0][0] !== null && typeof rows[0][0] !== "string")
        ) throw unavailable();
        const value = parseGenerationContext(
          rows[0][0] === null ? null : JSON.parse(rows[0][0] as string),
        );
        await client.queryArray({ text: "COMMIT" });
        if (signal.aborted) throw unavailable();
        return value;
      } catch {
        await session?.client.queryArray({ text: "ROLLBACK" }).catch(() =>
          undefined
        );
        throw unavailable();
      } finally {
        await session?.release().catch(() => undefined);
      }
    },
  };
}
