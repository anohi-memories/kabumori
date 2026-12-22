import assert from "node:assert/strict";
import { InMemoryBudgetGuard } from "../../functions/_shared/ai_provider/budget.ts";
import { SOCIAL_MOBILE_USER_DEFAULTS } from "../../functions/_shared/brand/social_mobile_content_settings.ts";
import { createOfflineAutomation, type AutoPolicy, type OfflineAutomationDeps } from "../postona_ai_autopilot_offline/automation.ts";
import { type PersonalAiDisclosureReader, type PersonalAiSyntheticProvider, preparePersonalAiGeneration } from "./personal-ai-disclosure.NON_APPLY.ts";

const account = { userId: "owner", workspaceId: "workspace", accountId: "account", generation: "a".repeat(64) };
const policy: AutoPolicy = {
  account,
  consentId: "consent",
  enabled: true,
  expiresAtMs: Date.parse("2026-12-27T15:00:00Z"),
  weekFrom: "2026-12-21",
  weekTo: "2026-12-27",
  publishWindow: { start: "09:00", end: "24:00" },
  settings: { ...SOCIAL_MOBILE_USER_DEFAULTS, themes: ["work"], approvalMode: "auto_post_preference" },
};
const material = { id: "m", theme: "work", text: "A fact" };
const forbidden = (): never => { throw new Error("unexpected side effect"); };

function fixture(generate: OfflineAutomationDeps["generate"]): OfflineAutomationDeps {
  return {
    now: () => Date.parse("2026-12-22T08:00:00Z"),
    readPolicy: () => policy,
    readAuthority: () => ({ allowed: true, stopped: false }),
    readVerifiedXIdentity: () => ({ account, provider: "x", platformUserId: "x-user" }),
    readConsent: () => ({
      approval: { account, consentId: policy.consentId, weekFrom: policy.weekFrom, status: "approved", revocationVersion: "1" },
      authority: { account, allowed: true, commonStop: "clear", revocationVersion: "1" },
      g3Authority: { ownerEpoch: "1", lifecycleVersion: "1", settingsVersion: "1", approvedSettingsVersion: "1" },
    }),
    material: () => [material],
    generate,
    budget: new InMemoryBudgetGuard([{ id: "autopilot", scope: {}, maxCalls: 10, maxEstimatedUsd: 0 }]),
    ledger: {
      read: () => ({ status: "confirmed", ledger: { current: null, usedInWeek: 0, occupied: [], usedMaterialIds: [], previousBodies: [] } }),
      admission: {
        claimGeneration: async (claim) => ({ status: "confirmed", claim }),
        reserve: forbidden,
        transact: forbidden,
        resolve: forbidden,
      },
    },
    worker: { get credentials() { return forbidden(); }, get store() { return forbidden(); } },
  };
}

Deno.test("reservation generation selects possibly_billed_stops before entering the generator", async () => {
  const inputs: unknown[] = [];
  const tick = createOfflineAutomation(fixture(async (input) => { inputs.push(input); return null; }));
  await tick();
  assert.equal(inputs.length, 1);
  assert.deepEqual(inputs[0], { theme: "work", tone: policy.settings.preferredTone, materials: [material], failurePolicy: "possibly_billed_stops" });
});

Deno.test("personal reservation forwards the strict policy separately from the disclosed payload", async () => {
  const calls: unknown[] = [];
  const reader: PersonalAiDisclosureReader = { transport: "simulated", disclosureVersion: "fixture-disclosure-v3", read: forbidden };
  const provider: PersonalAiSyntheticProvider = {
    transport: "simulated", provider: "openai", disclosureVersion: "fixture-disclosure-v3",
    generate: async (payload, failurePolicy) => { calls.push([payload, failurePolicy]); return null; },
  };
  const tick = createOfflineAutomation(fixture(forbidden), {
    transport: "simulated_personal_v2",
    readGenerationDisclosure: async () => "fixture-active",
    prepareGeneration: (input) => preparePersonalAiGeneration(reader, provider, input),
    approvedSettingsVersion: () => "1",
    prove: forbidden,
  });
  await tick();
  assert.deepEqual(calls, [[{ theme: "work", tone: policy.settings.preferredTone, materials: [{ text: material.text }] }, "possibly_billed_stops"]]);
  const omitted = { theme: "work", tone: "plain", materials: [material] } as Parameters<OfflineAutomationDeps["generate"]>[0];
  assert.equal(preparePersonalAiGeneration(reader, provider, omitted), null);
});
