import { ThreadsPreparationError } from "./threads_sender.ts";
import {
  budget, type DbSession, failed, type LaneResult, normalizeOutcome, type Outcome,
  type ThreadsSender, unknownOutcome, type XSender,
} from "./contracts.ts";

export async function sendLane(
  db: DbSession,
  x: XSender | undefined,
  threads: ThreadsSender | undefined,
  now: () => number = Date.now,
  attemptId: () => string = () => crypto.randomUUID(),
): Promise<LaneResult> {
  const time = budget(now);
  const result = { processed: 0, errors: 0 };
  if (!x && !threads) return result;
  // Both cleanup RPCs are global. In single-provider mode leave them to maintenance.
  if (x && threads) {
    await time.run(() => db.sendSweep());
    await time.run(() => db.purgeUnconfirmed(), 30_000, 3_000).catch(() => undefined);
  }
  // The current RPC caps the *combined* window at 50. Never consume disabled
  // rows to advance it. A provider-scoped query is required before rollout.
  for (const item of await time.run(() => db.due(50))) {
    if (time.remaining() < 30_000) break;
    const sender = item.provider === "x" && x
      ? { provider: "x" as const, port: x }
      : item.provider === "threads" && threads
      ? { provider: "threads" as const, port: threads }
      : undefined;
    if (!sender) continue;
    const attempt = attemptId();
    let start;
    let credential;
    try {
      start = await time.run(() => db.start(item.runId, attempt));
      if (start.code !== "ok" || !start.reservationId || typeof start.body !== "string") continue;
      const reservationId = start.reservationId;
      credential = await time.run(() => db.credential(item.provider, reservationId, attempt));
      if (credential.code !== "ok" || !credential.accessToken) continue;
    } catch {
      // A lost start/credential answer is not authority to send or retry.
      result.errors++;
      continue;
    }
    const id = start.reservationId;
    const token = credential.accessToken;
    let outcome: Outcome;
    if (time.remaining() < 25_000) {
      outcome = failed("LANE_BUDGET_EXHAUSTED");
    } else if (sender.provider === "x") {
      try {
        outcome = normalizeOutcome(await time.run((signal) => sender.port.send({ body: start.body!, accessToken: token }, signal), 5_000));
      } catch {
        outcome = unknownOutcome();
      }
    } else {
      let publishing = false;
      try {
        const identity = await time.run(() => db.threadsIdentity(id, attempt), 5_000);
        if (identity.code !== "ok" || !identity.threadsUserId) {
          outcome = failed(identity.code);
        } else {
          const target = { accessToken: token, threadsUserId: identity.threadsUserId };
          const containerId = await time.run((signal) => sender.port.create({ ...target, body: start.body! }, signal), 5_000);
          const check = time.remaining() < 25_000 ? { code: "LANE_BUDGET_EXHAUSTED" } : await time.run(() => db.publishCheck(id, attempt), 5_000);
          if (check.code !== "ok" || time.remaining() < 25_000) {
            outcome = failed(check.code === "ok" ? "LANE_BUDGET_EXHAUSTED" : check.code);
          } else {
            publishing = true;
            outcome = normalizeOutcome(await time.run((signal) => sender.port.publish({ ...target, containerId }, signal), 5_000));
          }
        }
      } catch (error) {
        // The provider may report an already-published container before our own publish.
        outcome = publishing || (error instanceof ThreadsPreparationError && error.code === "THREADS_CONTAINER_ALREADY_PUBLISHED")
          ? unknownOutcome() : failed("THREADS_PREPUBLISH_FAILED");
      }
    }
    // Initial completion plus at most two repeats of the identical result.
    // Provider send is outside this loop.
    const completion = Object.freeze(outcome);
    let recorded = false;
    for (let call = 0; call < 3; call++) {
      if (call > 0 && time.remaining() < 4_000) break;
      try {
        recorded = (await time.run(() => db.complete(id, attempt, completion))).code === "ok";
        break;
      } catch {
        // An unobserved commit may already exist.
      }
    }
    if (recorded) result.processed++;
    else result.errors++;
  }
  return result;
}
