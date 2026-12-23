# H3 independent generation policy test (design 50 §1)

Task `postona-h3-policy-and-second-candidate-20261224-11`.
Preparation uses the approved pre-change generator at
`daa15e1a04a35b9bf384773cc52190fd4eed39ae`. The H4 policy implementation
and tests were not read. The H4 and H1 fixed candidate reports are pending.

## Independent oracle

The approved prompt has 858 UTF-8 bytes, the original schema serialization
341 bytes, its name 23 bytes, and the shared bound adds 2,048 framing tokens.
The total fixed bound is 3,270. The fixture uses 8,000 max input bytes and
1,000 max output tokens; the Sol input size is below its higher pricing tier.
Calculate the bound independently in integer units of 0.00000001 USD:

| Model | One attempt | Two attempts |
|---|---:|---:|
| Luna | 0.001627 | 0.003254 |
| Sol | 0.03254 | 0.06508 |

Test each cap at one unit below, equal, and one unit above, using 128-byte,
8,000-byte ASCII and 8,000-byte Japanese/mixed UTF-8 serialized input, for
1 and 2 attempts (36 vectors). Add 4 two-attempt vectors at equal and above
with a synthetic 429 then success. Verify full-input reserve amounts and
cumulative cap, actual transport request shape, and refusal before context,
ledger, provider or environment lookup. The policy must be synchronous,
return null when unusable, and expose no prompt. The prompt size assertion
is based on the approved prompt; the provider converts the original schema
before transport, so inspect its structure at that boundary rather than
expecting identical serialized bytes there.

## Running and binding

Copy `supabase/candidates/postona_ai_v2/tests/m3/h3_policy_probe.ts` to the
root of an independent checkout fixed to the reported candidate. Use
`deno check --cached-only --no-config --no-lock --node-modules-dir=none h3_policy_probe.ts`
and `deno run --cached-only --no-config --no-lock --node-modules-dir=none --no-prompt h3_policy_probe.ts`.
No Deno permissions are granted. The generator receives explicit fake env,
ledger, context and fetch ports. The result without bindings is explicitly
`CONTROL_PASS_RUNTIME_NOT_RUN` or `FAIL`.

When H4 reports its fixed HEAD, bind the exported synchronous policy and
runtime factories by their names/signatures only. Import `runPolicySuite`,
provide the actual policy function and a `RuntimeBinding` that invokes the
actual generation worker handler with `syntheticWorkerRequest`, using the
synthetic gate and injected dependencies. Count connector invocation, actual
claim acquisition, fake provider requests and saved bodies at their ports.
Do not construct a replacement worker that enforces the expected outcome.
An invalid cap must yield 503 / `{processed:0,errors:1}` with all four counts
zero; a valid cap must use the actual worker path with one claim/save and the
specified one or two provider attempts. Report each observation from the
returned JSON. If the fixed API cannot support the necessary injected ports,
record that limitation. The runtime/policy result cannot be PASS without
these actual bindings. The shipped static generation switch stays false.

## Result index

Originals are stored under `~/Developer/postona-pg17-runs/h3-policy-and-second-20261224-11/`.

| File | Result | SHA256 |
|---|---|---|
| policy-control-RESULT.json | 40/40 control PASS, runtime/policy NOT_RUN | 975785ceb3403f3abcbfbe46fea39b6473bde7242af16177ef2a14110384f9df |
| policy-control-schema-check-RESULT.json | first stricter probe 12/40, test error (provider schema serialization differs; 1s timeout too short) | 2818e20eca712619f1a845631455634c3285f9e0fd2398ea6ab6b39f9000eb81 |

Final check, lint and format succeeded. No PG17 cluster was needed for A's
control. B remains NOT_RUN until H1 reports the fixed second candidate.
The actual H4 runtime and policy are also NOT_RUN. No production changes.
