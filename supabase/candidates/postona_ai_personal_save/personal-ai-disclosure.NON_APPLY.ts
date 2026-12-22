import type {
  AccountBinding,
  OfflineAutomationDeps,
} from "../postona_ai_autopilot_offline/automation.ts";

// Fixture policy only. Product disclosure, provider setup and retention are
// unbound. A changed payload contract requires a new explicit permission.
const DISCLOSURE_VERSION = "fixture-disclosure-v3";
const PROVIDER = "openai";
export const PERSONAL_AI_DISCLOSURE_FIELDS = Object.freeze(
  ["theme", "tone", "materials.text"] as const,
);

export type PersonalAiPayload = Readonly<{
  theme: string;
  tone: string;
  materials: readonly Readonly<{ text: string }>[];
}>;

export type PersonalAiSyntheticProvider = Readonly<{
  transport: "simulated";
  provider: string;
  disclosureVersion: string;
  generate(payload: PersonalAiPayload, failurePolicy: "possibly_billed_stops"): Promise<
    Readonly<{ materialIndex: number; body: string }> | null
  >;
}>;

export type PersonalAiDisclosureScope = Readonly<{
  ownerId: string;
  workspaceId: string;
  feature: "autopilot";
  provider: "openai";
  disclosureVersion: string;
  fields: typeof PERSONAL_AI_DISCLOSURE_FIELDS;
}>;

export type PersonalAiDisclosureObservation = Readonly<{
  ownerId: string;
  workspaceId: string;
  feature: string;
  provider: string;
  disclosureVersion: string;
  fields: readonly string[];
  version: string;
  explicit: boolean;
  state: "active" | "denied" | "revoked" | "unknown" | "expired";
}>;

export type PersonalAiDisclosureReader = Readonly<{
  transport: "simulated";
  // Current version of the server's disclosure for this scoped fixture.
  disclosureVersion: string;
  // Resolve current state from the owner-scoped authority on each call.
  read(
    scope: PersonalAiDisclosureScope,
  ): Promise<PersonalAiDisclosureObservation | null>;
}>;

const presentVersion = (value: string) =>
  typeof value === "string" && value.length > 0 && value.trim() === value;

function matchesDisclosureFields(fields: unknown) {
  return Array.isArray(fields) &&
    fields.length === PERSONAL_AI_DISCLOSURE_FIELDS.length &&
    PERSONAL_AI_DISCLOSURE_FIELDS.every((field, index) =>
      fields[index] === field
    );
}

function matchesSyntheticContract(
  reader: PersonalAiDisclosureReader | null,
  provider: PersonalAiSyntheticProvider | null,
): provider is PersonalAiSyntheticProvider {
  return reader?.transport === "simulated" &&
    reader.disclosureVersion === DISCLOSURE_VERSION &&
    provider?.transport === "simulated" &&
    provider.provider === PROVIDER &&
    provider.disclosureVersion === DISCLOSURE_VERSION &&
    typeof provider.generate === "function";
}

export async function readPersonalAiDisclosure(
  reader: PersonalAiDisclosureReader | null,
  provider: PersonalAiSyntheticProvider | null,
  account: AccountBinding,
): Promise<string | null> {
  if (!reader || !matchesSyntheticContract(reader, provider)) return null;
  const scope: PersonalAiDisclosureScope = Object.freeze({
    ownerId: account.userId,
    workspaceId: account.workspaceId,
    feature: "autopilot",
    provider: PROVIDER,
    disclosureVersion: DISCLOSURE_VERSION,
    fields: PERSONAL_AI_DISCLOSURE_FIELDS,
  });
  try {
    const current = await reader.read(scope);
    if (
      current?.state !== "active" || current.explicit !== true ||
      current.ownerId !== scope.ownerId ||
      current.workspaceId !== scope.workspaceId ||
      current.feature !== scope.feature ||
      current.provider !== scope.provider ||
      current.disclosureVersion !== scope.disclosureVersion ||
      !presentVersion(current.version) ||
      !matchesDisclosureFields(current.fields)
    ) return null;
    return JSON.stringify([current.disclosureVersion, current.version]);
  } catch {
    return null;
  }
}

export function preparePersonalAiGeneration(
  reader: PersonalAiDisclosureReader | null,
  provider: PersonalAiSyntheticProvider | null,
  input: Parameters<OfflineAutomationDeps["generate"]>[0],
): (() => ReturnType<OfflineAutomationDeps["generate"]>) | null {
  if (!matchesSyntheticContract(reader, provider) || input.failurePolicy !== "possibly_billed_stops") return null;
  const { theme, tone, materials, failurePolicy } = input;
  const payload: PersonalAiPayload = Object.freeze({
    theme,
    tone,
    materials: Object.freeze(
      materials.map(({ text }) => Object.freeze({ text })),
    ),
  });
  // Compare the actual outbound keys against the approved contract. Addition
  // of a field to the projection alone cannot silently expand access.
  const top = Object.keys(payload).filter((field) => field !== "materials");
  if (
    typeof payload.theme !== "string" || typeof payload.tone !== "string" ||
    payload.materials.length === 0 ||
    !payload.materials.every((material) =>
      typeof material.text === "string" &&
      matchesDisclosureFields([
        ...top,
        ...Object.keys(material).map((field) => "materials." + field),
      ])
    )
  ) return null;

  const generate = provider.generate;
  return async () => {
    const draft = await generate(payload, failurePolicy);
    if (
      !draft || !Number.isSafeInteger(draft.materialIndex) ||
      draft.materialIndex < 0
    ) {
      return null;
    }
    const source = materials[draft.materialIndex];
    // The generator sees positions only. Keep the real source ID inside the
    // scheduler so the existing grounding and persistent receipt still bind it.
    return source ? { materialId: source.id, body: draft.body } : null;
  };
}
