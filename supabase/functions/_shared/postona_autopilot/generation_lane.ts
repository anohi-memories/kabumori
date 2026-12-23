import { type Body, budget, type Claim, type DbSession, DeadlineExceeded, type LaneResult, type TextGenerator } from "./contracts.ts";

function validBodies(claim: Claim, bodies: Body[]): boolean {
  return Array.isArray(bodies) && bodies.length === claim.items.length &&
    claim.items.every((item) => bodies.filter((b) =>
      b.provider === item.provider && typeof b.body === "string" && b.body.trim().length > 0 &&
      new TextEncoder().encode(b.body).length <= 16_384
    ).length === 1);
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function generationLane(
  db: DbSession,
  generator: TextGenerator,
  now: () => number = Date.now,
): Promise<LaneResult> {
  const time = budget(now);
  const result = { processed: 0, errors: 0 };
  await time.run(() => db.generationSweep());
  for (let count = 0; count < 20 && time.remaining() >= 30_000; count++) {
    const [claim] = await time.run(() => db.claim(1));
    if (!claim) break;
    if (time.remaining() < 30_000) break;
    let bodies: Body[];
    try {
      bodies = await time.run((signal) => generator.generate(claim, signal), 5_000);
      if (!validBodies(claim, bodies)) throw new Error("GENERATION_FAILED");
    } catch (error) {
      await time.run(() => db.fail(claim.claimId, error instanceof DeadlineExceeded ? "GENERATION_TIMEOUT" : "GENERATION_FAILED"))
        .catch(() => undefined);
      result.errors++;
      continue;
    }
    const frozen = bodies.map(({ provider, body }) => Object.freeze({ provider, body }));
    const retryDeadline = performance.now() + 25_000;
    let saved;
    let lostAnswer = false;
    try {
      while (true) {
        // Preserve time for the terminal attempt. No provider generation
        // occurs inside this loop; uncertain writes replay the same input.
        const remaining = Math.min(retryDeadline - performance.now(), time.remaining());
        const final = remaining <= 7_000;
        try {
          saved = await time.run(() => db.save(claim.claimId, frozen, final), 0, final ? remaining : remaining - 5_000);
          lostAnswer = false;
        } catch {
          if (lostAnswer || final) break;
          lostAnswer = true;
          continue;
        }
        if (saved.code !== "BUSY" || final) break;
        const delay = Math.min(2_000, Math.max(0, remaining - 5_000));
        if (delay > 0) await time.run(() => pause(delay), 0, retryDeadline - performance.now()).catch(() => undefined);
      }
      if (saved?.code === "ok") result.processed++;
      else result.errors++;
    } catch {
      // Unknown commit stays recoverable using the claim and sweep.
      result.errors++;
    }
  }
  return result;
}
