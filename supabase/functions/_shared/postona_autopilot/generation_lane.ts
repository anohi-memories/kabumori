import { type Body, budget, type Claim, type DbSession, type LaneResult, type TextGenerator } from "./contracts.ts";

function validBodies(claim: Claim, bodies: Body[]): boolean {
  return Array.isArray(bodies) && bodies.length === claim.items.length &&
    claim.items.every((item) => bodies.filter((b) =>
      b.provider === item.provider && typeof b.body === "string" && b.body.trim().length > 0 &&
      new TextEncoder().encode(b.body).length <= 16_384
    ).length === 1);
}

export async function generationLane(
  db: DbSession,
  generator: TextGenerator,
  now: () => number = Date.now,
): Promise<LaneResult> {
  const time = budget(now);
  const result = { processed: 0, errors: 0 };
  await db.generationSweep();
  // A claim is for one slot. Claim only as many as can be started.
  for (let count = 0; count < 20 && time.remaining() >= 30_000; count++) {
    const [claim] = await db.claim(1);
    if (!claim) break;
    if (time.remaining() < 30_000) break; // sweep will close an unused claim
    let bodies: Body[];
    try {
      bodies = await generator.generate(claim, time.signal());
      if (!validBodies(claim, bodies)) throw new Error("GENERATION_FAILED");
    } catch {
      await db.fail(claim.claimId, "GENERATION_FAILED").catch(() => undefined);
      result.errors++;
      continue;
    }
    // Reuse the exact snapshot and body; never call AI again. The stored
    // receipt supplies the answer if the first save committed.
    const frozen = bodies.map(({ provider, body }) => Object.freeze({ provider, body }));
    try {
      let saved;
      try {
        saved = await db.save(claim.claimId, frozen);
      } catch {
        if (time.remaining() < 4_000) throw new Error("SAVE_OUTCOME_UNKNOWN");
        saved = await db.save(claim.claimId, frozen);
      }
      if (saved.code === "ok") result.processed++;
      else result.errors++;
    } catch {
      // Neither mark an uncertain commit failed nor generate again.
      result.errors++;
    }
  }
  return result;
}
