import assert from "node:assert/strict";
import test from "node:test";
import type { PgConnect } from "../_shared/postona_reservations/postgres_db.ts";
import { createMaintenanceHandler, HEADER, KEY, URL_KEY } from "./http.ts";
import { handler } from "./index.ts";

const secret = "test-only".repeat(5);
const settings = {
  get: (name: string) =>
    name === KEY ? secret : name === URL_KEY ? "fixture" : undefined,
};
function post(key = secret, method = "POST") {
  return new Request("https://example.invalid/?limit=987", {
    method,
    headers: { [HEADER]: key },
  });
}

test("closed entry, method, setup and authentication never load a driver", async () => {
  let loads = 0;
  const fail = () => {
    loads++;
    throw new Error("unexpected driver");
  };
  for (
    const [call, request, status] of [
      [handler, post(), 503],
      [createMaintenanceHandler(settings, fail), post(), 503],
      [
        createMaintenanceHandler(settings, fail, true),
        post(secret, "GET"),
        405,
      ],
      [createMaintenanceHandler(settings, fail, true), post("wrong"), 401],
      [createMaintenanceHandler(settings, fail, true), post(""), 401],
      [
        createMaintenanceHandler({ get: () => undefined }, fail, true),
        post(),
        503,
      ],
      [
        createMaintenanceHandler({ get: () => "short" }, fail, true),
        post("short"),
        503,
      ],
      [
        createMaintenanceHandler(
          { get: (k) => k === KEY ? secret : undefined },
          fail,
          true,
        ),
        post(),
        503,
      ],
    ] as const
  ) {
    const result = await call(request);
    assert.equal(result.status, status);
    assert.deepEqual(await result.json(), {});
  }
  assert.equal(loads, 0);
});

function fixture(...results: (unknown[][] | Error)[]) {
  const traces: string[][] = [];
  let releases = 0;
  const connect: PgConnect = () => {
    const trace: string[] = [];
    const rows = results[traces.length];
    traces.push(trace);
    return Promise.resolve({
      client: {
        queryArray: ({ text }) => {
          trace.push(text);
          if (!text.startsWith("SELECT ")) return Promise.resolve({ rows: [] });
          if (rows instanceof Error) return Promise.reject(rows);
          return Promise.resolve({ rows });
        },
      },
      release: () => {
        releases++;
        return Promise.resolve();
      },
    });
  };
  const call = createMaintenanceHandler(settings, () => connect, true);
  return async (status: number, expected: object) => {
    const res = await call(post());
    assert.equal(res.status, status);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), expected);
    assert.equal(releases, 3);
    assert.equal(traces.length, 3);
    for (const trace of traces) {
      assert.match(trace[0], /^BEGIN/);
      assert.equal(trace[1], "SET LOCAL ROLE postona_meta_maintenance");
      assert.equal(trace.filter((s) => s.startsWith("SELECT ")).length, 1);
    }
    return traces;
  };
}

const finished = { completed: 50, pending: 0, failed: 0 };
const empty = { unresolved: 0, oldest: null };
test("fixed bounds, dedicated role, three commits and no request overrides", async () => {
  const traces = await fixture([[50, 0, 0]], [[500]], [["0", null]])(200, {
    ...finished,
    purged: 500,
    ...empty,
  });
  for (
    const [i, op] of ["retry_pending(50)", "purge(500)", "pending_summary()"]
      .entries()
  ) {
    assert.ok(
      traces[i].some((statement) => statement.includes("postona_meta." + op)),
    );
    assert.equal(traces[i].at(-1), "COMMIT");
  }
});
test("row failure is visible after commit; pending alone is not a failure", async () => {
  const date = new Date("2026-10-01T00:00:00Z");
  for (const failed of [0, 1]) {
    const retry = { completed: 1, pending: 2, failed };
    const traces = await fixture([[1, 2, failed]], [[0]], [[
      String(2 + failed),
      date,
    ]])(
      failed ? 503 : 200,
      {
        ...retry,
        purged: 0,
        unresolved: 2 + failed,
        oldest: date.toISOString(),
      },
    );
    assert.equal(traces[0].at(-1), "COMMIT");
  }
});
test("one unavailable transaction never exposes an exception or repeats the other", async () => {
  const failure = new Error("fixture-only:" + secret);
  for (let i = 0; i < 3; i++) {
    const data: (unknown[][] | Error)[] = [[[50, 0, 0]], [[500]], [[
      "0",
      null,
    ]]];
    data[i] = failure;
    const traces = await fixture(...data)(503, {
      ...i === 0 ? {} : finished,
      ...i === 1 ? {} : { purged: 500 },
      ...i === 2 ? {} : empty,
    });
    assert.deepEqual(
      traces.map((t) => t.at(-1)),
      [0, 1, 2].map((n) => n === i ? "ROLLBACK" : "COMMIT"),
    );
  }
});
test("reject ambiguous, invalid or extra fields before commit", async () => {
  for (
    const row of [[51, 0, 0], [20, 30, 1], [0, -1, 0], [0, 0, 0, "private"], [
      0,
      null,
      0,
    ], ["0", 0, 0]]
  ) {
    await fixture([row], [[500]], [["0", null]])(503, {
      purged: 500,
      ...empty,
    });
  }
  await fixture([], [[501]], [[1, null]])(503, {});
  await fixture([[1, 0, 0], [1, 0, 0]], [[1, "private"]], [[0, new Date()]])(
    503,
    {},
  );
});
test("unavailable DB returns no receipts or error details", async () => {
  const call = createMaintenanceHandler(
    settings,
    () => () => Promise.reject(new Error("fixture-only:" + secret)),
    true,
  );
  const res = await call(post());
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), {});
});

test("cancellation stops before database access", async () => {
  const controller = new AbortController();
  const request = new Request(post(), { signal: controller.signal });
  let calls = 0;
  const guarded = createMaintenanceHandler(settings, () => {
    calls++;
    throw new Error("fixture only");
  }, true);
  controller.abort();
  const result = await guarded(request);
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), {});
  assert.equal(calls, 0);
});
