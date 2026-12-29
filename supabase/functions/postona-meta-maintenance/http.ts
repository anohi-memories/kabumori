import type { PgConnect } from "../_shared/postona_reservations/postgres_db.ts";

export const POSTONA_META_MAINTENANCE_ENABLED = false as const;
export const HEADER = "x-postona-meta-maintenance-secret";
export const KEY = "POSTONA_META_MAINTENANCE_SECRET";
export const URL_KEY = "POSTONA_META_MAINTENANCE_DATABASE_URL";
export type Env = { get(name: string): string | undefined };
type Loader = (url: string) => PgConnect;

type Retry = { completed: number; pending: number; failed: number };
type Summary = { unresolved: number; oldest: string | null };
type Result = Partial<Retry & Summary> & { purged?: number };

function response(status: number, counts: Result = {}): Response {
  return Response.json(counts, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

// Same fixed-length digest comparison as S06. Separate secret and connection.
async function matches(value: string, expected: string): Promise<boolean> {
  const digest = async (s: string) =>
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    );
  const [a, b] = await Promise.all([digest(value), digest(expected)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

function count(value: unknown, max: number): number {
  if (
    typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 ||
    value > max
  ) {
    throw new Error("META_COUNT");
  }
  return value;
}

function summary(row: unknown[]): Summary {
  // Decode bigint through canonical decimal text (driver int8/float8 modes differ).
  if (
    row.length !== 2 || typeof row[0] !== "string" ||
    !/^(0|[1-9][0-9]{0,15})$/.test(row[0])
  ) {
    throw new Error("META_SUMMARY");
  }
  const unresolved = count(Number(row[0]), Number.MAX_SAFE_INTEGER);
  const oldest = row[1];
  if (unresolved === 0 && oldest === null) return { unresolved, oldest };
  if (
    !unresolved || !(oldest instanceof Date) ||
    !Number.isFinite(oldest.getTime())
  ) {
    throw new Error("META_SUMMARY");
  }
  return { unresolved, oldest: oldest.toISOString() };
}

function retry(row: unknown[]): Retry {
  if (row.length !== 3) throw new Error("META_BATCH");
  const completed = count(row[0], 50);
  const pending = count(row[1], 50 - completed);
  const failed = count(row[2], 50 - completed - pending);
  return { completed, pending, failed };
}

async function transaction<T>(
  connect: PgConnect,
  sql: string,
  parse: (row: unknown[]) => T,
): Promise<T> {
  const session = await connect();
  const execute = (text: string) => session.client.queryArray({ text });
  try {
    await execute("BEGIN ISOLATION LEVEL READ COMMITTED");
    await execute("SET LOCAL ROLE postona_meta_maintenance");
    await execute("SET LOCAL statement_timeout='15s'");
    const { rows } = await execute(sql);
    if (rows.length !== 1) throw new Error("META_RESULT");
    const result = parse(rows[0]);
    await execute("COMMIT");
    return result;
  } catch {
    try {
      await execute("ROLLBACK");
    } catch { /* always release this session */ }
    throw new Error("META_UNAVAILABLE");
  } finally {
    await session.release();
  }
}

// Omit unknown counts. A committed batch must survive the other transaction failing.
// Never repeat a transaction on an ambiguous commit.
async function maintain(
  connect: PgConnect,
  signal: AbortSignal,
): Promise<Response> {
  const counts: Result = {};
  let error = false;
  try {
    Object.assign(
      counts,
      await transaction(
        connect,
        "SELECT completed,pending,failed FROM postona_meta.retry_pending(50)",
        retry,
      ),
    );
  } catch {
    error = true;
  }
  if (signal.aborted) return response(503, counts);
  try {
    counts.purged = await transaction(
      connect,
      "SELECT postona_meta.purge(500)",
      (row) => {
        if (row.length !== 1) throw new Error("META_PURGE");
        return count(row[0], 500);
      },
    );
  } catch {
    error = true;
  }
  if (signal.aborted) return response(503, counts);
  try {
    Object.assign(
      counts,
      await transaction(
        connect,
        "SELECT pending::text,oldest FROM postona_meta.pending_summary()",
        summary,
      ),
    );
  } catch {
    error = true;
  }
  return response(error || counts.failed !== 0 ? 503 : 200, counts);
}

// Only the offline test injects an open gate. The HTTP request cannot choose a role,
// a SQL statement, a receipt, a cutoff or the size of a batch.
export function createMaintenanceHandler(
  env: Env,
  load: Loader,
  enabled: boolean = POSTONA_META_MAINTENANCE_ENABLED,
) {
  return async (req: Request): Promise<Response> => {
    if (enabled !== true) return response(503);
    if (req.method !== "POST") return response(405);
    try {
      const key = env.get(KEY);
      if (!key || key.length < 32 || key.trim() !== key) return response(503);
      if (!await matches(req.headers.get(HEADER) ?? "", key)) {
        return response(401);
      }
      if (req.signal.aborted) return response(503);
      const url = env.get(URL_KEY);
      if (!url || !url.trim()) return response(503);
      return await maintain(load(url), req.signal);
    } catch {
      return response(503);
    }
  };
}
