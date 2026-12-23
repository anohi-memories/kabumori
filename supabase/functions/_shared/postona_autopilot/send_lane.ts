import {
  budget, type DbSession, failed, type LaneResult, normalizeOutcome, type Outcome,
  type ThreadsSender, unknownOutcome, type XSender,
} from "./contracts.ts";

export async function sendLane(
  db: DbSession,
  x: XSender,
  threads: ThreadsSender,
  now: () => number = Date.now,
  attemptId: () => string = () => crypto.randomUUID(),
): Promise<LaneResult> {
  const time = budget(now);
  const result = { processed: 0, errors: 0 };
  await db.sendSweep();
  for (const item of await db.due(50)) {
    if (time.remaining() < 30_000) break;
    const attempt = attemptId();
    let start;
    let credential;
    try {
      start = await db.start(item.runId, attempt);
      if (start.code !== "ok" || !start.reservationId || typeof start.body !== "string") continue;
      credential = await db.credential(item.provider, start.reservationId, attempt);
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
    } else if (item.provider === "x") {
      try {
        outcome = normalizeOutcome(await x.send({ body: start.body, accessToken: token }, time.signal()));
      } catch {
        outcome = unknownOutcome();
      }
    } else {
      let publishing = false;
      try {
        const identity = await db.threadsIdentity(id, attempt);
        if (identity.code !== "ok" || !identity.threadsUserId) {
          outcome = failed(identity.code);
        } else {
          const target = { accessToken: token, threadsUserId: identity.threadsUserId };
          const containerId = await threads.create({ ...target, body: start.body }, time.signal());
          const check = time.remaining() < 25_000 ? { code: "LANE_BUDGET_EXHAUSTED" } : await db.publishCheck(id, attempt);
          if (check.code !== "ok" || time.remaining() < 25_000) {
            outcome = failed(check.code === "ok" ? "LANE_BUDGET_EXHAUSTED" : check.code);
          } else {
            publishing = true;
            outcome = normalizeOutcome(await threads.publish({ ...target, containerId }, time.signal()));
          }
        }
      } catch {
        outcome = publishing ? unknownOutcome() : failed("THREADS_PREPUBLISH_FAILED");
      }
    }
    // Initial completion plus at most two repeats of the identical result.
    // Provider send is outside this loop.
    const completion = Object.freeze(outcome);
    let recorded = false;
    for (let call = 0; call < 3; call++) {
      if (call > 0 && time.remaining() < 4_000) break;
      try {
        recorded = (await db.complete(id, attempt, completion)).code === "ok";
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
