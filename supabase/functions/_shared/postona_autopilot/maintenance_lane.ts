import { budget, type LaneResult } from "./contracts.ts";

export interface MaintenanceDb {
  purgeExpiredEvidence(): Promise<number>;
  sweepGeneration(): Promise<number>;
  sweepSend(): Promise<number>;
}

const BATCH_SIZE = 100;
const MAX_BATCHES = 20;
const STEP_MS = 10_000;

/** Bounded maintenance even while generation and sending are disabled. */
export async function maintenanceLane(db: MaintenanceDb, now: () => number = Date.now): Promise<LaneResult> {
  const time = budget(now);
  const result = { processed: 0, errors: 0 };
  function addCount(count: number, max = Number.MAX_SAFE_INTEGER) {
    if (!Number.isSafeInteger(count) || count < 0 || count > max || !Number.isSafeInteger(result.processed + count)) {
      throw new Error("AUTOPILOT_MAINTENANCE_COUNT_INVALID");
    }
    result.processed += count;
  }

  try {
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      // Reserve time for both independent sweeps, even if purge is slow.
      const removed = await time.run(() => db.purgeExpiredEvidence(), 2 * STEP_MS, STEP_MS);
      addCount(removed, BATCH_SIZE);
      if (removed < BATCH_SIZE) break;
      // A full final batch may leave more work. Surface that possibility.
      if (batch === MAX_BATCHES - 1) result.errors++;
    }
  } catch {
    result.errors++;
  }
  for (const [sweep, reserve] of [
    [() => db.sweepGeneration(), STEP_MS],
    [() => db.sweepSend(), 0],
  ] as const) {
    try {
      addCount(await time.run(sweep, reserve, STEP_MS));
    } catch {
      result.errors++;
    }
  }
  return result;
}
