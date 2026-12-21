// Connector only for the A09 isolated mock runner. Neither import nor
// preflight opens a connection, and the native build has no adopted pins.
import type { IsolatedPg17MockStart } from "./personal-daily-pg17-mock-start.NON_APPLY.ts";

const socketDirectory = "/private/tmp/postona-pg17-native.GWd7BltG/A/socket";
const port = 56471;
const begin = "BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE";
const probe = "SELECT pg_catalog.pg_backend_pid(), " +
  "pg_catalog.pg_current_xact_id()::text, pg_catalog.inet_server_addr(), " +
  "ctl.system_identifier::text FROM pg_catalog.pg_control_system() AS ctl";
const start =
  "SELECT private.postona_ai_pg17_x_start_v1($1::uuid, $2::uuid)::text, " +
  "pg_catalog.pg_backend_pid(), pg_catalog.pg_current_xact_id_if_assigned()::text";
const nativeSymbols = {
  a09_preflight: { parameters: [], result: "i32" },
  a09_open: { parameters: [], result: "pointer" },
  a09_idle: { parameters: ["pointer"], result: "i32" },
  a09_can_release: { parameters: ["pointer"], result: "i32" },
  a09_begin: { parameters: ["pointer"], result: "i32" },
  a09_probe: { parameters: ["pointer", "buffer", "u32"], result: "i32" },
  a09_start: {
    parameters: ["pointer", "buffer", "buffer", "buffer", "u32"],
    result: "i32",
  },
  a09_commit: { parameters: ["pointer", "buffer", "u32"], result: "i32" },
  a09_rollback: { parameters: ["pointer"], result: "i32" },
  a09_drop: { parameters: ["pointer"], result: "void" },
} as const;

const utf8 = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

function fields(out: Uint8Array, count: number): string[] {
  const end = out.indexOf(0);
  if (end < 1) throw new Error("A09_NATIVE_REPLY_INVALID");
  const value = decoder.decode(out.subarray(0, end)).split("|");
  if (value.length !== count) throw new Error("A09_NATIVE_REPLY_INVALID");
  return value;
}

export function bindA09LibpqMockOnly(
  mockX: IsolatedPg17MockStart["mockX"],
): Readonly<{ port: IsolatedPg17MockStart; close(): void }> | null {
  let library: Deno.DynamicLibrary<typeof nativeSymbols>;
  try {
    library = Deno.dlopen(
      new URL("../../../../build/libpostona_a09_ack.dylib", import.meta.url),
      nativeSymbols,
    );
  } catch {
    return null;
  }
  const native = library.symbols;
  if (native.a09_preflight() !== 1) {
    library.close();
    return null;
  }

  let inUse = false;
  let closed = false;
  function close() {
    if (closed) return;
    if (inUse) throw new Error("A09_LEASE_ACTIVE");
    closed = true;
    library.close();
  }
  return {
    close,
    port: {
      mode: "simulated",
      mockX,
      async borrow() {
        if (closed || inUse) throw new Error("A09_LEASE_UNAVAILABLE");
        const opened = native.a09_open();
        if (!opened) throw new Error("A09_CONNECTION_REFUSED");
        if (native.a09_idle(opened) !== 1) {
          native.a09_drop(opened);
          throw new Error("A09_CONNECTION_NOT_IDLE");
        }
        inUse = true;
        let live = true;
        function handle() {
          if (!live) throw new Error("A09_LEASE_CLOSED");
          return opened;
        }
        async function discard() {
          if (!live) return;
          live = false;
          inUse = false;
          native.a09_drop(opened);
        }
        return {
          socketDirectory,
          port,
          readyForQuery: "I",
          async release() {
            if (native.a09_can_release(handle()) !== 1) {
              throw new Error("A09_LEASE_RELEASE_NOT_CONFIRMED");
            }
            await discard();
          },
          discard,
          client: {
            async queryArray({ text, args }) {
              const s = handle();
              const out = new Uint8Array(128);
              if (
                text === begin && args === undefined &&
                native.a09_begin(s) === 1
              ) {
                return { rows: [] };
              }
              if (
                text === probe && args === undefined &&
                native.a09_probe(s, out, out.length) === 1
              ) {
                const [pid, xid, system] = fields(out, 3);
                return { rows: [[Number(pid), xid, null, system]] };
              }
              if (
                text === start && args?.length === 2 &&
                args.every((value) =>
                  typeof value === "string" && uuid.test(value)
                ) &&
                native.a09_start(
                    s,
                    utf8.encode(String(args[0]) + "\0"),
                    utf8.encode(String(args[1]) + "\0"),
                    out,
                    out.length,
                  ) === 1
              ) {
                const [attempt, pid, xid] = fields(out, 3);
                return {
                  rows: [[
                    attempt === "NULL" ? null : attempt,
                    Number(pid),
                    xid,
                  ]],
                };
              }
              if (
                text === "ROLLBACK" && args === undefined &&
                native.a09_rollback(s) === 1
              ) {
                return { rows: [] };
              }
              throw new Error("A09_FIXED_STATEMENT_REFUSED");
            },
          },
          async commitWithAck(text) {
            if (text !== "COMMIT") return null;
            const out = new Uint8Array(128);
            if (native.a09_commit(handle(), out, out.length) !== 1) return null;
            const [commandTag, readyForQuery, pid, xid] = fields(out, 4);
            return {
              commandTag,
              readyForQuery,
              transaction: { backendPid: Number(pid), xid },
            };
          },
        };
      },
    },
  };
}
