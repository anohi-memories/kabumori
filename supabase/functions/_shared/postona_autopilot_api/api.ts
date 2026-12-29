import {
  type AuthVerifier,
  nonAnonymousSessionOf,
  type ReservationSubject,
} from "../postona_reservations/api.ts";
import type { AutopilotDb, DbCall } from "./db.ts";
import { TEMP_TERMS } from "./terms.ts";
import {
  decodeOverview,
  decodePosts,
  isProvider,
  isRecord,
  isStopScope,
  isValidRange,
  isValidSettings,
  isVersion,
  type Operation,
} from "./wire.ts";

export const POSTONA_AUTOPILOT_API_VIEW_STOP_ENABLED = false as const;
export const POSTONA_AUTOPILOT_API_START_ENABLED = false as const;

export type ApiGates = Readonly<{ viewStop: boolean; start: boolean }>;
export function apiGates(input?: ApiGates): ApiGates {
  return Object.freeze({
    viewStop: input?.viewStop ?? POSTONA_AUTOPILOT_API_VIEW_STOP_ENABLED,
    start: input?.start ?? POSTONA_AUTOPILOT_API_START_ENABLED,
  });
}

// Check the actual wire verb, never a caller-supplied mode. Recheck at the DB boundary.
export function actionAllowed(gates: ApiGates, action: unknown): boolean {
  switch (action) {
    case "overview":
    case "posts":
    case "pause":
    case "disable":
      return gates.viewStop === true;
    case "save_with_consent":
    case "enable":
    case "resume":
      return gates.start === true;
    default:
      return false;
  }
}
const MAX_BODY_BYTES = 64 * 1024;
const brandPattern = /^[A-Za-z0-9_:-]{1,128}$/u;
const operations = new Set<Operation>([
  "overview",
  "posts",
  "save_with_consent",
  "enable",
  "disable",
  "pause",
  "resume",
]);
const STATUS: Record<string, number> = {
  NOT_OWNER: 403,
  ACCOUNT_NOT_ACTIVE: 403,
  SERVICE_NOT_ACTIVE: 403,
  ACCOUNT_NOT_CONNECTED: 409,
  SETTINGS_VERSION_MISMATCH: 409,
  STOPPED: 409,
  INVALID_ARGUMENT: 422,
  INVALID_SETTINGS: 422,
  TERMS_CHANGED: 409,
  BUSY: 409,
};

type ApiResult = { status: number; body: Record<string, unknown> };
const fail = (status: number, code: string): ApiResult => ({ status, body: { ok: false, code } });
const success = (body: Record<string, unknown> = {}): ApiResult => ({
  status: 200,
  body: { ok: true, ...body },
});
const exactKeys = (record: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(record).length === keys.length && keys.every((key) => Object.hasOwn(record, key));

export function parseOperation(raw: string): Record<string, unknown> | null {
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (
      !isRecord(data) || typeof data.action !== "string" ||
      !operations.has(data.action as Operation) ||
      typeof data.brand !== "string" || !brandPattern.test(data.brand)
    ) return null;
    const basic = ["action", "brand"];
    switch (data.action) {
      case "overview":
        return exactKeys(data, basic) ? data : null;
      case "posts":
        return exactKeys(data, [...basic, "from", "to"]) && isValidRange(data.from, data.to)
          ? data
          : null;
      case "save_with_consent":
        return exactKeys(data, [
            ...basic,
            "provider",
            "settings",
            "expectedSettingsVersion",
            "termsVersion",
          ]) &&
            isProvider(data.provider) && isRecord(data.settings) &&
            exactKeys(data.settings, ["theme", "tone", "perDay", "start", "end"]) &&
            isValidSettings(data.settings) &&
            isVersion(data.expectedSettingsVersion) && typeof data.termsVersion === "string" &&
            data.termsVersion.length > 0 &&
            data.termsVersion.length <= 128
          ? data
          : null;
      case "enable":
      case "disable":
        return exactKeys(data, [...basic, "provider"]) && isProvider(data.provider) ? data : null;
      case "pause":
      case "resume":
        return exactKeys(data, [...basic, "scope"]) && isStopScope(data.scope) ? data : null;
      default:
        return null;
    }
  } catch {
    return null;
  }
}
function verifiedSession(token: string, userId: string, now: number): ReservationSubject | null {
  // This helper is called only after live Auth verification of the same token.
  const sessionId = nonAnonymousSessionOf(token, userId);
  if (
    !sessionId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(userId)
  ) return null;
  try {
    const part = token.split(".")[1];
    const claims: unknown = JSON.parse(
      atob(
        part.replace(/-/gu, "+").replace(/_/gu, "/").padEnd(Math.ceil(part.length / 4) * 4, "="),
      ),
    );
    if (
      !isRecord(claims) || claims.role !== "authenticated" || typeof claims.exp !== "number" ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= now / 1000
    ) return null;
    return { userId, sessionId, isAnonymous: false };
  } catch {
    return null;
  }
}
async function termsHash(): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(TEMP_TERMS.text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function callPlan(data: Record<string, unknown>): Promise<{ fn: DbCall; args: unknown[] }> {
  switch (data.action) {
    case "overview":
      return { fn: "overview", args: [data.brand] };
    case "posts":
      return { fn: "posts", args: [data.brand, data.from, data.to] };
    case "save_with_consent": {
      if (!isValidSettings(data.settings)) throw new Error("INVALID_SETTINGS");
      const { theme, tone, perDay, start, end } = data.settings;
      return {
        fn: "save_with_consent",
        args: [
          data.brand,
          data.provider,
          JSON.stringify({ theme, tone, frequency: { perDay }, posting_window: { start, end } }),
          data.expectedSettingsVersion,
          await termsHash(),
        ],
      };
    }
    case "enable":
      return { fn: "enabled", args: [data.brand, data.provider, true] };
    case "disable":
      return { fn: "enabled", args: [data.brand, data.provider, false] };
    case "pause":
      return { fn: "stopped", args: [data.brand, data.scope, true] };
    case "resume":
      return { fn: "stopped", args: [data.brand, data.scope, false] };
    default:
      throw new Error("INVALID_REQUEST");
  }
}
function answer(action: unknown, raw: unknown): ApiResult {
  if (raw === null) return fail(403, "NOT_OWNER");
  if (!isRecord(raw)) return fail(503, "STORE_UNAVAILABLE");
  if (typeof raw.code === "string" && raw.code !== "ok") {
    return Object.hasOwn(STATUS, raw.code)
      ? fail(STATUS[raw.code], raw.code)
      : fail(503, "STORE_UNAVAILABLE");
  }
  if (action === "overview") {
    const overview = decodeOverview({ ...raw, terms: TEMP_TERMS });
    return overview ? success({ overview }) : fail(503, "STORE_UNAVAILABLE");
  }
  if (action === "posts") {
    const posts = decodePosts(raw);
    return posts ? success(posts) : fail(503, "STORE_UNAVAILABLE");
  }
  // Internal consent IDs, settings versions, epochs and any unexpected fields
  // are deliberately excluded from mutation acknowledgements.
  return raw.code === "ok" ? success() : fail(503, "STORE_UNAVAILABLE");
}
export function createAutopilotApi(
  deps: { gates?: ApiGates; auth: AuthVerifier; db: AutopilotDb; now?: () => number },
) {
  const gates = apiGates(deps.gates);
  return async (
    request: { method: string; authorization: string | null; body: string },
  ): Promise<ApiResult> => {
    if (!gates.viewStop && !gates.start) return fail(503, "NOT_AVAILABLE");
    if (request.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED");
    const data = parseOperation(request.body);
    if (!data) return fail(422, "INVALID_REQUEST");
    if (!actionAllowed(gates, data.action)) return fail(503, "NOT_AVAILABLE");
    const token = request.authorization?.match(/^Bearer ([^\s]+)$/u)?.[1];
    if (!token) return fail(401, "AUTH_REQUIRED");
    let subject: ReservationSubject | null = null;
    try {
      const user = await deps.auth.verify(token);
      if (user) subject = verifiedSession(token, user.userId, (deps.now ?? Date.now)());
    } catch {
      return fail(503, "AUTH_UNAVAILABLE");
    }
    if (!subject) return fail(401, "AUTH_REQUIRED");
    if (data.action === "save_with_consent" && data.termsVersion !== TEMP_TERMS.version) {
      return fail(409, "TERMS_CHANGED");
    }
    try {
      const plan = await callPlan(data);
      return answer(data.action, await deps.db.call(plan.fn, plan.args, subject));
    } catch {
      return fail(503, "STORE_UNAVAILABLE");
    }
  };
}
