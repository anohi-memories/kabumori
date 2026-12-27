/**
 * POSTONA X single manual post ("send now") — F3 SOURCE CANDIDATE (2026-10-18, M1 + M1-F1 live fence). Release gate OFF;
 * not deployed.
 *
 * One request, decided fail-closed, in this order (nothing new: the reservation schema, its fencing and x_publisher):
 *   1. gate (source constant OFF) -> 503 NOT_AVAILABLE; strict body -> 400; bearer token verified LIVE by Supabase Auth
 *      (AuthVerifier) -> 401; the token's session_id (read only after that verification) is required (T13 checks it);
 *   2. G4's generation-bound credential source must be connected (X_GENERATION_CREDENTIALS_NOT_CONNECTED -> 503
 *      X_NOT_AVAILABLE) -- nothing is recorded when nothing could be sent;
 *   3. post_now_begin (T13 + owner / G5 / G4 / authority + publish switch + F5's live workspace state and owner, per-action
 *      consent = SHA-256 of the text, idempotent on clientRequestId; binds the credential generation): only a newly
 *      claimed row is sent; a repeat answers the stored state and never sends again;
 *   4. the account's token + its generation from G4 (credentialFor), THEN post_now_preflight as the last step before the
 *      X call (the whole fence again, owner / workspace / generation unchanged since begin, the row's lease) -- so a
 *      revoke, a publish switch OFF, an ended service, a signed-out session or a refresh after the token was read refuses;
 *      the token is used only when its generation equals the one the preflight answered (else failed, never sent);
 *   5. exactly one X create (x_publisher with a one-shot source holding that token: the stored text); unknown -> uncertain;
 *   6. post_now_record records the outcome (lease_lost -> uncertain), the transport ('x' | 'simulated') and after_freeze
 *      (F5's workspace state read again at record time: a post that was in flight when the person / service was frozen
 *      is recorded as it happened, flagged, never hidden -- no lock spans the X call);
 *   7. post_now_readback on a SEPARATE connection: 'sent' is answered only when the stored row is published with the X
 *      post id this request received (or, for a repeat, with the stored id). A missing / different id is 'uncertain'.
 * Answer (200): { ok: true, status: 'sent' | 'pending' | 'failed' | 'uncertain', reservationId, xPostId?, code?, simulated,
 *   afterFreeze? }. simulated is false only when the stored result came from the real X transport; afterFreeze is present
 *   when the stored row was read back.
 *   pending   = not sent (a fence was busy / the lease ran out before the X call): the same clientRequestId may be sent
 *               again and is re-armed; or another request with this id is still in progress.
 *   uncertain = the X outcome is not known (timeout, unknown answer, the result could not be recorded or read back):
 *               NEVER resend automatically; the person checks X.
 * Refusals (4xx / 503) carry fixed codes; nothing was written. No token, text or account id is ever logged.
 */
import type { AuthVerifier } from "./api.ts";
import type { SinglePostDb, SinglePostDbResult, SinglePostSubject } from "./single_post_db.ts";
import type { ReservationPublisher } from "./worker.ts";
import { CREDENTIAL_GENERATION_RE, oneShotCredentialSource, X_ACCESS_TOKEN_RE, type XGenerationCredential, type XPostingGenerationCredentialSource } from "./x_credential_generation.ts";
import type { XPostingCredentialSource } from "./x_publisher.ts";

export const POSTONA_X_SINGLE_POST_ENABLED = false as const;

export type SinglePostStatus = "sent" | "pending" | "failed" | "uncertain";
export type SinglePostResponse = {
  status: number;
  body:
    | { ok: true; status: SinglePostStatus; reservationId: string; xPostId?: string; code?: string; simulated: boolean; afterFreeze?: boolean }
    | { ok: true; ready: true }
    | { ok: false; code: string };
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const ACCOUNT_RE = /^[A-Za-z0-9_:-]{1,128}$/u;
const SHA_RE = /^[0-9a-f]{64}$/u;
const POST_ID_RE = /^[0-9]{1,30}$/u;
const CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/u;
const MAX_BODY_BYTES = 16 * 1024;

const STATUS_BY_CODE: Record<string, number> = {
  POSTONA_RESV_AUTH_REQUIRED: 401,
  POSTONA_RESV_ACCOUNT_NOT_FOUND: 404,
  POSTONA_RESV_BRAND_NOT_ELIGIBLE: 403,
  POSTONA_RESV_SERVICE_NOT_ACTIVE: 403,
  POSTONA_RESV_X_ACCOUNT_NOT_VERIFIED: 403,
  POSTONA_RESV_PUBLISH_AUTHORITY_REVOKED: 403,
  POSTONA_RESV_PUBLISH_DISABLED: 403,
  POSTONA_RESV_CREDENTIAL_DEGRADED: 403,
  POSTONA_RESV_SERVICE_BUSY: 409,
  POSTONA_RESV_X_REFRESH_REQUIRED: 409,
  POSTONA_RESV_IDEMPOTENCY_CONFLICT: 409,
  POSTONA_RESV_X_DAILY_LIMIT: 409,
  POSTONA_RESV_TEXT_INVALID: 422,
  POSTONA_RESV_CONSENT_REQUIRED: 422,
  POSTONA_RESV_REQUEST_INVALID: 422,
};

const fail = (status: number, code: string): SinglePostResponse => ({ status, body: { ok: false, code } });
type Marks = { simulated: boolean; afterFreeze?: boolean };
const done = (status: SinglePostStatus, reservationId: string, marks: Marks, extra: { xPostId?: string; code?: string } = {}): SinglePostResponse => ({
  status: 200,
  body: {
    ok: true, status, reservationId, ...(extra.xPostId ? { xPostId: extra.xPostId } : {}), ...(extra.code && CODE_RE.test(extra.code) ? { code: extra.code } : {}),
    simulated: marks.simulated, ...(marks.afterFreeze === undefined ? {} : { afterFreeze: marks.afterFreeze }),
  },
});

type Input = { socialAccountId: string; clientRequestId: string; text: string; contentSha256: string };

function parseBody(raw: string): Input | null {
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).sort().join(",") !== "clientRequestId,consent,socialAccountId,text") return null;
  const consent = v.consent as Record<string, unknown> | null;
  if (typeof consent !== "object" || consent === null || Object.keys(consent).sort().join(",") !== "confirmed,contentSha256" || consent.confirmed !== true) return null;
  if (typeof v.socialAccountId !== "string" || !ACCOUNT_RE.test(v.socialAccountId)) return null;
  if (typeof v.clientRequestId !== "string" || !UUID_RE.test(v.clientRequestId)) return null;
  if (typeof v.text !== "string" || v.text.length === 0 || v.text.length > 2000) return null;
  if (typeof consent.contentSha256 !== "string" || !SHA_RE.test(consent.contentSha256)) return null;
  return { socialAccountId: v.socialAccountId, clientRequestId: v.clientRequestId, text: v.text, contentSha256: consent.contentSha256 };
}

/** G3-37: a readiness question is exactly { readiness: { socialAccountId } } (no text, no consent: nothing is reserved or sent). */
function parseReadiness(raw: string): string | null {
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).join(",") !== "readiness") return null;
  const r = (value as { readiness: unknown }).readiness;
  if (typeof r !== "object" || r === null || Array.isArray(r) || Object.keys(r).join(",") !== "socialAccountId") return null;
  const account = (r as { socialAccountId: unknown }).socialAccountId;
  return typeof account === "string" && ACCOUNT_RE.test(account) ? account : null;
}

/**
 * The session id of an access token Supabase Auth has ALREADY verified (never used as proof on its own), returned only when the
 * SAME token names the same subject and states is_anonymous as the JSON boolean false (G3-34 F1: missing, null, another type or
 * true is not proof of a non-anonymous sign-in -> null -> 401, before any permission, database or provider call).
 */
function nonAnonymousSessionOf(token: string, userId: string): string | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(atob(part.replace(/-/gu, "+").replace(/_/gu, "/").padEnd(Math.ceil(part.length / 4) * 4, "="))) as Record<string, unknown>;
    return claims.sub === userId && claims.is_anonymous === false && typeof claims.session_id === "string" && UUID_RE.test(claims.session_id)
      ? claims.session_id
      : null;
  } catch {
    return null;
  }
}

const first = (result: SinglePostDbResult) => (result.ok ? result.rows[0] ?? null : null);

export type SinglePostTransport = "x" | "simulated";

export function createSinglePostHandler(deps: {
  enabled: boolean;
  auth: AuthVerifier;
  db: SinglePostDb;
  checkExpiry?: boolean;
  readDb?: SinglePostDb;
  /** G4-owned (Issue #131): the token and its generation. Manual generation-bound read, design 83. */
  credentials: XPostingGenerationCredentialSource;
  /** The one send, given a one-shot source holding exactly the token checked against the generation. */
  publisherFor: (source: XPostingCredentialSource) => ReservationPublisher;
  /** 'x' only when publisherFor reaches the real X API; anything else is recorded and answered as simulated. */
  transport: SinglePostTransport;
}) {
  const readDb = deps.readDb ?? deps.db;
  const transport: SinglePostTransport = deps.transport === "x" ? "x" : "simulated";
  const unread: Marks = { simulated: transport !== "x" };
  // Uses a separate transaction: begin's refusal aborts the previous one. SQL 09 itself
  // checks the live owner/session and only upserts a request when refresh is due.
  async function refreshGate(account: string, subject: SinglePostSubject): Promise<string> {
    try {
      const result = await deps.db.call("refresh", [account], subject);
      const gate = result.ok ? first(result)?.answer : null;
      if (gate === "ready") return "READY";
      if (gate === "requested" || gate === "busy") return "POSTONA_RESV_X_REFRESH_REQUIRED";
      return "POSTONA_RESV_CREDENTIAL_DEGRADED";
    } catch {
      return "STORE_UNAVAILABLE";
    }
  }

  return async (request: { method: string; authorization: string | null; body: string }): Promise<SinglePostResponse> => {
    if (deps.enabled !== true) return fail(503, "NOT_AVAILABLE");
    if (request.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED");
    const readinessAccount = parseReadiness(request.body);
    const input = readinessAccount === null ? parseBody(request.body) : null;
    if (!input && readinessAccount === null) return fail(400, "REQUEST_INVALID");
    const match = /^Bearer ([A-Za-z0-9._~+/=-]{16,4096})$/u.exec(request.authorization ?? "");
    if (!match) return fail(401, "AUTH_REQUIRED");
    let subject: SinglePostSubject;
    try {
      const verified = await deps.auth.verify(match[1]);
      if (!verified || !UUID_RE.test(verified.userId)) return fail(401, "AUTH_REQUIRED");
      const sessionId = nonAnonymousSessionOf(match[1], verified.userId);
      if (!sessionId) return fail(401, "AUTH_REQUIRED");
      subject = { userId: verified.userId, sessionId, isAnonymous: false };
    } catch {
      return fail(503, "AUTH_UNAVAILABLE");
    }
    if (deps.credentials?.available !== true || typeof deps.credentials.credentialFor !== "function") return fail(503, "X_NOT_AVAILABLE");

    // G3-37 readiness: the same person checks and the same pre-send fence as begin, read only (no row, no binding, no X call).
    if (readinessAccount !== null) {
      let answer: SinglePostDbResult;
      try {
        answer = await deps.db.call("readiness", [readinessAccount], subject);
      } catch {
        return fail(503, "STORE_UNAVAILABLE");
      }
      if (!answer.ok) {
        if (deps.checkExpiry && answer.code === "POSTONA_RESV_X_REFRESH_REQUIRED") await refreshGate(readinessAccount, subject);
        const status = STATUS_BY_CODE[answer.code];
        return status === undefined ? fail(500, "INTERNAL") : fail(status, answer.code);
      }
      if (first(answer)?.answer !== "READY") return fail(500, "INTERNAL");
      if (deps.checkExpiry) {
        const gate = await refreshGate(readinessAccount, subject);
        if (gate !== "READY") return fail(STATUS_BY_CODE[gate] ?? 503, gate);
      }
      return { status: 200, body: { ok: true, ready: true } };
    }
    if (!input) return fail(400, "REQUEST_INVALID");

    // 3. begin
    let begun: SinglePostDbResult;
    try {
      begun = await deps.db.call("begin", [input.socialAccountId, input.clientRequestId, input.text, input.contentSha256], subject);
    } catch {
      return fail(503, "STORE_UNAVAILABLE"); // unknown: the client repeats with the same clientRequestId (never a second send)
    }
    if (!begun.ok) {
      if (deps.checkExpiry && begun.code === "POSTONA_RESV_X_REFRESH_REQUIRED") await refreshGate(input.socialAccountId, subject);
      const status = STATUS_BY_CODE[begun.code];
      return status === undefined ? fail(500, "INTERNAL") : fail(status, begun.code);
    }
    const row = first(begun);
    const reservationId = typeof row?.reservation_id === "string" && UUID_RE.test(row.reservation_id) ? row.reservation_id : null;
    if (!row || !reservationId) return fail(500, "INTERNAL");
    const readBack = async (expectedPostId: string | null): Promise<SinglePostResponse> => {
      let got: SinglePostDbResult;
      try {
        got = await readDb.call("readback", [reservationId], subject);
      } catch {
        return done("uncertain", reservationId, unread, { code: "READBACK_UNAVAILABLE" });
      }
      const stored = first(got);
      if (!got.ok || !stored) return done("uncertain", reservationId, unread, { code: "READBACK_UNAVAILABLE" });
      // Unknown or missing marks are never reported as a real post / as "not after a freeze".
      const marks: Marks = { simulated: transport !== "x" || stored.simulated !== false, afterFreeze: stored.after_freeze !== false };
      const state = stored.state;
      const postId = typeof stored.provider_post_id === "string" && POST_ID_RE.test(stored.provider_post_id) ? stored.provider_post_id : null;
      const code = typeof stored.outcome_code === "string" ? stored.outcome_code : undefined;
      if (state === "sent") {
        if (!postId || (expectedPostId !== null && postId !== expectedPostId)) return done("uncertain", reservationId, marks, { code: "READBACK_MISMATCH" });
        return done("sent", reservationId, marks, { xPostId: postId });
      }
      if (state === "failed" || state === "uncertain" || state === "pending") return done(state, reservationId, marks, { code });
      return done("uncertain", reservationId, marks, { code: "READBACK_UNKNOWN" });
    };
    if (row.state !== "claimed") {
      if (row.state === "in_progress") return done("pending", reservationId, unread, { code: "IN_PROGRESS" });
      return readBack(null); // a repeat: the stored state, never a second send
    }
    const lease = typeof row.lease_token === "string" && UUID_RE.test(row.lease_token) ? row.lease_token : null;
    if (!lease) return fail(500, "INTERNAL");

    // 4. the token and its generation (G4), then the last check right before the X call
    let credential: XGenerationCredential | null;
    try {
      credential = await deps.credentials.credentialFor(input.socialAccountId, {
        reservationId, leaseToken: lease, sessionId: subject.sessionId, userId: subject.userId,
      });
    } catch {
      credential = null;
    }
    let verdict: unknown;
    let generation: unknown;
    let sessionRefused = false;
    try {
      const checked = await deps.db.call("preflight", [reservationId, lease], subject);
      verdict = checked.ok ? first(checked)?.verdict : null;
      generation = checked.ok ? first(checked)?.credential_generation : null;
      sessionRefused = !checked.ok && checked.code === "POSTONA_RESV_AUTH_REQUIRED";
    } catch {
      verdict = null;
    }
    // G3-36: the person-session gate refused the check (signed out / expired / revoked since begin): nothing was sent and a dead
    // session is told nothing about the row -> 401, as at the start. After any X call the answer stays the stored / uncertain one.
    if (sessionRefused) return fail(401, "AUTH_REQUIRED");
    if (verdict !== "OK") return readBack(null); // RELEASED -> pending, NOT_PUBLISHABLE -> failed, unreadable -> as stored

    // 5. exactly one X create, only with a token of the generation the database just answered
    let result: Awaited<ReturnType<ReservationPublisher["publish"]>>;
    if (!credential || typeof credential.token !== "string" || !X_ACCESS_TOKEN_RE.test(credential.token)) {
      result = { kind: "rejected_before_send", code: "X_CREDENTIALS_UNAVAILABLE" };
    } else if (typeof generation !== "string" || !CREDENTIAL_GENERATION_RE.test(generation) || credential.generation !== generation) {
      result = { kind: "rejected_before_send", code: "CREDENTIAL_GENERATION_CHANGED" };
    } else {
      try {
        result = await deps.publisherFor(oneShotCredentialSource(input.socialAccountId, credential.token)).publish(input.socialAccountId, input.text);
      } catch {
        result = { kind: "unknown", code: "PUBLISHER_THREW" };
      }
    }
    credential = null;
    if (result.kind === "published" && !POST_ID_RE.test(result.providerPostId)) result = { kind: "unknown", code: "PROVIDER_POST_ID_INVALID" };

    // 6. record the outcome (any failure here leaves the row to the lease fence: 'uncertain', never resent)
    const args = result.kind === "published" ? [reservationId, lease, "published", result.providerPostId, null, transport]
      : result.kind === "rejected_before_send" ? [reservationId, lease, "failed_before_send", null, CODE_RE.test(result.code) ? result.code : "REJECTED_BEFORE_SEND", transport]
      : [reservationId, lease, "uncertain", null, CODE_RE.test(result.code) ? result.code : "OUTCOME_UNKNOWN", transport];
    let recorded: unknown = null;
    try {
      const finished = await deps.db.call("record", args, subject);
      recorded = finished.ok ? first(finished)?.answer : null;
    } catch {
      recorded = null;
    }
    if (result.kind === "published" && recorded !== "published") return done("uncertain", reservationId, unread, { code: "RESULT_NOT_RECORDED" });

    // 7. independent read-back
    return readBack(result.kind === "published" ? result.providerPostId : null);
  };
}
