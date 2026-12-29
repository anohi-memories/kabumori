import assert from "node:assert/strict";
import { createDbSession } from "./db.ts";
import { maintenanceLane, type MaintenanceDb } from "./maintenance_lane.ts";
import {
  createMaintenanceHandler, POSTONA_AUTOPILOT_GENERATION_JOB_ENABLED, POSTONA_AUTOPILOT_X_SEND_ENABLED,
  POSTONA_AUTOPILOT_MAINTENANCE_ENABLED, WORKER_SECRET_HEADER, WORKER_SECRET_NAME,
} from "./worker_http.ts";
import { handler } from "../../postona-autopilot-maintenance/index.ts";

const syntheticSecret = "synthetic-maintenance-header-for-tests-only";
const request = (secret?: string, method = "POST") => new Request("https://local.invalid", {
  method, headers: secret === undefined ? {} : { [WORKER_SECRET_HEADER]: secret },
});
const env = {get(name: string) { assert.equal(name, WORKER_SECRET_NAME); return syntheticSecret; }};
const fixture = (): MaintenanceDb => ({
  purgeExpiredEvidence: () => Promise.resolve(0),
  sweepGeneration: () => Promise.resolve(0),
  sweepSend: () => Promise.resolve(0),
  recoverGenerationLedger: () => Promise.resolve(0),
});

Deno.test("maintenance is independently disabled without touching env or DB", async () => {
  assert.equal(POSTONA_AUTOPILOT_MAINTENANCE_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_GENERATION_JOB_ENABLED, false);
  assert.equal(POSTONA_AUTOPILOT_X_SEND_ENABLED, false);
  assert.equal((await handler(request(syntheticSecret))).status, 503);
  let envReads = 0, dbCalls = 0;
  const disabled = createMaintenanceHandler({get() { envReads++; return syntheticSecret; }}, {
    db() { dbCalls++; return fixture(); },
  });
  assert.equal((await disabled(request(syntheticSecret))).status, 503);
  assert.deepEqual([envReads, dbCalls], [0, 0]);
});

Deno.test("enabled maintenance authenticates first and returns counts only with other gates false", async () => {
  let dbCalls = 0, left = 250, batches = 0, generation = 0, send = 0;
  const maintenance = createMaintenanceHandler(env, {db() {
    dbCalls++;
    return {
      async purgeExpiredEvidence() { batches++; const n = Math.min(100, left); left -= n; return n; },
      async sweepGeneration() { generation++; return 2; },
      async sweepSend() { send++; return 3; },
      async recoverGenerationLedger() { return 4; },
    };
  }}, true);
  for (const secret of [undefined, "wrong", syntheticSecret + "x"]) {
    assert.equal((await maintenance(request(secret))).status, 401);
  }
  assert.equal((await maintenance(request(syntheticSecret, "GET"))).status, 405);
  assert.equal(dbCalls, 0);
  const response = await maintenance(request(syntheticSecret));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {processed:259, errors:0});
  assert.deepEqual([left, batches, generation, send, dbCalls], [0,3,1,1,1]);
});

Deno.test("enabled maintenance without explicit DB fails closed", async () => {
  assert.equal((await createMaintenanceHandler(env, undefined, true)(request(syntheticSecret))).status, 503);
});

Deno.test("full 20 batches remain bounded, potential backlog is observable", async () => {
  let left = 2001, batches = 0;
  const outcome = await maintenanceLane({...fixture(), async purgeExpiredEvidence() {
    batches++;
    const n = Math.min(100, left); left -= n; return n;
  }});
  assert.equal(batches,20);
  assert.equal(left,1);
  assert.deepEqual(outcome,{processed:2000,errors:1});
});

for (const task of ["purgeExpiredEvidence", "sweepGeneration", "sweepSend", "recoverGenerationLedger"] as const) {
  Deno.test(`maintenance continues after ${task} failure without exposing details`, async () => {
    const calls: string[] = [];
    const step = (name: typeof task, n: number) => async () => {
      calls.push(name);
      if (name === task) throw new Error(syntheticSecret);
      return n;
    };
    const response = await createMaintenanceHandler(env, {db: () => ({
      purgeExpiredEvidence: step("purgeExpiredEvidence", 3),
      sweepGeneration: step("sweepGeneration", 2),
      sweepSend: step("sweepSend", 1),
      recoverGenerationLedger: step("recoverGenerationLedger", 4),
    })}, true)(request(syntheticSecret));
    const expected = 10 - {purgeExpiredEvidence: 3, sweepGeneration: 2, sweepSend: 1, recoverGenerationLedger: 4}[task];
    assert.deepEqual(await response.json(),{processed:expected,errors:1});
    assert.deepEqual(calls,["purgeExpiredEvidence","sweepGeneration","sweepSend","recoverGenerationLedger"]);
  });
}

Deno.test("bad counts do not disappear into success or leak arbitrary response fields", async () => {
  for (const count of [-1, 101, NaN, 0.5, {secret:syntheticSecret}]) {
    assert.deepEqual(await maintenanceLane({...fixture(),purgeExpiredEvidence:()=>Promise.resolve(count as number)}),
      {processed:0,errors:1});
  }
});

Deno.test("deadline during purge reserves separate sweep time", async () => {
  let now = 0, batches = 0, sweeps = 0;
  const result = await maintenanceLane({
    async purgeExpiredEvidence() { batches++; now = 16_000; return 100; },
    async sweepGeneration() { sweeps++; return 1; },
    async sweepSend() { sweeps++; return 2; },
    async recoverGenerationLedger() { sweeps++; return 4; },
  }, () => now);
  // Purge is no longer allowed to begin when the 30-second maintenance reserve is reached.
  assert.deepEqual([batches,sweeps],[1,3]);
  assert.deepEqual(result,{processed:107,errors:1});
});

Deno.test("ledger recovery stops after five full batches and signals remaining work", async () => {
  let batches = 0;
  const outcome = await maintenanceLane({...fixture(), async recoverGenerationLedger() {
    batches++;
    return 100;
  }});
  assert.equal(batches, 5);
  assert.deepEqual(outcome, {processed: 500, errors: 1});
});

Deno.test("ledger recovery continues only after a full batch", async () => {
  const results = [100, 12];
  const outcome = await maintenanceLane({...fixture(), async recoverGenerationLedger() {
    return results.shift()!;
  }});
  assert.equal(results.length, 0);
  assert.deepEqual(outcome, {processed: 112, errors: 0});
});

Deno.test("DB recovery uses only the fixed daily RPC and rejects BUSY or invalid counts", async () => {
  let response: unknown;
  const sql: string[] = [];
  const db = createDbSession({
    daily: async () => ({
      client: {
        queryArray: async ({text}) => {
          sql.push(text);
          return {rows: text.includes("generation_ledger_recover_v2") ? [[JSON.stringify(response)]] : []};
        },
      },
      release: async () => {},
    }),
    worker: async () => { throw new Error("wrong connection"); },
  });
  response = {code: "ok", released: 7, unknown: 3};
  assert.equal(await db.maintenance.recoverGenerationLedger(), 10);
  assert.deepEqual(sql, [
    "BEGIN ISOLATION LEVEL READ COMMITTED",
    "SET LOCAL ROLE postona_ai_daily_runner",
    "SET LOCAL statement_timeout = '3s'",
    "SELECT postona_ai.generation_ledger_recover_v2(100)::text",
    "COMMIT",
  ]);

  response = {code: "BUSY", released: 0, unknown: 0};
  await assert.rejects(db.maintenance.recoverGenerationLedger(), {message: "AUTOPILOT_DB_REFUSED"});
  for (const [released, unknown] of [[90, 11], [-1, 0], [1.5, 2], [7, "3"]]) {
    response = {code: "ok", released, unknown};
    await assert.rejects(db.maintenance.recoverGenerationLedger(), {message: "AUTOPILOT_DB_ANSWER"});
  }
});
