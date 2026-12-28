import { isPublicKey } from "../_shared/postona_autopilot_api/wire.ts";
// Source candidate only. The deployed entry cannot turn on the static gate.
import {
  createAutopilotApi,
  actionAllowed,
  apiGates,
  type ApiGates,
  parseOperation,
} from "../_shared/postona_autopilot_api/api.ts";
import { createAutopilotDb } from "../_shared/postona_autopilot_api/db.ts";
import { createSupabaseAuthVerifier } from "../_shared/postona_reservations/supabase_auth.ts";
import type { PgConnect } from "../_shared/postona_reservations/postgres_db.ts";

const LIMIT = 64 * 1024;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
async function bodyOf(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? "0") > LIMIT) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "", size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIMIT) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
    return body + decoder.decode();
  } catch {
    return null;
  }
}
type Overrides = {
  gates?: ApiGates;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  connect?: PgConnect;
  createConnect?: (url: string) => PgConnect;
  now?: () => number;
};
export function createHttpHandler(
  env: { get(name: string): string | undefined },
  overrides: Overrides = {},
) {
  const gates = apiGates(overrides.gates);
  return async (request: Request): Promise<Response> => {
    if (!gates.start && !gates.viewStop) return json(503, { ok: false, code: "NOT_AVAILABLE" });
    if (request.method !== "POST") return json(405, { ok: false, code: "METHOD_NOT_ALLOWED" });
    const body = await bodyOf(request);
    if (body === null) return json(413, { ok: false, code: "REQUEST_TOO_LARGE" });
    // Reject before consulting environment, constructing auth or opening a DB client.
    const data = parseOperation(body);
    if (!data) return json(422, { ok: false, code: "INVALID_REQUEST" });
    if (!actionAllowed(gates, data.action)) return json(503, { ok: false, code: "NOT_AVAILABLE" });
    try {
      const url = env.get("SUPABASE_URL"), key = env.get("SUPABASE_ANON_KEY");
      const dbUrl = env.get("POSTONA_AUTOPILOT_DATABASE_URL");
      if (!url || !isPublicKey(key) || (!overrides.connect && !dbUrl)) {
        return json(503, { ok: false, code: "NOT_CONFIGURED" });
      }
      const connect = overrides.connect ?? overrides.createConnect?.(dbUrl!);
      if (!connect) return json(503, { ok: false, code: "NOT_CONFIGURED" });
      const api = createAutopilotApi({
        gates,
        auth: createSupabaseAuthVerifier({
          supabaseUrl: url,
          anonKey: key,
          fetch: overrides.fetch,
          now: overrides.now,
        }),
        db: createAutopilotDb(connect),
        now: overrides.now,
      });
      const result = await api({
        method: request.method,
        authorization: request.headers.get("authorization"),
        body,
      });
      return json(result.status, result.body);
    } catch {
      return json(503, { ok: false, code: "NOT_CONFIGURED" });
    }
  };
}
