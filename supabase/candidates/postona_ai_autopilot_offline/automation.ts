/** Isolated one-account/one-theme AI automation rehearsal. No production entry. */
import {
  planBatch,
  X_STANDARD_WEIGHTED_LIMIT,
  xWeightedLength,
} from "../../../apps/social-mobile/src/domain/schedule-planner.ts";
import { InMemoryBudgetGuard } from "../../functions/_shared/ai_provider/budget.ts";
import { hasExplicitPreviewLink } from "../../functions/_shared/brand/brand_post_generator.ts";
import { postCharacterCount } from "../../functions/_shared/brand/post_length_policy.ts";
import {
  isSocialMobileContentSettings,
  type SocialMobileContentSettings,
} from "../../functions/_shared/brand/social_mobile_content_settings.ts";
import { runBoundXReservationDelivery } from "../../functions/_shared/postona_reservations/x_bound_delivery.ts";
import { CREDENTIAL_GENERATION_RE } from "../../functions/_shared/postona_reservations/x_credential_generation.ts";
import {
  type AutoConsentObservation,
  canonicalJstToUtcMs,
  isCurrentAutoConsent,
  validAutoRevocationVersion,
} from "./auto-off-writer.NON_APPLY.ts";
import {
  approvedAutoSettingsVersion,
  type G3SaveProof,
  g3SaveProof,
  type G3SaveReceipt,
  matchesG3Save,
  matchesG3SavedPayload,
  type SaveAuthority,
} from "./g3-ai-save.NON_APPLY.ts";

export type AccountBinding = Readonly<
  { userId: string; workspaceId: string; accountId: string; generation: string }
>;
/** Private G4 evidence from a verified, current owner/account/lineage read. */
export type VerifiedXIdentity = Readonly<{
  provider: "x";
  platformUserId: string;
  account: AccountBinding;
}>;
type ReadVerifiedXIdentity = (
  account: AccountBinding,
) => VerifiedXIdentity | null;

export type AutoPolicy = Readonly<{
  // Set only by the Personal v2 adapter from durable approved terms.
  dailyConsentedFrequency?: number;
  account: AccountBinding;
  /** Immutable for one confirmed version. Re-approval must issue a new ID. */
  consentId: string;
  enabled: boolean;
  expiresAtMs: number;
  settings: SocialMobileContentSettings;
  weekFrom: string;
  weekTo: string;
  publishWindow: Readonly<{ start: string; end: string }>;
}>;

/** Facts come from an owner-scoped source, separately from the tone/settings. */
export type Material = Readonly<{ id: string; theme: string; text: string }>;
export type AutoRun = Readonly<{
  id: string;
  account: AccountBinding;
  consentId: string;
  materialId: string;
  body: string;
  scheduledAt: string;
  weekFrom: string;
  cycle: CycleKey;
}>;

export type StoredAutoRun =
  & AutoRun
  & Readonly<{ reservationId: string; saveReceipt?: G3SaveReceipt }>;
type RecordedRun = StoredAutoRun & {
  state: "planned" | "claimed" | "published" | "failed" | "uncertain";
  generationClaim?: AutoGenerationClaim;
};
type LedgerView = {
  current: RecordedRun | null;
  usedInWeek: number;
  occupied: { scheduledAt: string; fixed: boolean }[];
  usedMaterialIds: readonly string[];
  previousBodies: readonly string[];
};
export type CycleKey = Readonly<{
  workspaceId: string;
  provider: "x";
  platformUserId: string;
  weekFrom: string;
}>;

type CycleRead =
  | { status: "confirmed"; ledger: LedgerView }
  | { status: "pending" }
  | { status: "unverified" };

type AdmissionOutcome = "committed" | "refused" | "unknown";
type CertainOutcome = Exclude<AdmissionOutcome, "unknown">;

export type AutoAdmissionSnapshot = Readonly<{
  now: number;
  policy: AutoPolicy;
  // Independently read the current, unrevoked approval, not a setting preference.
  approval:
    | (Pick<AutoRun, "account" | "consentId" | "weekFrom"> & {
      status: "approved" | "revoked";
      revocationVersion: string;
    })
    | null;
  authority: {
    account: AccountBinding;
    allowed: boolean;
    commonStop: "clear" | "stopped" | "unknown";
    revocationVersion: string | null;
  };
  identity: VerifiedXIdentity | null;
  approvedMaterials: readonly Material[];
  // Worker authority from G5, scoped to this owner/setting under the same locks.
  g3Authority?: SaveAuthority;
  ledger: LedgerView;
}>;

export type AutoGenerationClaim = Readonly<{
  cycle: CycleKey;
  account: AccountBinding;
  consentId: string;
  revocationVersion: string;
  settingsVersion: string;
  runId: string;
  dailyOccurrence?: Readonly<{ id: string; scheduledAt: string }>;
}>;

export type AutoAdmissionStore = {
  /**
   * In one authoritative reservation, recheck current owner, connection,
   * consent/revocation, the approved G5 settings version and stop, then CAS
   * the stable cycle. Record the exact
   * binding and the matching admission intent before returning confirmed.
   * A claim authorizes only the caller that won the CAS. A timeout, readback
   * by a different runner, or an expired process must never grant it again.
   * Settlement of the admission intent leaves the one-shot claim in place.
   */
  claimGeneration?(claim: AutoGenerationClaim): Promise<
    | { status: "confirmed"; claim: AutoGenerationClaim }
    | { status: "occupied" | "pending" | "unverified" }
  >;
  /** Durable compare-and-set for a prebuilt candidate, before insertion. */
  reserve(
    cycle: CycleKey,
    runId: string,
  ): Promise<"reserved" | "occupied" | "pending" | "unverified">;
  /**
   * Run once with the reservation intent and authoritative snapshot bound to
   * the same cycle and transaction. Acquire the reviewed lifecycle/admission
   * locks before reading and keep them through commit. A missing snapshot is
   * null. "refused" requires definitive no-write evidence; do not retry.
   */
  transact(
    cycle: CycleKey,
    account: AccountBinding,
    runId: string,
    decide: (
      snapshot: AutoAdmissionSnapshot | null,
      insertIfAbsent: (
        run: AutoRun,
        proof?: G3SaveProof,
      ) => boolean | G3SaveReceipt | Promise<boolean | G3SaveReceipt>,
    ) => boolean | Promise<boolean>,
    /** If set, verify the exact durable generation claim under the admission locks. */
    generationClaim?: AutoGenerationClaim,
  ): Promise<AdmissionOutcome>;
  /**
   * Resolve only this intent, with authoritative evidence of the matching
   * commit or definitive no-write. A stale/empty read cannot resolve it.
   */
  resolve(
    cycle: CycleKey,
    runId: string,
    outcome: CertainOutcome,
    receipt?: G3SaveReceipt,
  ): Promise<boolean>;
};

type WorkerInput = Extract<
  Parameters<typeof runBoundXReservationDelivery>[0],
  { finalStart: unknown }
>;

export type AutoClaimObservation =
  | {
    status: "confirmed";
    pendingRunId: null;
    run: RecordedRun;
    g3Authority?: SaveAuthority;
  }
  | { status: "pending" | "unverified" };

type ClaimConfirmedAutoRun = (
  expected: StoredAutoRun,
  worker: string,
  leaseSeconds: number,
  allow: (observation: AutoClaimObservation) => Promise<boolean>,
) => ReturnType<WorkerInput["store"]["claimDue"]>;

/*
 * Private claim transaction, currently unwired. The store must independently
 * verify settlement of this admission, then recheck the row and apply the
 * existing eligibility checks under the same G5/account/row fences as claim.
 * No lease or other write before allow returns true. Do not use the generic
 * batch claim or a check made in an earlier transaction.
 */
export type OfflineAutomationDeps = {
  now(): number;
  readPolicy(): AutoPolicy | null;
  /** Synthetic G5 entitlement/stop and G4 account verdict from the rehearsal boundary. */
  readAuthority(
    account: AccountBinding,
  ): Readonly<{ allowed: boolean; stopped: boolean }>;
  // No live reader is registered. Client input and a plain account row are insufficient.
  readVerifiedXIdentity?: ReadVerifiedXIdentity;
  // A complete read under the same account scope as OFF. Missing/pending OFF
  // evidence returns null. No product reader is registered.
  readConsent?(account: AccountBinding): AutoConsentObservation | null;
  material(account: AccountBinding): readonly Material[] | null;
  generate(
    input: Readonly<
      { theme: string; tone: string; materials: readonly Material[]; failurePolicy: "possibly_billed_stops" }
    >,
  ): Promise<Readonly<{ materialId: string; body: string }> | null>;
  budget: InMemoryBudgetGuard;
  ledger: {
    // Complete cycle read including the durable intent; never infer absence
    // from lag, a partial response or a scope that hid the older row.
    read(
      cycle: CycleKey,
      account: AccountBinding,
    ): CycleRead | Promise<CycleRead>;
    admission?: AutoAdmissionStore;
  };
  /** AI claims use only the private transaction above. */
  worker: Pick<WorkerInput, "credentials"> & {
    /** Only an AI-specific broker adapter may supply this port. */
    aiFinalStart?: (
      claim: Parameters<WorkerInput["finalStart"]>[0],
      credential: Parameters<WorkerInput["finalStart"]>[1],
      outbound: StoredAutoRun,
    ) => ReturnType<WorkerInput["finalStart"]>;
    store: Omit<WorkerInput["store"], "claimDue">;
    claimConfirmedAutoRun?: ClaimConfirmedAutoRun;
  };
};

function sameAccount(a: AccountBinding, b: AccountBinding): boolean {
  return a.userId === b.userId && a.workspaceId === b.workspaceId &&
    a.accountId === b.accountId && a.generation === b.generation;
}

function validPolicySettings(policy: AutoPolicy, daily: boolean) {
  if (!daily) return isSocialMobileContentSettings(policy.settings);
  // Daily frequency was decoded from separately approved terms. The shared
  // preview settings validator still owns all other settings fields.
  const frequency = policy.dailyConsentedFrequency;
  return typeof frequency === "number" && Number.isInteger(frequency) &&
    frequency >= 1 && frequency <= 2147483647 &&
    isSocialMobileContentSettings({
      ...policy.settings,
      frequencyTargetPerWeek: 0,
    });
}

function samePolicy(saved: AutoPolicy, current: AutoPolicy | null): boolean {
  return current?.consentId === saved.consentId &&
    current.weekFrom === saved.weekFrom &&
    current.weekTo === saved.weekTo &&
    current.expiresAtMs === saved.expiresAtMs &&
    current.publishWindow.start === saved.publishWindow.start &&
    current.publishWindow.end === saved.publishWindow.end &&
    current.settings.approvalMode === saved.settings.approvalMode &&
    current.settings.livePublishingEnabled === false &&
    current.dailyConsentedFrequency === saved.dailyConsentedFrequency &&
    current.settings.frequencyTargetPerWeek ===
      saved.settings.frequencyTargetPerWeek &&
    current.settings.preferredTone === saved.settings.preferredTone &&
    current.settings.themes.length === 1 &&
    current.settings.themes[0] === saved.settings.themes[0] &&
    current.settings.optionalNgWords.length ===
      saved.settings.optionalNgWords.length &&
    current.settings.optionalNgWords.every((word, i) =>
      word === saved.settings.optionalNgWords[i]
    ) &&
    sameAccount(saved.account, current.account);
}

function cycleKey(
  evidence: VerifiedXIdentity | null | undefined,
  account: AccountBinding,
  weekFrom: string,
): CycleKey | null {
  if (
    evidence?.provider !== "x" || !sameAccount(evidence.account, account) ||
    typeof evidence.platformUserId !== "string" || !evidence.platformUserId ||
    evidence.platformUserId !== evidence.platformUserId.trim()
  ) return null;
  return {
    workspaceId: account.workspaceId,
    provider: evidence.provider,
    platformUserId: evidence.platformUserId,
    weekFrom,
  };
}

function sameCycle(a: CycleKey | null, b: CycleKey) {
  return a !== null && a.workspaceId === b.workspaceId &&
    a.provider === b.provider && a.platformUserId === b.platformUserId &&
    a.weekFrom === b.weekFrom;
}

function sameGenerationClaim(
  actual: AutoGenerationClaim,
  expected: AutoGenerationClaim,
) {
  return !!actual?.account && !!actual.cycle &&
    actual.runId === expected.runId &&
    actual.dailyOccurrence?.id === expected.dailyOccurrence?.id &&
    actual.dailyOccurrence?.scheduledAt ===
      expected.dailyOccurrence?.scheduledAt &&
    sameCycle(actual.cycle, expected.cycle) &&
    sameAccount(actual.account, expected.account) &&
    actual.consentId === expected.consentId &&
    actual.settingsVersion === expected.settingsVersion &&
    actual.revocationVersion === expected.revocationVersion;
}

async function confirmsAutoClaim(
  observation: AutoClaimObservation,
  expected: RecordedRun,
) {
  if (observation.status !== "confirmed" || observation.pendingRunId !== null) {
    return false;
  }
  const actual = observation.run;
  return !!actual?.account && !!actual.cycle && actual.state === "planned" &&
    actual.id === expected.id &&
    actual.reservationId === expected.reservationId &&
    !!expected.saveReceipt &&
    matchesG3Save(actual.saveReceipt, expected.saveReceipt) &&
    actual.saveReceipt.reservationId === expected.reservationId &&
    sameAccount(actual.account, expected.account) &&
    sameCycle(actual.cycle, expected.cycle) &&
    actual.weekFrom === expected.weekFrom &&
    actual.consentId === expected.consentId &&
    actual.materialId === expected.materialId &&
    actual.body === expected.body &&
    actual.scheduledAt === expected.scheduledAt &&
    !!actual.generationClaim && !!expected.generationClaim &&
    sameGenerationClaim(actual.generationClaim, expected.generationClaim) &&
    await matchesG3SavedPayload(
      actual,
      actual.generationClaim,
      observation.g3Authority,
      expected.saveReceipt,
    );
}

const held = (reason: string) => ({ status: "held" as const, reason });

function qualityAllowed(
  body: string,
  settings: SocialMobileContentSettings,
): boolean {
  return !hasExplicitPreviewLink(body) && postCharacterCount(body) <= 140 &&
    xWeightedLength(body) <= X_STANDARD_WEIGHTED_LIMIT &&
    !settings.optionalNgWords.some((word) =>
      word.trim() && body.includes(word)
    );
}

function firstSlot(
  policy: AutoPolicy,
  now: number,
  occupied: LedgerView["occupied"],
) {
  const plan = planBatch({
    mode: "ai_flexible",
    dateFrom: policy.weekFrom,
    dateTo: policy.weekTo,
    frequencyTargetPerWeek: policy.settings.frequencyTargetPerWeek,
    publishWindow: { ...policy.publishWindow },
    approvalMode: policy.settings.approvalMode,
  }, {
    owner: {
      accountId: policy.account.accountId,
      brandId: policy.account.workspaceId,
      platform: "x",
    },
    now: new Date(now),
    occupied,
    batchId: `${policy.consentId}:${policy.weekFrom}`,
  });
  return plan.ok ? plan.drafts[0] : undefined;
}

function matchesMaterial(
  materials: readonly Material[] | null,
  theme: string,
  materialId: string,
  body: string,
): boolean {
  const matching = materials?.filter((item) => item.id === materialId);
  return matching?.length === 1 && matching[0].theme === theme &&
    matching[0].text === body;
}

function isDuplicate(
  ledger: LedgerView,
  materialId: string,
  body: string,
): boolean {
  const normalized = body.normalize("NFKC").trim();
  return ledger.usedMaterialIds.includes(materialId) || ledger.previousBodies
    .some((prior) => prior.normalize("NFKC").trim() === normalized);
}

function completeLedger(ledger: LedgerView): boolean {
  return ledger.current !== undefined &&
    Number.isSafeInteger(ledger.usedInWeek) &&
    ledger.usedInWeek >= 0 && Array.isArray(ledger.occupied) &&
    ledger.occupied.every((slot) =>
      Number.isFinite(Date.parse(slot.scheduledAt))
    ) &&
    Array.isArray(ledger.usedMaterialIds) &&
    Array.isArray(ledger.previousBodies);
}

// Personal v2 has no owner epoch and uses a different canonical proof. This
// plan-only rehearsal seam keeps the established generation and admission
// checks without giving the legacy due path a Personal receipt or credential.
type SyntheticPersonalPlanning = Readonly<{
  transport: "simulated_personal_v2";
  readGenerationDisclosure(account: AccountBinding): Promise<string | null>;
  prepareGeneration(
    input: Parameters<OfflineAutomationDeps["generate"]>[0],
  ): (() => ReturnType<OfflineAutomationDeps["generate"]>) | null;
  scheduledOccurrence?(
    policy: AutoPolicy,
    now: number,
    occupied: LedgerView["occupied"],
    snapshot?: AutoAdmissionSnapshot,
  ): NonNullable<AutoGenerationClaim["dailyOccurrence"]> | null;
  noRouteForNewGeneration?(): boolean;
  allowScheduledBody?(body: string): boolean;
  approvedSettingsVersion(
    observation: AutoConsentObservation | null,
  ): string | null;
  prove(
    run: AutoRun,
    claim: AutoGenerationClaim,
    snapshot: AutoAdmissionSnapshot,
  ): Promise<G3SaveProof | null>;
}>;

function createAdmissionWriter(
  store: AutoAdmissionStore | undefined,
  readVerifiedXIdentity?: ReadVerifiedXIdentity,
  personal?: SyntheticPersonalPlanning,
) {
  return async (
    candidate: AutoRun,
    expected: AutoPolicy,
    generationClaim?: AutoGenerationClaim,
  ): Promise<AdmissionOutcome | G3SaveReceipt> => {
    if (!store) return "refused";
    const run = structuredClone(candidate);
    const planned = structuredClone(expected);
    const { account, weekFrom, consentId, materialId, body } = run;
    const start = canonicalJstToUtcMs(weekFrom, 0);
    const end = canonicalJstToUtcMs(planned.weekTo, 1440);
    if (
      planned.enabled !== true || !sameAccount(account, planned.account) ||
      !account.userId ||
      !account.workspaceId || !account.accountId ||
      !CREDENTIAL_GENERATION_RE.test(account.generation) ||
      !consentId || consentId !== planned.consentId ||
      weekFrom !== planned.weekFrom ||
      !materialId || !body.trim() ||
      start === null || end === null || end - start !== 7 * 86400000 ||
      new Date(start + 9 * 3600000).getUTCDay() !== 1
    ) return "refused";

    try {
      const key = cycleKey(readVerifiedXIdentity?.(account), account, weekFrom);
      if (!key || !run.cycle || !sameCycle(key, run.cycle)) return "refused";
      if (generationClaim) {
        if (
          !sameCycle(generationClaim.cycle, key) ||
          !sameAccount(generationClaim.account, account) ||
          generationClaim.consentId !== consentId ||
          generationClaim.runId !== run.id
        ) return "unknown";
      } else {
        const reserved = await store.reserve(key, run.id);
        if (reserved === "occupied") return "refused";
        if (reserved !== "reserved") return "unknown";
      }

      let decisions = 0;
      let snapshotVerified = false;
      let inserted = false;
      let receipt: G3SaveReceipt | undefined;
      const outcome = await store.transact(
        key,
        { ...account },
        run.id,
        async (snapshot, insertIfAbsent) => {
          if (++decisions !== 1 || !snapshot) return false;
          const { policy, authority, ledger, now, identity } = snapshot;
          if (
            !sameCycle(cycleKey(identity, account, weekFrom), key) ||
            (authority.commonStop !== "clear" &&
              authority.commonStop !== "stopped") ||
            !validAutoRevocationVersion(authority.revocationVersion) ||
            typeof authority.allowed !== "boolean" ||
            !Number.isSafeInteger(now) || !completeLedger(ledger)
          ) {
            return false;
          }
          snapshotVerified = true;
          if (
            !validPolicySettings(policy, !!personal?.scheduledOccurrence) ||
            !samePolicy(planned, policy) ||
            !isCurrentAutoConsent(snapshot) ||
            (generationClaim &&
              authority.revocationVersion !== generationClaim.revocationVersion)
          ) return false;

          const cap = personal?.scheduledOccurrence
            ? policy.dailyConsentedFrequency ?? 0
            : policy.settings.frequencyTargetPerWeek;
          if (
            ledger.current !== null || ledger.usedInWeek >= cap ||
            !matchesMaterial(
              snapshot.approvedMaterials,
              policy.settings.themes[0],
              materialId,
              body,
            ) ||
            personal?.allowScheduledBody?.(body) === false ||
            !qualityAllowed(body, policy.settings) ||
            isDuplicate(ledger, materialId, body)
          ) return false;

          const slot = personal?.scheduledOccurrence
            ? personal.scheduledOccurrence(
              policy,
              now,
              ledger.occupied,
              snapshot,
            )
            : firstSlot(policy, now, ledger.occupied);
          if (
            !slot || slot.scheduledAt !== run.scheduledAt ||
            Date.parse(slot.scheduledAt) >= policy.expiresAtMs
          ) return false;
          if (!generationClaim) {
            inserted = (await insertIfAbsent(run)) === true;
            return inserted;
          }
          const proof = personal
            ? (personal.approvedSettingsVersion(snapshot) ===
                generationClaim.settingsVersion
              ? await personal.prove(run, generationClaim, snapshot)
              : null)
            : await g3SaveProof(run, generationClaim, snapshot.g3Authority);
          if (!proof) {
            snapshotVerified = false;
            return false;
          }
          const result = await insertIfAbsent(run, proof);
          if (matchesG3Save(result, proof)) {
            receipt = structuredClone(result);
            inserted = true;
          } else if (result !== false) {
            // A malformed receipt does not prove a rollback.
            snapshotVerified = false;
          }
          return inserted;
        },
        generationClaim,
      );
      if (
        decisions !== 1 || !snapshotVerified ||
        (outcome === "committed" && !inserted) ||
        (outcome === "refused" && inserted) ||
        (outcome !== "committed" && outcome !== "refused")
      ) return "unknown";
      if (
        (generationClaim && outcome === "committed" && !receipt) ||
        await store.resolve(key, run.id, outcome, receipt) !== true
      ) return "unknown";
      return receipt ?? outcome;
    } catch {
      // The intent is already durable before the writer can run.
      return "unknown";
    }
  };
}

export function createAutoAdmission(
  store: AutoAdmissionStore | undefined,
  readVerifiedXIdentity?: ReadVerifiedXIdentity,
) {
  const write = createAdmissionWriter(store, readVerifiedXIdentity);
  return async (
    candidate: AutoRun,
    policy: AutoPolicy,
  ): Promise<AdmissionOutcome> => {
    const result = await write(candidate, policy);
    return typeof result === "string" ? result : "unknown";
  };
}

export function createOfflineAutomation(
  deps: OfflineAutomationDeps,
  personal?: SyntheticPersonalPlanning,
) {
  if (personal && personal.transport !== "simulated_personal_v2") {
    return () => Promise.resolve(held("personal_planning_unbound"));
  }
  const settingsVersionFor = (
    observation: AutoConsentObservation | null | undefined,
  ) =>
    personal
      ? personal.approvedSettingsVersion(observation ?? null)
      : approvedAutoSettingsVersion(observation?.g3Authority);
  let busy = false;
  const admit = createAdmissionWriter(
    deps.ledger.admission,
    deps.readVerifiedXIdentity,
    personal,
  );

  return async function tick() {
    if (busy) return held("busy");
    busy = true;
    try {
      const loaded = deps.readPolicy();
      if (loaded?.enabled !== true) return held("off");
      const policy = structuredClone(loaded);
      const { account, settings } = policy;
      if (
        !policy.consentId || !account.userId || !account.workspaceId ||
        !account.accountId ||
        !CREDENTIAL_GENERATION_RE.test(account.generation) ||
        !Number.isSafeInteger(policy.expiresAtMs) ||
        !validPolicySettings(policy, !!personal?.scheduledOccurrence) ||
        settings.livePublishingEnabled !== false ||
        settings.approvalMode !== "auto_post_preference" ||
        settings.themes.length !== 1 ||
        !settings.themes[0].trim() || !settings.preferredTone.trim()
      ) return held("setting");

      const authority = deps.readAuthority(account);
      if (authority.stopped !== false) return held("stopped");
      if (authority.allowed !== true) return held("unauthorized");
      const start = canonicalJstToUtcMs(policy.weekFrom, 0);
      const end = canonicalJstToUtcMs(policy.weekTo, 1440);
      const now = deps.now();
      if (
        start === null || end === null || end - start !== 7 * 86400000 ||
        new Date(start + 9 * 3600000).getUTCDay() !== 1 ||
        !Number.isSafeInteger(now) || now < start || now >= end ||
        now >= policy.expiresAtMs
      ) return held("window");
      const cycle = cycleKey(
        deps.readVerifiedXIdentity?.(account),
        account,
        policy.weekFrom,
      );
      if (!cycle) return held("identity_unverified");
      const consent = deps.readConsent?.(account);
      const consentVersion = consent?.authority.revocationVersion;
      const settingsVersion = settingsVersionFor(consent);
      if (
        !consent || !settingsVersion ||
        !validAutoRevocationVersion(consentVersion) ||
        !isCurrentAutoConsent({ ...consent, policy, now })
      ) return held("unauthorized");
      const remainsAuthorized = () => {
        const latest = deps.readPolicy();
        const current = deps.now();
        if (
          latest?.enabled !== true || !samePolicy(policy, latest) ||
          !Number.isSafeInteger(current) || current < start ||
          current >= Math.min(end, policy.expiresAtMs)
        ) return false;
        const verdict = deps.readAuthority(account);
        const observed = deps.readConsent?.(account);
        return verdict.stopped === false && verdict.allowed === true &&
          !!observed &&
          observed.authority.revocationVersion === consentVersion &&
          settingsVersionFor(observed) === settingsVersion &&
          isCurrentAutoConsent({ ...observed, policy: latest, now: current }) &&
          sameCycle(
            cycleKey(
              deps.readVerifiedXIdentity?.(account),
              account,
              policy.weekFrom,
            ),
            cycle,
          );
      };

      const read = await deps.ledger.read(cycle, account);
      if (read.status === "pending") return held("admission_pending");
      if (read.status !== "confirmed") return held("ledger_unavailable");
      const ledger = read.ledger;
      if (!completeLedger(ledger)) {
        return held("ledger_unavailable");
      }
      const cap = personal?.scheduledOccurrence
        ? policy.dailyConsentedFrequency ?? 0
        : settings.frequencyTargetPerWeek;
      if (cap < 1 || ledger.usedInWeek > cap) return held("weekly_quota");
      const theme = settings.themes[0];
      const stillGrounded = (materialId: string, body: string) =>
        matchesMaterial(deps.material(account), theme, materialId, body);
      const run = ledger.current && structuredClone(ledger.current);
      if (run) {
        if (personal) return held("personal_delivery_separate");
        if (
          !sameAccount(run.account, account) ||
          run.consentId !== policy.consentId ||
          run.weekFrom !== policy.weekFrom ||
          !run.cycle || !sameCycle(run.cycle, cycle)
        ) return held("stale_consent");
        if (!run.saveReceipt) {
          return held("ledger_unavailable");
        }
        if (
          run.saveReceipt.revocationVersion !== consentVersion ||
          run.saveReceipt.settingsVersion !== settingsVersion
        ) {
          return held("stale_consent");
        }
        if (
          !(await matchesG3SavedPayload(
            run,
            run.generationClaim,
            consent.g3Authority,
            run.saveReceipt,
          ))
        ) return held("ledger_unavailable");
        if (run.state !== "planned") return held("already_processed");
        const due = Date.parse(run.scheduledAt);
        if (
          !Number.isFinite(due) || due < start ||
          due >= Math.min(end, policy.expiresAtMs)
        ) return held("slot");
        if (now < due) return held("not_due");
        if (!stillGrounded(run.materialId, run.body)) return held("grounding");
        if (!qualityAllowed(run.body, settings)) return held("quality");
        const { claimConfirmedAutoRun, credentials, aiFinalStart, store } =
          deps.worker;
        if (!claimConfirmedAutoRun) return held("claim_unavailable");
        if (!aiFinalStart) return held("start_unavailable");
        const canContinue = () =>
          remainsAuthorized() && stillGrounded(run.materialId, run.body);
        const worker = await runBoundXReservationDelivery({
          credentials,
          async finalStart(claim, credential) {
            const outbound: StoredAutoRun = {
              ...structuredClone(run),
              body: claim.body,
              reservationId: claim.reservationId,
              account: {
                ...run.account,
                accountId: claim.socialAccountId,
                generation: credential.generation,
              },
            };
            const observed = deps.readConsent?.(account);
            if (
              !canContinue() ||
              !(await matchesG3SavedPayload(
                outbound,
                run.generationClaim,
                observed?.g3Authority,
                run.saveReceipt,
              ))
            ) throw new Error("AUTO_OUTBOUND_UNVERIFIED");
            return aiFinalStart(claim, credential, outbound);
          },
          store: {
            ...store,
            async claimDue(worker, seconds, limit) {
              if (limit !== 1 || !canContinue()) return [];
              let observations = 0;
              let allowed = false;
              const claims = await claimConfirmedAutoRun(
                structuredClone(run),
                worker,
                seconds,
                async (observed) => {
                  if (++observations !== 1 || !canContinue()) return false;
                  allowed =
                    await confirmsAutoClaim(structuredClone(observed), run) &&
                    observations === 1 && canContinue();
                  return allowed;
                },
              );
              if (
                claims.length > 1 ||
                (claims.length !== 0 && (!allowed || observations !== 1)) ||
                claims.some((claim) =>
                  claim.reservationId !== run.reservationId ||
                  claim.socialAccountId !== account.accountId ||
                  claim.body !== run.body
                )
              ) {
                throw new Error("AUTO_CLAIM_SCOPE_MISMATCH");
              }
              return claims;
            },
          },
          worker: "postona-x-worker",
          limit: 1,
          shouldStop: () => !canContinue(),
        });
        return {
          status: "worker" as const,
          runId: run.id,
          reservationId: run.reservationId,
          worker,
        };
      }
      const admission = deps.ledger.admission;
      if (!admission) return held("admission_refused");
      if (!admission.claimGeneration) return held("generation_unavailable");
      if (ledger.usedInWeek >= cap) return held("weekly_quota");

      const scheduled = personal?.scheduledOccurrence;
      const dailyOccurrence = scheduled?.(policy, now, ledger.occupied);
      if (scheduled && !dailyOccurrence) return held("slot");

      const materials = deps.material(account)?.filter((item) =>
        item.theme === theme && item.id && item.text.trim()
      ).map(({ id, theme, text }) => Object.freeze({ id, theme, text }));
      if (
        !materials?.length ||
        new Set(materials.map(({ id }) => id)).size !== materials.length
      ) return held("grounding");
      // Refuse before claiming a weekly unit when no disclosure is in force.
      const disclosure = personal
        ? await personal.readGenerationDisclosure(account)
        : null;
      if (personal && disclosure === null) return held("ai_disclosure");
      const noRoute = dailyOccurrence
        ? personal?.noRouteForNewGeneration
        : undefined;
      if (noRoute?.()) return held("no_publish_route");
      const budget = await deps.budget.reserve({
        provider: "openai",
        model: "offline-fixture",
        application: "postona",
        feature: "autopilot",
        logicalRole: "topic_and_draft",
      }, 0);
      if (!budget.allowed) return held("generation_quota");
      const generationClaim: AutoGenerationClaim = {
        cycle,
        account,
        consentId: policy.consentId,
        revocationVersion: consentVersion,
        settingsVersion,
        runId: crypto.randomUUID(),
        ...(dailyOccurrence
          ? {
            dailyOccurrence: {
              id: dailyOccurrence.id,
              scheduledAt: dailyOccurrence.scheduledAt,
            },
          }
          : {}),
      };
      let draft;
      try {
        if (!remainsAuthorized()) return held("authority_changed");
        if (scheduled && !scheduled(policy, deps.now(), ledger.occupied)) {
          return held("slot");
        }
        if (noRoute?.()) return held("no_publish_route");
        const result = await admission.claimGeneration(
          structuredClone(generationClaim),
        )
          .catch(() => ({ status: "unverified" as const }));
        if (result.status === "occupied") return held("generation_occupied");
        if (
          result.status !== "confirmed" ||
          !sameGenerationClaim(result.claim, generationClaim)
        ) return held("admission_pending");
        if (!remainsAuthorized()) return held("authority_changed");
        if (scheduled && !scheduled(policy, deps.now(), ledger.occupied)) {
          return held("slot");
        }
        if (personal) {
          // An already-won claim cannot carry old disclosure permission across
          // the wait for admission. Keep that one-shot claim on refusal.
          const fresh = await personal.readGenerationDisclosure(account);
          if (fresh === null || fresh !== disclosure) {
            return held("ai_disclosure");
          }
          if (!remainsAuthorized()) return held("authority_changed");
          if (scheduled && !scheduled(policy, deps.now(), ledger.occupied)) {
            return held("slot");
          }
        }
        // Once claimed, a newly closed route stops generation without releasing the weekly claim.
        if (noRoute?.()) return held("no_publish_route");
        const input = {
          theme,
          tone: settings.preferredTone,
          materials: Object.freeze(materials),
          failurePolicy: "possibly_billed_stops" as const,
        };
        const generate = personal
          ? personal.prepareGeneration(input)
          : () => deps.generate(input);
        if (!generate) return held("ai_disclosure");
        try {
          draft = await generate();
        } catch {
          // The request may have reached the provider. Keep the claim and intent.
          return held("generation_pending");
        }
      } finally {
        await deps.budget.settle(budget.reservation, 0);
      }
      const source = materials.find(({ id }) => id === draft?.materialId);
      // First-slice grounding: only the selected approved sentence, with no extra assertions.
      if (!draft || !source || draft.body !== source.text) {
        return held("grounding");
      }
      const body = draft.body;
      if (!stillGrounded(source.id, body)) return held("grounding");
      if (personal?.allowScheduledBody?.(body) === false) {
        return held("url_quota_unbound");
      }
      if (!qualityAllowed(body, settings)) return held("quality");
      if (isDuplicate(ledger, source.id, body)) return held("duplicate");

      // One slot only; no catch-up or alternative slot if the first choice is unusable.
      const slot = scheduled
        ? scheduled(policy, deps.now(), ledger.occupied)
        : firstSlot(policy, deps.now(), ledger.occupied);
      if (!slot || Date.parse(slot.scheduledAt) >= policy.expiresAtMs) {
        return held("slot");
      }
      if (!remainsAuthorized()) return held("authority_changed");
      const candidate = {
        id: generationClaim.runId,
        account,
        consentId: policy.consentId,
        materialId: source.id,
        body,
        scheduledAt: slot.scheduledAt,
        weekFrom: policy.weekFrom,
        cycle,
      };
      const outcome = await admit(candidate, policy, generationClaim);
      if (outcome === "unknown" || outcome === "committed") {
        return held("admission_pending");
      }
      if (outcome === "refused") return held("admission_refused");
      return {
        status: "queued" as const,
        runId: candidate.id,
        reservationId: outcome.reservationId,
        scheduledAt: candidate.scheduledAt,
      };
    } catch {
      return held("unavailable");
    } finally {
      busy = false;
    }
  };
}
