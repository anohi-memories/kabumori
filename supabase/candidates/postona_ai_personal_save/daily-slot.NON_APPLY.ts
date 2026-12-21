// Logical planning only. No generation, reservation, or publication authority.
import type { DateWindowBand } from "../../../apps/social-mobile/src/domain/reservation-flow.ts";
import {
  DEFAULT_SPACING,
  parseClock,
  SCHEDULE_TIME_ZONE,
} from "../../../apps/social-mobile/src/domain/schedule-planner.ts";
import { canonicalJstToUtcMs } from "../postona_ai_autopilot_offline/auto-off-writer.NON_APPLY.ts";

type JstPublishBand = Readonly<
  DateWindowBand & { timeZone: typeof SCHEDULE_TIME_ZONE }
>;

type DailySlot =
  | Readonly<{
    status: "logical_slot";
    slotId: string;
    jstDate: string;
    opensAt: string;
    closesBefore: string;
  }>
  | Readonly<{ status: "expired"; slotId: string; jstDate: string }>
  | Readonly<{ status: "invalid_input" | "outside_band" }>;

type OccupiedSlots = readonly Readonly<{ scheduledAt: string }>[];
const minGapMs = DEFAULT_SPACING.minGapMinutes * 60_000;
const conflicts = (left: number, right: number) =>
  Math.abs(left - right) < minGapMs;

export function dailySlotIsFree(
  scheduledAt: string,
  occupied: OccupiedSlots,
): boolean {
  const due = Date.parse(scheduledAt);
  return Number.isFinite(due) && occupied.every((slot) => {
    const other = Date.parse(slot.scheduledAt);
    return Number.isFinite(other) && !conflicts(due, other);
  });
}

/** Count the earliest feasible placements. Neither cap nor reserve occurrences. */
export function estimateDailyBandSlots(
  jstDate: string,
  band: JstPublishBand,
  nowMs: number,
  expiresAtMs: number,
  occupied: OccupiedSlots,
): number | null {
  const slot = planDailySlot(jstDate, band, nowMs);
  if (
    slot.status === "invalid_input" || slot.status === "outside_band" ||
    !Number.isSafeInteger(expiresAtMs)
  ) return null;

  const taken = occupied.map(({ scheduledAt }) => Date.parse(scheduledAt));
  if (
    taken.some((at, i) =>
      !Number.isFinite(at) ||
      new Date(at).toISOString() !== occupied[i].scheduledAt
    )
  ) return null;
  if (slot.status !== "logical_slot") return 0;

  const until = Math.min(Date.parse(slot.closesBefore), expiresAtMs);
  let count = 0;
  let at = Math.max(Date.parse(slot.opensAt), nowMs);
  while (at < until) {
    const blocker = taken.find((due) => conflicts(at, due));
    if (blocker !== undefined) {
      // Every instant up to this boundary still conflicts with this row.
      at = blocker + minGapMs;
      continue;
    }
    count++;
    at += minGapMs;
  }
  return count;
}

function canonicalClock(value: string, allowEndOfDay = false) {
  return typeof value === "string" && value === value.trim()
    ? parseClock(value, allowEndOfDay)
    : null;
}

/** The ID is a day key within one caller scope. It confers no posting permission. */
export function planDailySlot(
  jstDate: string,
  band: JstPublishBand,
  nowMs: number,
): DailySlot {
  if (band?.timeZone !== SCHEDULE_TIME_ZONE || !Number.isSafeInteger(nowMs)) {
    return { status: "invalid_input" };
  }
  const day = canonicalJstToUtcMs(jstDate, 0);
  const first = canonicalJstToUtcMs(band.date_from, 0);
  const last = canonicalJstToUtcMs(band.date_to, 0);
  const start = canonicalClock(band.window_start);
  const end = canonicalClock(band.window_end, true);
  if (
    day === null || first === null || last === null || first > last ||
    start === null || end === null || start >= end
  ) return { status: "invalid_input" };
  if (day < first || day > last) return { status: "outside_band" };

  const slotId = "jst-day:" + jstDate;
  const closesMs = day + end * 60_000;
  if (nowMs >= closesMs) return { status: "expired", slotId, jstDate };
  return {
    status: "logical_slot",
    slotId,
    jstDate,
    opensAt: new Date(day + start * 60_000).toISOString(),
    closesBefore: new Date(closesMs).toISOString(),
  };
}
