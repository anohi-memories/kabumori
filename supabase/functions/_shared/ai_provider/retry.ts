// Transport retry decisions. This layer retries the SAME request after a transient transport failure only;
// regenerating because the content was rejected is the caller's job and never happens here. A refusal is never
// retried (no attempt to get around a safety decision), and there is no switch to another provider.
//
// The legacy policy preserves the existing retry contract. POSTONA explicitly selects possibly_billed_stops
// so only a known refusal may be retried; an ambiguous outcome can incur at most one possibly billed attempt.

import type { ClassifiedError } from "./errors.ts";
import type { AiErrorCode, AiTransportPolicy } from "./types.ts";

export const MAX_TRANSPORT_ATTEMPTS = 3;

export type RetryTiming = {
  /** First backoff; doubles per retry, with jitter between 50% and 100%. */
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  /** A provider-requested wait longer than this ends the retries instead of sleeping through it. */
  readonly maxRetryAfterMs: number;
  /** Do not start an attempt with less time than this before the deadline. */
  readonly minAttemptMs: number;
};

export const DEFAULT_RETRY_TIMING: RetryTiming = Object.freeze({
  baseDelayMs: 1_000,
  maxDelayMs: 8_000,
  maxRetryAfterMs: 20_000,
  minAttemptMs: 5_000,
});

/**
 * Rate limits (HTTP 429) and overloads (Anthropic 529, OpenAI 503): the provider refused the request before
 * processing it, so nothing was generated or billed. These are the only failures this layer sends again.
 */
const KNOWN_UNSENT_CODES: ReadonlySet<AiErrorCode> = new Set<AiErrorCode>(["RATE_LIMITED", "OVERLOADED"]);

/** True when the provider said it did not process the request (and nothing about it may have been billed). */
export function isKnownUnsent(error: ClassifiedError): boolean {
  return KNOWN_UNSENT_CODES.has(error.code) && error.retryable === true && error.maybeBilled === false;
}

/** True when the policy and its timeout option are well formed. */
export function isValidTransportPolicy(policy: AiTransportPolicy | undefined): boolean {
  return !!policy && Number.isInteger(policy.maxAttempts) && policy.maxAttempts >= 1 && policy.maxAttempts <= MAX_TRANSPORT_ATTEMPTS &&
    (policy.failurePolicy === undefined || policy.failurePolicy === "legacy" || policy.failurePolicy === "possibly_billed_stops") &&
    (policy.retryOnTimeout === undefined ||
      (typeof policy.retryOnTimeout === "boolean" &&
        (policy.failurePolicy !== "possibly_billed_stops" || policy.retryOnTimeout === false)));
}

/**
 * The wait before the next attempt, or null when no further attempt may be made.
 * `attempt` is the 1-based number of the attempt that just failed.
 */
export function nextRetryDelayMs(
  policy: AiTransportPolicy,
  timing: RetryTiming,
  attempt: number,
  error: ClassifiedError,
  random: () => number,
): number | null {
  if (attempt >= Math.min(policy.maxAttempts, MAX_TRANSPORT_ATTEMPTS)) return null;
  if (policy.failurePolicy === "possibly_billed_stops") {
    if (!isKnownUnsent(error)) return null;
  } else {
    if (!error.retryable) return null;
    if (error.code === "TIMEOUT" && policy.retryOnTimeout !== true) return null;
  }
  if (error.retryAfterMs !== null) {
    if (error.retryAfterMs > timing.maxRetryAfterMs) return null;
    return error.retryAfterMs;
  }
  const exponential = Math.min(timing.maxDelayMs, timing.baseDelayMs * 2 ** (attempt - 1));
  const jitter = 0.5 + 0.5 * Math.min(1, Math.max(0, random()));
  return Math.round(exponential * jitter);
}
