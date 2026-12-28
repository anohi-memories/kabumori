// SQL 21: real request handling, synthetic actor and fake X, no provider network.
import { type Person, runManual } from "../../m8/x-manual/probe.ts";

await runManual("21", async (ports) => {
  const { connect, post, plan, dispatch, scalar, query, userConnect, uid, fixture, assertCase, calls, reject } =
    ports;
  // B7-: same application and database as the SQL20 probe, with deterministic providers.
  const proof = fixture;
  const dayView = async (p: Person) => {
    const db = await connect("h3_m2_person")();
    try {
      await db.client.queryArray({
        text: "SELECT set_config('request.jwt.claims',$1,false)",
        args: [
          JSON.stringify({ sub: p.user, role: "authenticated", session_id: p.session, is_anonymous: false }),
        ],
      });
      const out = await db.client.queryArray({
        text: "SELECT postona_ai.ai_overview_v2($1)::text",
        args: [p.brand],
      });
      return JSON.parse(String(out.rows[0][0]));
    } finally {
      await db.release();
    }
  };
  const wKey = crypto.randomUUID();
  const initialSends = calls();
  const rejected = await post(proof, wKey, false, userConnect, true);
  const missing = await plan(proof);
  await dispatch(true);
  const replay = await post(proof, wKey);
  await dispatch();
  assertCase(
    calls() === initialSends && rejected.status === replay.status && rejected.code === replay.code &&
      rejected.status === "failed",
    "B7-idempotent-no-send",
  );
  assertCase(
    await scalar(
      "SELECT count(*)::int FROM postona_x_resv.reservations r join postona_ai.x_daily_quota_v2 q on r.id=q.reservation_id and r.user_id=q.user_id WHERE r.user_id=$1 AND r.status='failed' AND q.released_at IS NOT NULL AND q.release_reason='X_CREDENTIALS_UNAVAILABLE' AND r.outcome_code=q.release_reason",
      [proof.user],
    ) === 2,
    "B7-manual-two-tombstones",
  );
  assertCase(
    await scalar("select status='failed' from postona_x_resv.reservations where id=$1", [missing]) === true,
    "B7-guarded-no-reclaim",
  );
  assertCase((await dayView(proof)).xToday.used === 0, "B7-ui-empty");
  for (const code of [400, 401, 403, 429]) {
    reject(code);
    await post(proof);
    await plan(proof);
    await dispatch();
    reject(0);
    const z = await scalar(
      "select count(*)::int from postona_x_resv.reservations r join postona_ai.x_daily_quota_v2 q on r.id=q.reservation_id where r.user_id=$1 and r.outcome_code=$2 and q.released_at is null",
      [proof.user, "X_REJECTED_" + code],
    );
    assertCase(z === 2, "B7-charged-" + code);
    await query(
      "UPDATE postona_ai.x_daily_quota_v2 SET jst_date=jst_date-1,claimed_at=claimed_at-interval '1 day' WHERE user_id=$1 AND released_at is null",
      [proof.user],
    );
  }
  assertCase(calls() === initialSends + 8, "B7-refused-calls");
  await query("UPDATE postona_x_resv.reservations SET status='expired' WHERE id=$1 AND status='planned'", [
    missing,
  ]);
});
