import assert from "node:assert/strict";

const entrypoints = {
  generate: () => import("../../postona-autopilot-generate/index.ts"),
  send: () => import("../../postona-autopilot-send/index.ts"),
  "x-refresh": () => import("../../postona-autopilot-x-refresh/index.ts"),
  "threads-refresh": () =>
    import("../../postona-autopilot-threads-refresh/index.ts"),
  maintenance: () => import("../../postona-autopilot-maintenance/index.ts"),
};

Deno.test("five shipped entries refuse while disabled without environment, DB, fetch or listener", async () => {
  const calls: string[] = [];
  const forbidden = (name: string) => () => {
    calls.push(name);
    throw new Error("unexpected runtime access");
  };
  const targets = [
    [Deno.env, "get"],
    [Deno, "connect"],
    [Deno, "connectTls"],
    [Deno, "serve"],
    [globalThis, "fetch"],
  ] as const;
  const original = targets.map(([object, key]) =>
    Object.getOwnPropertyDescriptor(object, key)!
  );
  try {
    for (const [object, key] of targets) {
      Object.defineProperty(object, key, { value: forbidden(key) });
    }
    for (const [lane, load] of Object.entries(entrypoints)) {
      const { handler } = await load();
      const response = await handler(
        new Request("https://entry.invalid", { method: "POST" }),
      );
      assert.equal(response.status, 503, lane);
      assert.deepEqual(
        await response.json(),
        { processed: 0, errors: 1 },
        lane,
      );
    }
  } finally {
    targets.forEach(([object, key], index) =>
      Object.defineProperty(object, key, original[index])
    );
  }
  assert.deepEqual(calls, []);
});

const localImports =
  /^\s*(?:import\s*["']([^"']+)["']|(?:import|export)\s+(?:(?:type\s+)?\{[^}]*\}|[^\n;{}]*?(?:\{[^}]*\})?)\s+from\s*["']([^"']+)["'])/gmu;
const AI = /\/_shared\/(ai_provider|ai_gateway|ai_consumer_bridge)\//u;

/** Follow local static imports and re-exports, including type imports. */
async function reachableAi(entry: URL): Promise<string[]> {
  const visited = new Set<string>();
  const sharedAi = new Set<string>();
  const todo = [entry];
  while (todo.length > 0) {
    const file = todo.pop()!;
    if (visited.has(file.href)) continue;
    visited.add(file.href);
    const ai = AI.exec(file.pathname);
    if (ai) {
      sharedAi.add(ai[1]);
      continue;
    }
    const source = await Deno.readTextFile(file);
    const literalImports = /\bimport\s*\(\s*(["'])([^"']+)\1\s*\)/gu;
    assert.doesNotMatch(
      source.replace(literalImports, ""),
      /\bimport\s*\(/u,
      file.pathname,
    );
    const imports = [
      ...Array.from(
        source.matchAll(localImports),
        ([, sideEffect, specifier]) => sideEffect ?? specifier,
      ),
      ...Array.from(
        source.matchAll(literalImports),
        ([, , specifier]) => specifier,
      ),
    ];
    for (const target of imports) {
      if (target.startsWith(".")) todo.push(new URL(target, file));
    }
  }
  return [...sharedAi].sort();
}

Deno.test("only the generation entry reaches common AI through its local dependency graph", async () => {
  for (const lane of Object.keys(entrypoints)) {
    const entry = new URL(
      `../../postona-autopilot-${lane}/index.ts`,
      import.meta.url,
    );
    assert.deepEqual(
      await reachableAi(entry),
      lane === "generate" ? ["ai_gateway", "ai_provider"] : [],
      lane,
    );
  }
});
