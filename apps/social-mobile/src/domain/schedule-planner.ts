/**
 * Unified AI / manual post scheduling (V1, local preview only).
 *
 * Pure planner: no React, no network, no storage. Every plan it produces is a LOCAL PREVIEW. Nothing here
 * can save a schedule, reach X or grant consent:
 *   - `persistence` is always 'local_only' and `publishable` is always false;
 *   - AI consultation's 「これで覚えて」 is not auto-post consent: AI slots only report whether the owner chose
 *     approvalMode 'auto_post_preference', and even then they stay unpublishable here;
 *   - a manual post needs its own per-post consent in a future backend (`manualPublishConsent` is always
 *     false in this module).
 *
 * Times are UTC instants (ISO strings) displayed in Asia/Tokyo; other zones are rejected. Random and AI
 * placement is seeded: the same input + seed gives the same slots (stable across re-render/restart), and
 * only an explicit re-roll (a new seed) moves them. Fixed manual slots never move. Anything that cannot be
 * placed is an explicit error -- never a silent drop, overrun or duplicate.
 */

export const SCHEDULE_TIME_ZONE = 'Asia/Tokyo';
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const SCHEDULE_LIMITS = {
  /** Slot granularity for random / AI placement. */
  slotMinutes: 5,
  maxBatchPosts: 50,
  maxHorizonDays: 90,
  /** A post must start at least this far in the future. */
  minLeadMinutes: 5,
  /** Placement attempts per stratum before a plan is declared infeasible. */
  maxAttemptsPerPost: 400,
} as const;

/** Conservative defaults; callers may tighten or loosen them within validation. */
export const DEFAULT_SPACING = { minGapMinutes: 60, maxPostsPerDay: 10 } as const;

/** X counts most CJK characters twice; a standard account allows 280 weighted characters. */
export const X_STANDARD_WEIGHTED_LIMIT = 280;
const X_URL_WEIGHT = 23;

export type ScheduleOrigin = 'ai_generated' | 'user_authored';
export type ScheduleMode = 'manual_exact' | 'manual_random_batch' | 'manual_interval' | 'ai_flexible';
/** One way: editing -> previewed; cancelled is terminal. There is no "saved" or "scheduled" state locally. */
export type DraftState = 'editing' | 'previewed' | 'cancelled';
export type AiAutoPostConsent = 'granted_by_owner_setting' | 'not_granted';

export type ScheduleOwner = { accountId: string; brandId: string; platform: 'x' };

export type ScheduleDraft = ScheduleOwner & {
  /** Stable local id, derived from the batch id and the position at creation. */
  id: string;
  batchId: string;
  origin: ScheduleOrigin;
  mode: ScheduleMode;
  /** AI slots have no text yet: the AI writes it just before publishing (future backend). */
  text: string;
  /** UTC instant (ISO 8601). */
  scheduledAt: string;
  /** Exact manual time chosen by the user: never moved by any planner action. */
  fixed: boolean;
  state: DraftState;
  persistence: 'local_only';
  publishable: false;
  manualPublishConsent: false;
  /** AI slots only: whether the owner's settings opted in (still not publishable in this preview). */
  aiAutoPostConsent?: AiAutoPostConsent;
};

export type ScheduleBatch = ScheduleOwner & {
  id: string;
  mode: ScheduleMode;
  origin: ScheduleOrigin;
  /** Bumped only by an explicit re-roll. */
  seed: number;
  revision: number;
  request: BatchRequest;
};

export type DailyWindow = { start: string; end: string };
export type SpacingRule = { minGapMinutes: number; maxPostsPerDay: number };

export type ManualExactRequest = { mode: 'manual_exact'; posts: { text: string; date: string; time: string }[] };
export type ManualRandomRequest = {
  mode: 'manual_random_batch';
  texts: string[];
  dateFrom: string;
  dateTo: string;
  window: DailyWindow;
  /** 0 = Sunday ... 6 = Saturday; empty or missing = every day. */
  weekdays?: number[];
  excludedDates?: string[];
  /** Default false: the n-th text keeps the n-th (chronological) slot. */
  shuffleContent?: boolean;
};
export type ManualIntervalRequest = {
  mode: 'manual_interval';
  texts: string[];
  startDate: string;
  startTime: string;
  every: { unit: 'days' | 'hours'; value: number };
};
export type AiFlexibleRequest = {
  mode: 'ai_flexible';
  /** From the confirmed AI consultation settings. */
  frequencyTargetPerWeek: number;
  /** PUBLISH window chosen for this plan. The settings' generationWindow is AI generation timing, not this. */
  publishWindow: DailyWindow;
  dateFrom: string;
  dateTo: string;
  /** The owner's approvalMode; anything but 'auto_post_preference' means no auto-post consent. */
  approvalMode: string;
};
export type BatchRequest = ManualExactRequest | ManualRandomRequest | ManualIntervalRequest | AiFlexibleRequest;

export type PlanIssue = { code: string; message: string; index?: number };
export type PlanResult = { ok: true; batch: ScheduleBatch; drafts: ScheduleDraft[] } | { ok: false; issues: PlanIssue[] };

export type PlanContext = {
  owner: ScheduleOwner;
  now: Date;
  timeZone?: string;
  spacing?: SpacingRule;
  /** Weighted limit for manual text; AI automated publishing keeps its own (140 code point) server policy. */
  maxWeightedLength?: number;
  /** Already occupied instants for this account (server rows and other local drafts), UTC ISO. */
  occupied?: { scheduledAt: string; fixed: boolean }[];
  batchId: string;
  seed?: number;
};

// ---------------------------------------------------------------------------------------------------
// Time helpers (Asia/Tokyo has no DST: a fixed +09:00 offset)
// ---------------------------------------------------------------------------------------------------

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/u;

function parseDate(value: string): { y: number; m: number; d: number } | null {
  const match = DATE_RE.exec(value.trim());
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d ? { y, m, d } : null;
}

/** 'HH:MM' to minutes; '24:00' only where `allowEndOfDay`. */
export function parseClock(value: string, allowEndOfDay = false): number | null {
  const text = value.trim();
  if (allowEndOfDay && text === '24:00') return 24 * 60;
  const match = TIME_RE.exec(text);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** UTC ms of a JST wall-clock date + minutes after midnight. */
export function jstToUtcMs(date: string, minutes: number): number | null {
  const parsed = parseDate(date);
  if (!parsed) return null;
  return Date.UTC(parsed.y, parsed.m - 1, parsed.d) + minutes * MINUTE_MS - JST_OFFSET_MS;
}

/** JST calendar date (YYYY-MM-DD) of a UTC instant. */
export function jstDateOf(ms: number): string {
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 'M/D(曜) HH:MM' in JST, for display. */
export function formatJst(iso: string): string {
  const local = new Date(new Date(iso).getTime() + JST_OFFSET_MS);
  const weekday = '日月火水木金土'[local.getUTCDay()];
  const hh = String(local.getUTCHours()).padStart(2, '0');
  const mm = String(local.getUTCMinutes()).padStart(2, '0');
  return `${local.getUTCMonth() + 1}/${local.getUTCDate()}(${weekday}) ${hh}:${mm}`;
}

function jstWeekday(date: string): number {
  const parsed = parseDate(date)!;
  return new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d)).getUTCDay();
}

function datesBetween(from: string, to: string): string[] {
  const start = jstToUtcMs(from, 0)!;
  const end = jstToUtcMs(to, 0)!;
  const dates: string[] = [];
  for (let ms = start; ms <= end; ms += DAY_MS) dates.push(jstDateOf(ms));
  return dates;
}

// ---------------------------------------------------------------------------------------------------
// Text policy
// ---------------------------------------------------------------------------------------------------

function isWide(codePoint: number): boolean {
  return (codePoint >= 0x1100 && codePoint <= 0x11ff) || (codePoint >= 0x2e80 && codePoint <= 0x9fff)
    || (codePoint >= 0xac00 && codePoint <= 0xd7af) || (codePoint >= 0xf900 && codePoint <= 0xfaff)
    || (codePoint >= 0xfe30 && codePoint <= 0xfe4f) || (codePoint >= 0xff00 && codePoint <= 0xffef)
    || codePoint >= 0x1f000;
}

/**
 * Pinned generated matcher, emoji-regex 8.0.0 (Unicode 12), default index.js.
 * Exact regex expression from the existing lock-pinned package, reused under its MIT license.
 * SHA-256 of the original regex literal (including /g):
 * 928916a59c695d0f2d2170bc2de25ed74c4fb032ead3e04f6b2d0377960c803a
 * Do not manually expand or claim current X/twitter-text compatibility. Unmatched text keeps
 * the existing scalar count. Basic UTF-16 RegExp, no Intl.Segmenter or Unicode property API.
 * No runtime dependency on the transitive package. Original license follows.
 */
/*
Copyright Mathias Bynens <https://mathiasbynens.be/>

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*/
function createKnownEmojiRegex(): RegExp {
  return /\uD83C\uDFF4\uDB40\uDC67\uDB40\uDC62(?:\uDB40\uDC65\uDB40\uDC6E\uDB40\uDC67|\uDB40\uDC73\uDB40\uDC63\uDB40\uDC74|\uDB40\uDC77\uDB40\uDC6C\uDB40\uDC73)\uDB40\uDC7F|\uD83D\uDC68(?:\uD83C\uDFFC\u200D(?:\uD83E\uDD1D\u200D\uD83D\uDC68\uD83C\uDFFB|\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|\uD83C\uDFFF\u200D(?:\uD83E\uDD1D\u200D\uD83D\uDC68(?:\uD83C[\uDFFB-\uDFFE])|\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|\uD83C\uDFFE\u200D(?:\uD83E\uDD1D\u200D\uD83D\uDC68(?:\uD83C[\uDFFB-\uDFFD])|\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|\uD83C\uDFFD\u200D(?:\uD83E\uDD1D\u200D\uD83D\uDC68(?:\uD83C[\uDFFB\uDFFC])|\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|\u200D(?:\u2764\uFE0F\u200D(?:\uD83D\uDC8B\u200D)?\uD83D\uDC68|(?:\uD83D[\uDC68\uDC69])\u200D(?:\uD83D\uDC66\u200D\uD83D\uDC66|\uD83D\uDC67\u200D(?:\uD83D[\uDC66\uDC67]))|\uD83D\uDC66\u200D\uD83D\uDC66|\uD83D\uDC67\u200D(?:\uD83D[\uDC66\uDC67])|(?:\uD83D[\uDC68\uDC69])\u200D(?:\uD83D[\uDC66\uDC67])|[\u2695\u2696\u2708]\uFE0F|\uD83D[\uDC66\uDC67]|\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|(?:\uD83C\uDFFB\u200D[\u2695\u2696\u2708]|\uD83C\uDFFF\u200D[\u2695\u2696\u2708]|\uD83C\uDFFE\u200D[\u2695\u2696\u2708]|\uD83C\uDFFD\u200D[\u2695\u2696\u2708]|\uD83C\uDFFC\u200D[\u2695\u2696\u2708])\uFE0F|\uD83C\uDFFB\u200D(?:\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|\uD83C[\uDFFB-\uDFFF])|(?:\uD83E\uDDD1\uD83C\uDFFB\u200D\uD83E\uDD1D\u200D\uD83E\uDDD1|\uD83D\uDC69\uD83C\uDFFC\u200D\uD83E\uDD1D\u200D\uD83D\uDC69)\uD83C\uDFFB|\uD83E\uDDD1(?:\uD83C\uDFFF\u200D\uD83E\uDD1D\u200D\uD83E\uDDD1(?:\uD83C[\uDFFB-\uDFFF])|\u200D\uD83E\uDD1D\u200D\uD83E\uDDD1)|(?:\uD83E\uDDD1\uD83C\uDFFE\u200D\uD83E\uDD1D\u200D\uD83E\uDDD1|\uD83D\uDC69\uD83C\uDFFF\u200D\uD83E\uDD1D\u200D(?:\uD83D[\uDC68\uDC69]))(?:\uD83C[\uDFFB-\uDFFE])|(?:\uD83E\uDDD1\uD83C\uDFFC\u200D\uD83E\uDD1D\u200D\uD83E\uDDD1|\uD83D\uDC69\uD83C\uDFFD\u200D\uD83E\uDD1D\u200D\uD83D\uDC69)(?:\uD83C[\uDFFB\uDFFC])|\uD83D\uDC69(?:\uD83C\uDFFE\u200D(?:\uD83E\uDD1D\u200D\uD83D\uDC68(?:\uD83C[\uDFFB-\uDFFD\uDFFF])|\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|\uD83C\uDFFC\u200D(?:\uD83E\uDD1D\u200D\uD83D\uDC68(?:\uD83C[\uDFFB\uDFFD-\uDFFF])|\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|\uD83C\uDFFB\u200D(?:\uD83E\uDD1D\u200D\uD83D\uDC68(?:\uD83C[\uDFFC-\uDFFF])|\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|\uD83C\uDFFD\u200D(?:\uD83E\uDD1D\u200D\uD83D\uDC68(?:\uD83C[\uDFFB\uDFFC\uDFFE\uDFFF])|\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|\u200D(?:\u2764\uFE0F\u200D(?:\uD83D\uDC8B\u200D(?:\uD83D[\uDC68\uDC69])|\uD83D[\uDC68\uDC69])|\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD])|\uD83C\uDFFF\u200D(?:\uD83C[\uDF3E\uDF73\uDF93\uDFA4\uDFA8\uDFEB\uDFED]|\uD83D[\uDCBB\uDCBC\uDD27\uDD2C\uDE80\uDE92]|\uD83E[\uDDAF-\uDDB3\uDDBC\uDDBD]))|\uD83D\uDC69\u200D\uD83D\uDC69\u200D(?:\uD83D\uDC66\u200D\uD83D\uDC66|\uD83D\uDC67\u200D(?:\uD83D[\uDC66\uDC67]))|(?:\uD83E\uDDD1\uD83C\uDFFD\u200D\uD83E\uDD1D\u200D\uD83E\uDDD1|\uD83D\uDC69\uD83C\uDFFE\u200D\uD83E\uDD1D\u200D\uD83D\uDC69)(?:\uD83C[\uDFFB-\uDFFD])|\uD83D\uDC69\u200D\uD83D\uDC66\u200D\uD83D\uDC66|\uD83D\uDC69\u200D\uD83D\uDC69\u200D(?:\uD83D[\uDC66\uDC67])|(?:\uD83D\uDC41\uFE0F\u200D\uD83D\uDDE8|\uD83D\uDC69(?:\uD83C\uDFFF\u200D[\u2695\u2696\u2708]|\uD83C\uDFFE\u200D[\u2695\u2696\u2708]|\uD83C\uDFFC\u200D[\u2695\u2696\u2708]|\uD83C\uDFFB\u200D[\u2695\u2696\u2708]|\uD83C\uDFFD\u200D[\u2695\u2696\u2708]|\u200D[\u2695\u2696\u2708])|(?:(?:\u26F9|\uD83C[\uDFCB\uDFCC]|\uD83D\uDD75)\uFE0F|\uD83D\uDC6F|\uD83E[\uDD3C\uDDDE\uDDDF])\u200D[\u2640\u2642]|(?:\u26F9|\uD83C[\uDFCB\uDFCC]|\uD83D\uDD75)(?:\uD83C[\uDFFB-\uDFFF])\u200D[\u2640\u2642]|(?:\uD83C[\uDFC3\uDFC4\uDFCA]|\uD83D[\uDC6E\uDC71\uDC73\uDC77\uDC81\uDC82\uDC86\uDC87\uDE45-\uDE47\uDE4B\uDE4D\uDE4E\uDEA3\uDEB4-\uDEB6]|\uD83E[\uDD26\uDD37-\uDD39\uDD3D\uDD3E\uDDB8\uDDB9\uDDCD-\uDDCF\uDDD6-\uDDDD])(?:(?:\uD83C[\uDFFB-\uDFFF])\u200D[\u2640\u2642]|\u200D[\u2640\u2642])|\uD83C\uDFF4\u200D\u2620)\uFE0F|\uD83D\uDC69\u200D\uD83D\uDC67\u200D(?:\uD83D[\uDC66\uDC67])|\uD83C\uDFF3\uFE0F\u200D\uD83C\uDF08|\uD83D\uDC15\u200D\uD83E\uDDBA|\uD83D\uDC69\u200D\uD83D\uDC66|\uD83D\uDC69\u200D\uD83D\uDC67|\uD83C\uDDFD\uD83C\uDDF0|\uD83C\uDDF4\uD83C\uDDF2|\uD83C\uDDF6\uD83C\uDDE6|[#\*0-9]\uFE0F\u20E3|\uD83C\uDDE7(?:\uD83C[\uDDE6\uDDE7\uDDE9-\uDDEF\uDDF1-\uDDF4\uDDF6-\uDDF9\uDDFB\uDDFC\uDDFE\uDDFF])|\uD83C\uDDF9(?:\uD83C[\uDDE6\uDDE8\uDDE9\uDDEB-\uDDED\uDDEF-\uDDF4\uDDF7\uDDF9\uDDFB\uDDFC\uDDFF])|\uD83C\uDDEA(?:\uD83C[\uDDE6\uDDE8\uDDEA\uDDEC\uDDED\uDDF7-\uDDFA])|\uD83E\uDDD1(?:\uD83C[\uDFFB-\uDFFF])|\uD83C\uDDF7(?:\uD83C[\uDDEA\uDDF4\uDDF8\uDDFA\uDDFC])|\uD83D\uDC69(?:\uD83C[\uDFFB-\uDFFF])|\uD83C\uDDF2(?:\uD83C[\uDDE6\uDDE8-\uDDED\uDDF0-\uDDFF])|\uD83C\uDDE6(?:\uD83C[\uDDE8-\uDDEC\uDDEE\uDDF1\uDDF2\uDDF4\uDDF6-\uDDFA\uDDFC\uDDFD\uDDFF])|\uD83C\uDDF0(?:\uD83C[\uDDEA\uDDEC-\uDDEE\uDDF2\uDDF3\uDDF5\uDDF7\uDDFC\uDDFE\uDDFF])|\uD83C\uDDED(?:\uD83C[\uDDF0\uDDF2\uDDF3\uDDF7\uDDF9\uDDFA])|\uD83C\uDDE9(?:\uD83C[\uDDEA\uDDEC\uDDEF\uDDF0\uDDF2\uDDF4\uDDFF])|\uD83C\uDDFE(?:\uD83C[\uDDEA\uDDF9])|\uD83C\uDDEC(?:\uD83C[\uDDE6\uDDE7\uDDE9-\uDDEE\uDDF1-\uDDF3\uDDF5-\uDDFA\uDDFC\uDDFE])|\uD83C\uDDF8(?:\uD83C[\uDDE6-\uDDEA\uDDEC-\uDDF4\uDDF7-\uDDF9\uDDFB\uDDFD-\uDDFF])|\uD83C\uDDEB(?:\uD83C[\uDDEE-\uDDF0\uDDF2\uDDF4\uDDF7])|\uD83C\uDDF5(?:\uD83C[\uDDE6\uDDEA-\uDDED\uDDF0-\uDDF3\uDDF7-\uDDF9\uDDFC\uDDFE])|\uD83C\uDDFB(?:\uD83C[\uDDE6\uDDE8\uDDEA\uDDEC\uDDEE\uDDF3\uDDFA])|\uD83C\uDDF3(?:\uD83C[\uDDE6\uDDE8\uDDEA-\uDDEC\uDDEE\uDDF1\uDDF4\uDDF5\uDDF7\uDDFA\uDDFF])|\uD83C\uDDE8(?:\uD83C[\uDDE6\uDDE8\uDDE9\uDDEB-\uDDEE\uDDF0-\uDDF5\uDDF7\uDDFA-\uDDFF])|\uD83C\uDDF1(?:\uD83C[\uDDE6-\uDDE8\uDDEE\uDDF0\uDDF7-\uDDFB\uDDFE])|\uD83C\uDDFF(?:\uD83C[\uDDE6\uDDF2\uDDFC])|\uD83C\uDDFC(?:\uD83C[\uDDEB\uDDF8])|\uD83C\uDDFA(?:\uD83C[\uDDE6\uDDEC\uDDF2\uDDF3\uDDF8\uDDFE\uDDFF])|\uD83C\uDDEE(?:\uD83C[\uDDE8-\uDDEA\uDDF1-\uDDF4\uDDF6-\uDDF9])|\uD83C\uDDEF(?:\uD83C[\uDDEA\uDDF2\uDDF4\uDDF5])|(?:\uD83C[\uDFC3\uDFC4\uDFCA]|\uD83D[\uDC6E\uDC71\uDC73\uDC77\uDC81\uDC82\uDC86\uDC87\uDE45-\uDE47\uDE4B\uDE4D\uDE4E\uDEA3\uDEB4-\uDEB6]|\uD83E[\uDD26\uDD37-\uDD39\uDD3D\uDD3E\uDDB8\uDDB9\uDDCD-\uDDCF\uDDD6-\uDDDD])(?:\uD83C[\uDFFB-\uDFFF])|(?:\u26F9|\uD83C[\uDFCB\uDFCC]|\uD83D\uDD75)(?:\uD83C[\uDFFB-\uDFFF])|(?:[\u261D\u270A-\u270D]|\uD83C[\uDF85\uDFC2\uDFC7]|\uD83D[\uDC42\uDC43\uDC46-\uDC50\uDC66\uDC67\uDC6B-\uDC6D\uDC70\uDC72\uDC74-\uDC76\uDC78\uDC7C\uDC83\uDC85\uDCAA\uDD74\uDD7A\uDD90\uDD95\uDD96\uDE4C\uDE4F\uDEC0\uDECC]|\uD83E[\uDD0F\uDD18-\uDD1C\uDD1E\uDD1F\uDD30-\uDD36\uDDB5\uDDB6\uDDBB\uDDD2-\uDDD5])(?:\uD83C[\uDFFB-\uDFFF])|(?:[\u231A\u231B\u23E9-\u23EC\u23F0\u23F3\u25FD\u25FE\u2614\u2615\u2648-\u2653\u267F\u2693\u26A1\u26AA\u26AB\u26BD\u26BE\u26C4\u26C5\u26CE\u26D4\u26EA\u26F2\u26F3\u26F5\u26FA\u26FD\u2705\u270A\u270B\u2728\u274C\u274E\u2753-\u2755\u2757\u2795-\u2797\u27B0\u27BF\u2B1B\u2B1C\u2B50\u2B55]|\uD83C[\uDC04\uDCCF\uDD8E\uDD91-\uDD9A\uDDE6-\uDDFF\uDE01\uDE1A\uDE2F\uDE32-\uDE36\uDE38-\uDE3A\uDE50\uDE51\uDF00-\uDF20\uDF2D-\uDF35\uDF37-\uDF7C\uDF7E-\uDF93\uDFA0-\uDFCA\uDFCF-\uDFD3\uDFE0-\uDFF0\uDFF4\uDFF8-\uDFFF]|\uD83D[\uDC00-\uDC3E\uDC40\uDC42-\uDCFC\uDCFF-\uDD3D\uDD4B-\uDD4E\uDD50-\uDD67\uDD7A\uDD95\uDD96\uDDA4\uDDFB-\uDE4F\uDE80-\uDEC5\uDECC\uDED0-\uDED2\uDED5\uDEEB\uDEEC\uDEF4-\uDEFA\uDFE0-\uDFEB]|\uD83E[\uDD0D-\uDD3A\uDD3C-\uDD45\uDD47-\uDD71\uDD73-\uDD76\uDD7A-\uDDA2\uDDA5-\uDDAA\uDDAE-\uDDCA\uDDCD-\uDDFF\uDE70-\uDE73\uDE78-\uDE7A\uDE80-\uDE82\uDE90-\uDE95])|(?:[#\*0-9\xA9\xAE\u203C\u2049\u2122\u2139\u2194-\u2199\u21A9\u21AA\u231A\u231B\u2328\u23CF\u23E9-\u23F3\u23F8-\u23FA\u24C2\u25AA\u25AB\u25B6\u25C0\u25FB-\u25FE\u2600-\u2604\u260E\u2611\u2614\u2615\u2618\u261D\u2620\u2622\u2623\u2626\u262A\u262E\u262F\u2638-\u263A\u2640\u2642\u2648-\u2653\u265F\u2660\u2663\u2665\u2666\u2668\u267B\u267E\u267F\u2692-\u2697\u2699\u269B\u269C\u26A0\u26A1\u26AA\u26AB\u26B0\u26B1\u26BD\u26BE\u26C4\u26C5\u26C8\u26CE\u26CF\u26D1\u26D3\u26D4\u26E9\u26EA\u26F0-\u26F5\u26F7-\u26FA\u26FD\u2702\u2705\u2708-\u270D\u270F\u2712\u2714\u2716\u271D\u2721\u2728\u2733\u2734\u2744\u2747\u274C\u274E\u2753-\u2755\u2757\u2763\u2764\u2795-\u2797\u27A1\u27B0\u27BF\u2934\u2935\u2B05-\u2B07\u2B1B\u2B1C\u2B50\u2B55\u3030\u303D\u3297\u3299]|\uD83C[\uDC04\uDCCF\uDD70\uDD71\uDD7E\uDD7F\uDD8E\uDD91-\uDD9A\uDDE6-\uDDFF\uDE01\uDE02\uDE1A\uDE2F\uDE32-\uDE3A\uDE50\uDE51\uDF00-\uDF21\uDF24-\uDF93\uDF96\uDF97\uDF99-\uDF9B\uDF9E-\uDFF0\uDFF3-\uDFF5\uDFF7-\uDFFF]|\uD83D[\uDC00-\uDCFD\uDCFF-\uDD3D\uDD49-\uDD4E\uDD50-\uDD67\uDD6F\uDD70\uDD73-\uDD7A\uDD87\uDD8A-\uDD8D\uDD90\uDD95\uDD96\uDDA4\uDDA5\uDDA8\uDDB1\uDDB2\uDDBC\uDDC2-\uDDC4\uDDD1-\uDDD3\uDDDC-\uDDDE\uDDE1\uDDE3\uDDE8\uDDEF\uDDF3\uDDFA-\uDE4F\uDE80-\uDEC5\uDECB-\uDED2\uDED5\uDEE0-\uDEE5\uDEE9\uDEEB\uDEEC\uDEF0\uDEF3-\uDEFA\uDFE0-\uDFEB]|\uD83E[\uDD0D-\uDD3A\uDD3C-\uDD45\uDD47-\uDD71\uDD73-\uDD76\uDD7A-\uDDA2\uDDA5-\uDDAA\uDDAE-\uDDCA\uDDCD-\uDDFF\uDE70-\uDE73\uDE78-\uDE7A\uDE80-\uDE82\uDE90-\uDE95])\uFE0F|(?:[\u261D\u26F9\u270A-\u270D]|\uD83C[\uDF85\uDFC2-\uDFC4\uDFC7\uDFCA-\uDFCC]|\uD83D[\uDC42\uDC43\uDC46-\uDC50\uDC66-\uDC78\uDC7C\uDC81-\uDC83\uDC85-\uDC87\uDC8F\uDC91\uDCAA\uDD74\uDD75\uDD7A\uDD90\uDD95\uDD96\uDE45-\uDE47\uDE4B-\uDE4F\uDEA3\uDEB4-\uDEB6\uDEC0\uDECC]|\uD83E[\uDD0F\uDD18-\uDD1F\uDD26\uDD30-\uDD39\uDD3C-\uDD3E\uDDB5\uDDB6\uDDB8\uDDB9\uDDBB\uDDCD-\uDDCF\uDDD1-\uDDDD])/g;
}

function scalarWeightedLength(text: string): number {
  let total = 0;
  for (const char of text) total += isWide(char.codePointAt(0)!) ? 2 : 1;
  return total;
}

/** X-style weighted length: preserve the scalar and URL approximation, but count a
 * recognized multi-code-point emoji sequence once (2). The pinned Unicode 12 matcher
 * does not establish complete/current X compatibility; unmatched text keeps scalar weights.
 */
export function xWeightedLength(text: string): number {
  let total = 0;
  const withoutUrls = text.replace(/https?:\/\/\S+/gu, () => {
    total += X_URL_WEIGHT;
    return '';
  });
  const emoji = createKnownEmojiRegex();
  let cursor = 0;
  for (let match = emoji.exec(withoutUrls); match !== null; match = emoji.exec(withoutUrls)) {
    total += scalarWeightedLength(withoutUrls.slice(cursor, match.index));
    const sequence = match[0];
    const first = sequence.codePointAt(0)!;
    const compound = sequence.length > (first > 0xffff ? 2 : 1);
    total += compound ? 2 : scalarWeightedLength(sequence);
    cursor = match.index + sequence.length;
  }
  return total + scalarWeightedLength(withoutUrls.slice(cursor));
}

function textIssues(texts: string[], limit: number): PlanIssue[] {
  const issues: PlanIssue[] = [];
  texts.forEach((text, index) => {
    const trimmed = text.trim();
    if (!trimmed) issues.push({ code: 'TEXT_EMPTY', message: `${index + 1}件目の本文が空です。`, index });
    else if (xWeightedLength(trimmed) > limit) {
      issues.push({ code: 'TEXT_TOO_LONG', message: `${index + 1}件目の本文が長すぎます（Xの上限は全角で約${Math.floor(limit / 2)}文字）。`, index });
    }
  });
  return issues;
}

// ---------------------------------------------------------------------------------------------------
// Seeded randomness (deterministic: mulberry32)
// ---------------------------------------------------------------------------------------------------

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable seed from a string (FNV-1a), e.g. the batch id. */
export function seedFrom(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

// ---------------------------------------------------------------------------------------------------
// Validation shared by every mode
// ---------------------------------------------------------------------------------------------------

function contextIssues(context: PlanContext): PlanIssue[] {
  const issues: PlanIssue[] = [];
  if ((context.timeZone ?? SCHEDULE_TIME_ZONE) !== SCHEDULE_TIME_ZONE) {
    issues.push({ code: 'TIME_ZONE_UNSUPPORTED', message: '現在は日本時間（Asia/Tokyo）のみ対応しています。' });
  }
  const spacing = context.spacing ?? DEFAULT_SPACING;
  if (!Number.isInteger(spacing.minGapMinutes) || spacing.minGapMinutes < 0 || spacing.minGapMinutes > 24 * 60) {
    issues.push({ code: 'SPACING_INVALID', message: '投稿の間隔の設定が正しくありません。' });
  }
  if (!Number.isInteger(spacing.maxPostsPerDay) || spacing.maxPostsPerDay < 1 || spacing.maxPostsPerDay > 48) {
    issues.push({ code: 'DAILY_CAPACITY_INVALID', message: '1日の上限件数の設定が正しくありません。' });
  }
  if (!context.owner.accountId || !context.owner.brandId) {
    issues.push({ code: 'ACCOUNT_REQUIRED', message: '投稿するアカウントを選んでください。' });
  }
  return issues;
}

function windowMinutes(window: DailyWindow): { start: number; end: number } | PlanIssue {
  const start = parseClock(window.start);
  const end = parseClock(window.end, true);
  if (start === null || end === null) return { code: 'WINDOW_INVALID', message: '時間帯は「09:00」の形で入力してください（終わりは24:00まで）。' };
  if (end <= start) return { code: 'WINDOW_EMPTY', message: '時間帯の終わりは始まりより後にしてください。' };
  return { start, end };
}

function rangeIssues(from: string, to: string, nowMs: number): PlanIssue[] {
  const start = jstToUtcMs(from, 0);
  const end = jstToUtcMs(to, 0);
  if (start === null || end === null) return [{ code: 'DATE_INVALID', message: '日付は「2026-10-15」の形で入力してください。' }];
  if (end < start) return [{ code: 'DATE_RANGE_REVERSED', message: '期間の終わりは始まりより後にしてください。' }];
  if ((end - start) / DAY_MS + 1 > SCHEDULE_LIMITS.maxHorizonDays) {
    return [{ code: 'HORIZON_TOO_LONG', message: `期間は${SCHEDULE_LIMITS.maxHorizonDays}日以内にしてください。` }];
  }
  if (end + DAY_MS <= nowMs) return [{ code: 'DATE_IN_PAST', message: '期間がすでに過ぎています。' }];
  return [];
}

/** Can `ms` be added next to `taken` without breaking the gap or the per-day capacity? */
function fits(ms: number, taken: number[], spacing: SpacingRule): boolean {
  const gap = spacing.minGapMinutes * MINUTE_MS;
  if (taken.some((other) => Math.abs(other - ms) < Math.max(gap, 1))) return false;
  const day = jstDateOf(ms);
  return taken.filter((other) => jstDateOf(other) === day).length < spacing.maxPostsPerDay;
}

function makeDrafts(context: PlanContext, mode: ScheduleMode, origin: ScheduleOrigin, items: { text: string; ms: number; fixed: boolean }[],
  extra: Partial<ScheduleDraft> = {}): ScheduleDraft[] {
  return items.map((item, index) => ({
    ...context.owner,
    id: `${context.batchId}:${index}`,
    batchId: context.batchId,
    origin,
    mode,
    text: item.text.trim(),
    scheduledAt: new Date(item.ms).toISOString(),
    fixed: item.fixed,
    state: 'previewed' as const,
    persistence: 'local_only' as const,
    publishable: false as const,
    manualPublishConsent: false as const,
    ...extra,
  }));
}

function batchOf(context: PlanContext, request: BatchRequest, seed: number, revision = 0): ScheduleBatch {
  const origin: ScheduleOrigin = request.mode === 'ai_flexible' ? 'ai_generated' : 'user_authored';
  return { ...context.owner, id: context.batchId, mode: request.mode, origin, seed, revision, request };
}

// ---------------------------------------------------------------------------------------------------
// Placement for random and AI modes: stratified, seeded, gap- and capacity-aware
// ---------------------------------------------------------------------------------------------------

function candidateSlots(dates: string[], window: { start: number; end: number }, nowMs: number): number[] {
  const slots: number[] = [];
  const earliest = nowMs + SCHEDULE_LIMITS.minLeadMinutes * MINUTE_MS;
  for (const date of dates) {
    // The last slot starts before the window end (a 24:00 end allows up to 23:55).
    for (let minute = window.start; minute < window.end; minute += SCHEDULE_LIMITS.slotMinutes) {
      const ms = jstToUtcMs(date, minute)!;
      if (ms >= earliest) slots.push(ms);
    }
  }
  return slots;
}

/**
 * Picks `count` slots: the candidate list is split into `count` chronological strata and one slot is drawn
 * per stratum (seeded), so posts spread over the range instead of clustering. Each pick respects the gap and
 * per-day capacity against occupied slots and earlier picks; a stratum that cannot fit is retried within a
 * bounded number of attempts, then the whole placement fails.
 */
function placeSpread(count: number, candidates: number[], occupied: number[], spacing: SpacingRule, seed: number):
  { ok: true; slots: number[] } | { ok: false; issue: PlanIssue } {
  if (count === 0) return { ok: true, slots: [] };
  if (candidates.length < count) {
    return { ok: false, issue: { code: 'NOT_ENOUGH_SLOTS', message: `指定した期間と時間帯に入るのは最大${candidates.length}枠です（${count}件が必要）。` } };
  }
  const random = seededRandom(seed);
  const taken = [...occupied];
  const picked: number[] = [];
  const size = candidates.length / count;
  for (let index = 0; index < count; index += 1) {
    const from = Math.floor(index * size);
    const to = Math.max(from + 1, Math.floor((index + 1) * size));
    const stratum = candidates.slice(from, to);
    let chosen: number | null = null;
    for (let attempt = 0; attempt < Math.min(SCHEDULE_LIMITS.maxAttemptsPerPost, stratum.length * 2); attempt += 1) {
      const ms = stratum[Math.floor(random() * stratum.length)];
      if (fits(ms, taken, spacing)) {
        chosen = ms;
        break;
      }
    }
    // Deterministic fallback: scan the stratum in order before giving up.
    if (chosen === null) chosen = stratum.find((ms) => fits(ms, taken, spacing)) ?? null;
    if (chosen === null) {
      return {
        ok: false,
        issue: { code: 'SPACING_INFEASIBLE', message: `間隔（${spacing.minGapMinutes}分）や1日の上限（${spacing.maxPostsPerDay}件）を守ると、${count}件を配置できません。期間や時間帯を広げてください。` },
      };
    }
    taken.push(chosen);
    picked.push(chosen);
  }
  return { ok: true, slots: picked.sort((a, b) => a - b) };
}

// ---------------------------------------------------------------------------------------------------
// Public planners
// ---------------------------------------------------------------------------------------------------

export function planBatch(request: BatchRequest, context: PlanContext): PlanResult {
  const issues = contextIssues(context);
  if (issues.length) return { ok: false, issues };
  const spacing = context.spacing ?? DEFAULT_SPACING;
  const limit = context.maxWeightedLength ?? X_STANDARD_WEIGHTED_LIMIT;
  const nowMs = context.now.getTime();
  const occupied = (context.occupied ?? []).map((item) => new Date(item.scheduledAt).getTime());
  const seed = context.seed ?? seedFrom(context.batchId);

  switch (request.mode) {
    case 'manual_exact': {
      if (!request.posts.length) return { ok: false, issues: [{ code: 'NO_POSTS', message: '本文を1件以上入力してください。' }] };
      if (request.posts.length > SCHEDULE_LIMITS.maxBatchPosts) {
        return { ok: false, issues: [{ code: 'TOO_MANY_POSTS', message: `一度に作れるのは${SCHEDULE_LIMITS.maxBatchPosts}件までです。` }] };
      }
      const found = textIssues(request.posts.map((post) => post.text), limit);
      const items: { text: string; ms: number; fixed: boolean }[] = [];
      const taken = [...occupied];
      request.posts.forEach((post, index) => {
        const minutes = parseClock(post.time);
        const ms = minutes === null ? null : jstToUtcMs(post.date, minutes);
        if (ms === null) {
          found.push({ code: 'DATETIME_INVALID', message: `${index + 1}件目の日時が正しくありません（例: 2026-10-15 / 09:30）。`, index });
          return;
        }
        if (ms < nowMs + SCHEDULE_LIMITS.minLeadMinutes * MINUTE_MS) {
          found.push({ code: 'DATETIME_IN_PAST', message: `${index + 1}件目の日時が過去か、近すぎます（${SCHEDULE_LIMITS.minLeadMinutes}分以上先にしてください）。`, index });
          return;
        }
        // A user-fixed time is never moved: a clash is reported, not resolved.
        if (!fits(ms, taken, spacing)) {
          found.push({ code: 'FIXED_TIME_CONFLICT', message: `${index + 1}件目（${formatJst(new Date(ms).toISOString())}）が他の予定と近すぎるか、その日の上限を超えます。`, index });
          return;
        }
        taken.push(ms);
        items.push({ text: post.text, ms, fixed: true });
      });
      if (found.length) return { ok: false, issues: found };
      return { ok: true, batch: batchOf(context, request, seed), drafts: makeDrafts(context, 'manual_exact', 'user_authored', items) };
    }

    case 'manual_random_batch': {
      const found = [...textIssues(request.texts, limit), ...rangeIssues(request.dateFrom, request.dateTo, nowMs)];
      if (!request.texts.length) found.push({ code: 'NO_POSTS', message: '本文を1件以上入力してください。' });
      if (request.texts.length > SCHEDULE_LIMITS.maxBatchPosts) found.push({ code: 'TOO_MANY_POSTS', message: `一度に作れるのは${SCHEDULE_LIMITS.maxBatchPosts}件までです。` });
      const window = windowMinutes(request.window);
      if ('code' in window) found.push(window);
      if (request.weekdays?.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) found.push({ code: 'WEEKDAYS_INVALID', message: '曜日の指定が正しくありません。' });
      if (found.length || 'code' in window) return { ok: false, issues: found };
      const excluded = new Set((request.excludedDates ?? []).map((date) => date.trim()));
      const dates = datesBetween(request.dateFrom, request.dateTo)
        .filter((date) => !excluded.has(date) && (!request.weekdays?.length || request.weekdays.includes(jstWeekday(date))));
      const placed = placeSpread(request.texts.length, candidateSlots(dates, window, nowMs), occupied, spacing, seed);
      if (!placed.ok) return { ok: false, issues: [placed.issue] };
      const texts = request.shuffleContent ? shuffled(request.texts, seededRandom(seed ^ 0x9e3779b9)) : request.texts;
      const items = placed.slots.map((ms, index) => ({ text: texts[index], ms, fixed: false }));
      return { ok: true, batch: batchOf(context, request, seed), drafts: makeDrafts(context, 'manual_random_batch', 'user_authored', items) };
    }

    case 'manual_interval': {
      const found = textIssues(request.texts, limit);
      if (!request.texts.length) found.push({ code: 'NO_POSTS', message: '本文を1件以上入力してください。' });
      if (request.texts.length > SCHEDULE_LIMITS.maxBatchPosts) found.push({ code: 'TOO_MANY_POSTS', message: `一度に作れるのは${SCHEDULE_LIMITS.maxBatchPosts}件までです。` });
      const { unit, value } = request.every;
      const validEvery = Number.isInteger(value) && (unit === 'days' ? value >= 1 && value <= 30 : value >= 1 && value <= 72);
      if (!validEvery) found.push({ code: 'INTERVAL_INVALID', message: '間隔は「1〜30日」または「1〜72時間」で指定してください。' });
      const minutes = parseClock(request.startTime);
      const first = minutes === null ? null : jstToUtcMs(request.startDate, minutes);
      if (first === null) found.push({ code: 'DATETIME_INVALID', message: '開始日時が正しくありません（例: 2026-10-15 / 09:30）。' });
      else if (first < nowMs + SCHEDULE_LIMITS.minLeadMinutes * MINUTE_MS) found.push({ code: 'DATETIME_IN_PAST', message: '開始日時が過去か、近すぎます。' });
      if (found.length || first === null) return { ok: false, issues: found };
      const step = (unit === 'days' ? value * DAY_MS : value * 60 * MINUTE_MS);
      const last = first + step * (request.texts.length - 1);
      if ((last - first) / DAY_MS > SCHEDULE_LIMITS.maxHorizonDays) {
        return { ok: false, issues: [{ code: 'HORIZON_TOO_LONG', message: `最後の投稿が${SCHEDULE_LIMITS.maxHorizonDays}日より先になります。` }] };
      }
      const taken = [...occupied];
      const items: { text: string; ms: number; fixed: boolean }[] = [];
      const conflicts: PlanIssue[] = [];
      request.texts.forEach((text, index) => {
        const ms = first + step * index;
        if (!fits(ms, taken, spacing)) {
          // Never shifted silently: report it with an explicit alternative the user may choose.
          const alternative = nextFreeSlot(ms, taken, spacing);
          conflicts.push({
            code: 'INTERVAL_SLOT_BLOCKED',
            message: `${index + 1}件目（${formatJst(new Date(ms).toISOString())}）は他の予定と重なります。${alternative === null ? '' : `空いている近い時刻: ${formatJst(new Date(alternative).toISOString())}`}`,
            index,
          });
          return;
        }
        taken.push(ms);
        items.push({ text, ms, fixed: false });
      });
      if (conflicts.length) return { ok: false, issues: conflicts };
      return { ok: true, batch: batchOf(context, request, seed), drafts: makeDrafts(context, 'manual_interval', 'user_authored', items) };
    }

    case 'ai_flexible': {
      const found = rangeIssues(request.dateFrom, request.dateTo, nowMs);
      const frequency = request.frequencyTargetPerWeek;
      if (!Number.isInteger(frequency) || frequency < 0 || frequency > 14) found.push({ code: 'FREQUENCY_INVALID', message: '週あたりの投稿回数は0〜14回です。' });
      const window = windowMinutes(request.publishWindow);
      if ('code' in window) found.push(window);
      if (found.length || 'code' in window) return { ok: false, issues: found };
      const dates = datesBetween(request.dateFrom, request.dateTo);
      const count = Math.round((frequency * dates.length) / 7);
      if (count > SCHEDULE_LIMITS.maxBatchPosts) return { ok: false, issues: [{ code: 'TOO_MANY_POSTS', message: `この期間では${count}件になり、上限（${SCHEDULE_LIMITS.maxBatchPosts}件）を超えます。` }] };
      const placed = placeSpread(count, candidateSlots(dates, window, nowMs), occupied, spacing, seed);
      if (!placed.ok) return { ok: false, issues: [placed.issue] };
      const consent: AiAutoPostConsent = request.approvalMode === 'auto_post_preference' ? 'granted_by_owner_setting' : 'not_granted';
      const items = placed.slots.map((ms) => ({ text: '', ms, fixed: false }));
      return {
        ok: true,
        batch: batchOf(context, request, seed),
        drafts: makeDrafts(context, 'ai_flexible', 'ai_generated', items, { aiAutoPostConsent: consent }),
      };
    }
  }
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

function nextFreeSlot(fromMs: number, taken: number[], spacing: SpacingRule): number | null {
  const step = SCHEDULE_LIMITS.slotMinutes * MINUTE_MS;
  for (let ms = fromMs + step, guard = 0; guard < (2 * DAY_MS) / step; ms += step, guard += 1) {
    if (fits(ms, taken, spacing)) return ms;
  }
  return null;
}

/**
 * Explicit re-roll: a new seed for ONE flexible batch (random or AI). Exact and interval batches cannot be
 * re-rolled. Other batches' slots are passed as `occupied` and stay where they are.
 *
 * Only the TIMES of the batch's currently active drafts change. Their identities, texts (including edits and
 * reordering), owner and every cancelled draft are kept exactly as given: a cancelled draft is terminal and
 * never comes back, and `shuffleContent` chosen at planning time never overrides later edits. If the active
 * posts cannot be placed again inside the batch's own date range / window / gap / capacity, nothing at all is
 * returned (no partial edits).
 */
export function rerollBatch(
  batch: ScheduleBatch,
  context: Omit<PlanContext, 'batchId' | 'seed'>,
  current: readonly ScheduleDraft[],
): PlanResult {
  if (batch.mode !== 'manual_random_batch' && batch.mode !== 'ai_flexible') {
    return { ok: false, issues: [{ code: 'REROLL_NOT_ALLOWED', message: '日時を指定した投稿は再抽選しません。' }] };
  }
  const own = current.filter((draft) => draft.batchId === batch.id);
  if (own.some((draft) => draft.accountId !== batch.accountId || draft.brandId !== batch.brandId)) {
    return { ok: false, issues: [{ code: 'REROLL_OWNER_MISMATCH', message: '別のアカウントの予定は再抽選できません。' }] };
  }
  const active = own.filter((draft) => draft.state !== 'cancelled');
  if (!active.length) return { ok: false, issues: [{ code: 'NO_ACTIVE_POSTS', message: '再抽選できる投稿がありません。' }] };

  const request = batch.request;
  if (request.mode !== 'manual_random_batch' && request.mode !== 'ai_flexible') {
    return { ok: false, issues: [{ code: 'REROLL_NOT_ALLOWED', message: '日時を指定した投稿は再抽選しません。' }] };
  }
  const window = windowMinutes(request.mode === 'manual_random_batch' ? request.window : request.publishWindow);
  if ('code' in window) return { ok: false, issues: [window] };
  const found = [...contextIssues({ ...context, batchId: batch.id }), ...rangeIssues(request.dateFrom, request.dateTo, context.now.getTime())];
  if (found.length) return { ok: false, issues: found };

  const spacing = context.spacing ?? DEFAULT_SPACING;
  const excluded = new Set(request.mode === 'manual_random_batch' ? request.excludedDates ?? [] : []);
  const weekdays = request.mode === 'manual_random_batch' ? request.weekdays : undefined;
  const dates = datesBetween(request.dateFrom, request.dateTo)
    .filter((date) => !excluded.has(date) && (!weekdays?.length || weekdays.includes(jstWeekday(date))));
  const occupied = (context.occupied ?? []).map((item) => new Date(item.scheduledAt).getTime());
  const nextSeed = seededRandom(batch.seed ^ (batch.revision + 1))() * 4294967296 >>> 0;
  const placed = placeSpread(active.length, candidateSlots(dates, window, context.now.getTime()), occupied, spacing, nextSeed);
  if (!placed.ok) return { ok: false, issues: [placed.issue] };

  // Active drafts keep their chronological order: the n-th earliest draft takes the n-th new slot.
  const byTime = [...active].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id));
  const moved = new Map(byTime.map((draft, index) => [draft.id, { ...draft, scheduledAt: new Date(placed.slots[index]).toISOString(), state: 'previewed' as const }]));
  const drafts = own.map((draft) => moved.get(draft.id) ?? draft);
  return { ok: true, batch: { ...batch, seed: nextSeed, revision: batch.revision + 1 }, drafts };
}

// ---------------------------------------------------------------------------------------------------
// Editing a local plan (one-way state, text edits, reorder, cancel)
// ---------------------------------------------------------------------------------------------------

export function editDraftText(draft: ScheduleDraft, text: string, maxWeightedLength = X_STANDARD_WEIGHTED_LIMIT): ScheduleDraft | PlanIssue {
  if (draft.state === 'cancelled') return { code: 'DRAFT_CANCELLED', message: '取り消した投稿は編集できません。' };
  if (draft.origin === 'ai_generated') return { code: 'AI_TEXT_NOT_EDITABLE', message: 'AI自動投稿の本文は、投稿の直前にAIが作成します。' };
  const issue = textIssues([text], maxWeightedLength)[0];
  if (issue) return { ...issue, index: undefined };
  return { ...draft, text: text.trim(), state: 'editing' };
}

export function cancelDraft(draft: ScheduleDraft): ScheduleDraft {
  return { ...draft, state: 'cancelled' };
}

/**
 * Moves a text up or down within its batch: the slots stay in place and the texts swap, so a reorder never
 * changes any time. AI slots have no text and are not reordered.
 */
export function moveDraftText(drafts: ScheduleDraft[], draftId: string, direction: -1 | 1): ScheduleDraft[] {
  const target = drafts.find((draft) => draft.id === draftId);
  if (!target || target.origin !== 'user_authored' || target.state === 'cancelled') return drafts;
  const siblings = drafts
    .filter((draft) => draft.batchId === target.batchId && draft.state !== 'cancelled')
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const index = siblings.findIndex((draft) => draft.id === draftId);
  const other = siblings[index + direction];
  if (!other) return drafts;
  return drafts.map((draft) => {
    if (draft.id === target.id) return { ...draft, text: other.text, state: 'editing' as const };
    if (draft.id === other.id) return { ...draft, text: target.text, state: 'editing' as const };
    return draft;
  });
}

// ---------------------------------------------------------------------------------------------------
// Unified view: server rows (read-only) + local preview drafts, one account at a time
// ---------------------------------------------------------------------------------------------------

export type ServerScheduledPost = { id: string; accountId: string; scheduledAt: string; origin: string; status: string; text: string };

export type UnifiedItem =
  | { source: 'server'; id: string; accountId: string; scheduledAt: string; origin: ScheduleOrigin | 'other'; status: string; text: string }
  | { source: 'local_preview'; id: string; accountId: string; scheduledAt: string; origin: ScheduleOrigin; draft: ScheduleDraft };

export type UnifiedFilter = 'all' | 'ai' | 'manual';
export type ScheduleConflict = { firstId: string; secondId: string; minutesApart: number };

export function buildUnifiedSchedule(input: {
  accountId: string | null;
  serverPosts: ServerScheduledPost[];
  drafts: ScheduleDraft[];
  filter?: UnifiedFilter;
}): UnifiedItem[] {
  if (!input.accountId) return [];
  const server: UnifiedItem[] = input.serverPosts
    .filter((post) => post.accountId === input.accountId)
    .map((post) => ({
      source: 'server' as const,
      id: post.id,
      accountId: post.accountId,
      scheduledAt: post.scheduledAt,
      origin: post.origin === 'ai_generated' ? 'ai_generated' as const : post.origin === 'user_authored' || post.origin === 'manual' ? 'user_authored' as const : 'other' as const,
      status: post.status,
      text: post.text,
    }));
  const local: UnifiedItem[] = input.drafts
    .filter((draft) => draft.accountId === input.accountId && draft.state !== 'cancelled')
    .map((draft) => ({ source: 'local_preview' as const, id: draft.id, accountId: draft.accountId, scheduledAt: draft.scheduledAt, origin: draft.origin, draft }));
  const filter = input.filter ?? 'all';
  return [...server, ...local]
    .filter((item) => filter === 'all' || (filter === 'ai' ? item.origin === 'ai_generated' : item.origin === 'user_authored'))
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.id.localeCompare(b.id));
}

/** Pairs closer than the minimum gap (same account). Nothing is dropped or moved here. */
export function detectConflicts(items: UnifiedItem[], minGapMinutes: number = DEFAULT_SPACING.minGapMinutes): ScheduleConflict[] {
  const sorted = [...items].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const conflicts: ScheduleConflict[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    if (previous.accountId !== current.accountId) continue;
    const minutes = (new Date(current.scheduledAt).getTime() - new Date(previous.scheduledAt).getTime()) / MINUTE_MS;
    if (minutes < Math.max(minGapMinutes, 1)) conflicts.push({ firstId: previous.id, secondId: current.id, minutesApart: minutes });
  }
  return conflicts;
}

/**
 * Explicit "resolve conflicts": only flexible local drafts move, in priority order -- AI slots first, then
 * manual random/interval slots; fixed manual and server rows never move. Each moved draft goes to the next
 * free slot inside its own batch's allowed window/days (random and AI) or is reported (interval: the user
 * picked the rhythm, so it is not shifted). Anything that cannot be placed is returned as an issue.
 */
export function resolveConflicts(input: {
  drafts: ScheduleDraft[];
  batches: ScheduleBatch[];
  serverPosts: ServerScheduledPost[];
  now: Date;
  spacing?: SpacingRule;
}): { drafts: ScheduleDraft[]; moved: string[]; issues: PlanIssue[] } {
  const spacing = input.spacing ?? DEFAULT_SPACING;
  const active = input.drafts.filter((draft) => draft.state !== 'cancelled');
  const rank = (draft: ScheduleDraft) => (draft.fixed ? 0 : draft.origin === 'user_authored' ? 1 : 2);
  const ordered = [...active].sort((a, b) => rank(a) - rank(b) || a.scheduledAt.localeCompare(b.scheduledAt));
  const result = new Map(input.drafts.map((draft) => [draft.id, draft]));
  const moved: string[] = [];
  const issues: PlanIssue[] = [];
  const takenByAccount = new Map<string, number[]>();
  const taken = (accountId: string) => {
    if (!takenByAccount.has(accountId)) {
      takenByAccount.set(accountId, input.serverPosts.filter((post) => post.accountId === accountId).map((post) => new Date(post.scheduledAt).getTime()));
    }
    return takenByAccount.get(accountId)!;
  };
  for (const draft of ordered) {
    const slots = taken(draft.accountId);
    const ms = new Date(draft.scheduledAt).getTime();
    if (fits(ms, slots, spacing)) {
      slots.push(ms);
      continue;
    }
    if (draft.fixed || draft.mode === 'manual_interval') {
      issues.push({ code: draft.fixed ? 'FIXED_TIME_CONFLICT' : 'INTERVAL_SLOT_BLOCKED', message: `${formatJst(draft.scheduledAt)} の投稿は他の予定と重なります。日時を変えるか、どちらかを取り消してください。` });
      slots.push(ms);
      continue;
    }
    const batch = input.batches.find((candidate) => candidate.id === draft.batchId);
    const request = batch?.request;
    const window = request && (request.mode === 'manual_random_batch' ? request.window : request.mode === 'ai_flexible' ? request.publishWindow : null);
    const range = request && (request.mode === 'manual_random_batch' || request.mode === 'ai_flexible') ? { from: request.dateFrom, to: request.dateTo } : null;
    const bounds = window ? windowMinutes(window) : null;
    if (!bounds || 'code' in bounds || !range) {
      issues.push({ code: 'RESOLVE_IMPOSSIBLE', message: `${formatJst(draft.scheduledAt)} の投稿を動かせる範囲が分かりません。` });
      continue;
    }
    const weekdays = request?.mode === 'manual_random_batch' ? request.weekdays : undefined;
    const excluded = new Set(request?.mode === 'manual_random_batch' ? request.excludedDates ?? [] : []);
    const dates = datesBetween(range.from, range.to).filter((date) => !excluded.has(date) && (!weekdays?.length || weekdays.includes(jstWeekday(date))));
    const free = candidateSlots(dates, bounds, input.now.getTime()).find((slot) => slot >= ms && fits(slot, slots, spacing))
      ?? candidateSlots(dates, bounds, input.now.getTime()).find((slot) => fits(slot, slots, spacing));
    if (free === undefined) {
      issues.push({ code: 'RESOLVE_IMPOSSIBLE', message: `${formatJst(draft.scheduledAt)} の投稿は、決めた期間と時間帯の中に空きがありません。` });
      continue;
    }
    slots.push(free);
    result.set(draft.id, { ...draft, scheduledAt: new Date(free).toISOString(), state: 'editing' });
    moved.push(draft.id);
  }
  return { drafts: input.drafts.map((draft) => result.get(draft.id)!), moved, issues };
}
