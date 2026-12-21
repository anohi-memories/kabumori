// QA-only extract from T3 tree 2e85793bc4d7f8dc8d4d5d67cc1cf4458ce04664 (fixed bodies).
import { jstToUtcMs, parseClock, SCHEDULE_TIME_ZONE } from '../../src/domain/schedule-planner.ts';

type DateWindowBand = { date_from: string; date_to: string; window_start: string; window_end: string };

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

export function canonicalJstToUtcMs(date: string, minutes: number) {
  return typeof date === "string" && date === date.trim()
    ? jstToUtcMs(date, minutes)
    : null;
}

function canonicalClock(value: string, allowEndOfDay = false) {
  return typeof value === "string" && value === value.trim()
    ? parseClock(value, allowEndOfDay)
    : null;
}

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

export function permitsPersonalDailyStartTime(
  observedMs: number,
  notBeforeMs: number,
  closesBeforeMs: number,
): boolean {
  return Number.isSafeInteger(observedMs) &&
    observedMs >= notBeforeMs && observedMs < closesBeforeMs;
}
