import assert from "node:assert/strict";
import test from "node:test";
import {
  createGenerationContextReader,
  parseGenerationContext,
} from "./generation_context_db.ts";
import type { PgQueryClient } from "../postona_reservations/postgres_db.ts";

const id = "00000000-0000-4000-8000-000000000100";
const signal = () => new AbortController().signal;
function fixture(rows: unknown[][], failure?: string) {
  const queries: Parameters<PgQueryClient["queryArray"]>[0][] = [];
  let releases = 0;
  const reader = createGenerationContextReader(() =>
    Promise.resolve({
      client: {
        queryArray(query) {
          queries.push(query);
          if (query.text.startsWith(failure ?? "NEVER")) {
            return Promise.reject(new Error("LEAK-THEME LEAK-KEY"));
          }
          return Promise.resolve({
            rows: query.text.startsWith("SELECT") ? rows : [],
          });
        },
      },
      release() {
        releases++;
        return Promise.resolve();
      },
    })
  );
  return { reader, queries, releases: () => releases };
}
test("context adapter uses daily runner read-only transaction and bound UUID only", async () => {
  const f = fixture([['{"x":["past"],"threads":[]}']]);
  assert.deepEqual(await f.reader.read(id, signal()), {
    x: ["past"],
    threads: [],
  });
  assert.deepEqual(f.queries, [
    { text: "BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY" },
    { text: "SET LOCAL ROLE postona_ai_daily_runner" },
    { text: "SET LOCAL statement_timeout = '3s'" },
    {
      text: "SELECT postona_ai.generation_context_v2($1::uuid)::text",
      args: [id],
    },
    { text: "COMMIT" },
  ]);
  assert.equal(f.releases(), 1);
});
test("SQL null preserved, extra keys/malformed rows rejected, rollback/release", async () => {
  const f = fixture([[null]]);
  assert.equal(await f.reader.read(id, signal()), null);
  for (
    const rows of [
      [],
      [["{}"]],
      [["{bad json"]],
      [['{"x":[],"userId":"LEAK"}']],
      [[true]],
      [[null, null]],
    ]
  ) {
    const failed = fixture(rows);
    await assert.rejects(failed.reader.read(id, signal()), {
      message: "GENERATION_CONTEXT_UNAVAILABLE",
    });
    assert.equal(failed.queries.at(-1)?.text, "ROLLBACK");
    assert.equal(failed.releases(), 1);
  }
});
test("query or lost commit fails closed; invalid UUID and pre-abort use no connection", async () => {
  for (const failure of ["SELECT", "COMMIT"]) {
    const f = fixture([['{"x":[]}']], failure);
    await assert.rejects(f.reader.read(id, signal()), {
      message: "GENERATION_CONTEXT_UNAVAILABLE",
    });
    assert.equal(f.queries.at(-1)?.text, "ROLLBACK");
    assert.equal(f.releases(), 1);
  }
  const f = fixture([[null]]);
  await assert.rejects(f.reader.read("invalid", signal()), {
    message: "GENERATION_CONTEXT_UNAVAILABLE",
  });
  await assert.rejects(f.reader.read(id, AbortSignal.abort()), {
    message: "GENERATION_CONTEXT_UNAVAILABLE",
  });
  assert.equal(f.queries.length, 0);
});
test("context shape array cap, blank body, unexpected key", () => {
  for (
    const input of [{ x: Array(11).fill("a") }, { x: [" "] }, { x: [1] }, {
      x: [],
      account: [],
    }, []]
  ) {
    assert.throws(() => parseGenerationContext(input), {
      message: "GENERATION_CONTEXT_UNAVAILABLE",
    });
  }
});
