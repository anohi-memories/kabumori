import type { LaneResult } from "./contracts.ts";

export type Lanes = {
  generation: () => Promise<LaneResult>;
  refresh: () => Promise<LaneResult>;
  send: () => Promise<LaneResult>;
};
export type LaneName = keyof Lanes;
export type TickResult = LaneResult & { ok: boolean };

// Independent entry points. A refusal in one lane cannot abort another.
export async function tickLane(lanes: Lanes, name: LaneName): Promise<TickResult> {
  try {
    return { ok: true, ...await lanes[name]() };
  } catch {
    return { ok: false, processed: 0, errors: 1 };
  }
}
export function tick(lanes: Lanes): Promise<TickResult[]> {
  return Promise.all([tickLane(lanes, "generation"), tickLane(lanes, "refresh"), tickLane(lanes, "send")]);
}
