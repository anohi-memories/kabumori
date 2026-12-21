// QA-only in-memory model of permission to provide data to a third-party AI.
export const qaDataKinds = {
  saved_themes: '保存済みのテーマ（合成）',
  approved_style: '確認済みの文体（合成）',
} as const;

type DataKind = keyof typeof qaDataKinds;
type Feature = 'scheduled_generation' | 'consult' | 'manual_draft';
type Scope = Readonly<{
  userId: string;
  workspaceId: string;
  socialAccountId: string;
  connectionGeneration: string;
}>;

export type QaAiDisclosure = Readonly<{
  verification: 'verified_synthetic' | 'unverified';
  feature: Feature;
  providerId?: string;
  providerLabel?: string;
  disclosureVersion?: string;
  retentionLabel?: string;
  dataKinds?: readonly DataKind[];
}>;

export type QaAiPermission = Readonly<{
  scope: Scope;
  feature: Feature;
  providerId: string;
  providerLabel: string;
  disclosureVersion: string;
  retentionLabel: string;
  dataKinds: readonly DataKind[];
}>;

const scheduled = 'scheduled_generation';
const present = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const same = (a: QaAiPermission | null | undefined, b: QaAiPermission | null | undefined): boolean =>
  !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

export function createQaAiPermissions(readScope: () => Scope) {
  let disclosure: QaAiDisclosure | null = null;
  let pending: QaAiPermission | null = null;
  const active = new Map<Feature, QaAiPermission>();
  const recorded: QaAiPermission[] = [];

  function snapshot(input: QaAiDisclosure | null): QaAiPermission | null {
    if (input?.verification !== 'verified_synthetic') return null;
    const scope = readScope();
    const { providerId, providerLabel, disclosureVersion, retentionLabel, dataKinds } = input;
    if (!Object.values(scope).every(present) || !present(providerId) || !present(providerLabel)
      || !present(disclosureVersion) || !present(retentionLabel) || !dataKinds?.length
      || new Set(dataKinds).size !== dataKinds.length
      || !dataKinds.every((kind) => Object.hasOwn(qaDataKinds, kind))) return null;
    return Object.freeze({
      scope: Object.freeze({ ...scope }),
      feature: input.feature,
      providerId,
      providerLabel,
      disclosureVersion,
      retentionLabel,
      dataKinds: Object.freeze([...dataKinds].sort()),
    });
  }

  function current() {
    return disclosure?.feature === scheduled ? snapshot(disclosure) : null;
  }

  function scopeOrDisclosureChanged() {
    const next = current();
    // Once invalidated, an older disclosure or account's return requires a new choice.
    if (!same(active.get(scheduled), next)) active.delete(scheduled);
    if (!same(pending, next)) pending = null;
  }

  function isPending(displayed: QaAiPermission) {
    return pending === displayed && same(displayed, current());
  }

  function record(permission: QaAiPermission) {
    active.set(permission.feature, permission);
    recorded.push(permission);
  }

  return {
    setDisclosure(next: QaAiDisclosure | null) {
      disclosure = next ? {
        ...next,
        dataKinds: next.dataKinds ? [...next.dataKinds] : undefined,
      } : null;
      scopeOrDisclosureChanged();
    },
    scopeOrDisclosureChanged,
    read() {
      const available = current();
      const grant = active.get(scheduled);
      if (!available) return { kind: 'unavailable' } as const;
      if (grant && same(grant, available)) return { kind: 'permitted', grant } as const;
      return { kind: 'needs_permission' } as const;
    },
    open(): QaAiPermission | null {
      const available = current();
      if (!available || same(active.get(scheduled), available)) return null;
      if (same(pending, available)) return pending;
      pending = available;
      return pending;
    },
    isPending,
    decide(displayed: QaAiPermission, allowed: boolean): boolean {
      if (!isPending(displayed)) return false;
      pending = null;
      if (allowed) record(displayed);
      return true;
    },
    revoke(grant: QaAiPermission) {
      if (active.get(scheduled) === grant) active.delete(scheduled);
    },
    recorded: () => [...recorded],
    seedOtherFeatureForTest(input: QaAiDisclosure) {
      if (input.feature !== 'consult' && input.feature !== 'manual_draft') return false;
      const permission = snapshot(input);
      if (!permission) return false;
      if (!same(active.get(input.feature), permission)) record(permission);
      return true;
    },
  };
}
