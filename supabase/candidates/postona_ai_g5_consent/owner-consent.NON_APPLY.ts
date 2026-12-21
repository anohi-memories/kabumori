// Source candidate only. Inputs marked locked are internal transaction observations.
export type Scope = Readonly<{
  ownerId: string;
  workspaceId: string;
  accountId: string;
}>;

export type Connection = Readonly<{
  scope: Scope;
  xUserId: string;
  generation: string;
}>;

export type Settings = Readonly<{
  scope: Scope;
  version: bigint;
  revocationVersion: bigint;
  activeApprovalId: string | null;
  pendingOffId: string | null;
}>;

export type Approval = Readonly<{
  id: string;
  connection: Connection;
  settingsVersion: bigint;
  revocationVersion: bigint;
  lifecycleVersion: bigint;
  contentRevision: string;
  weekFrom: string;
  expiresAtMs: number;
}>;

// Supplied after the adopted fences are held and retained through the caller's write.
// null represents unavailable evidence. No HTTP/role/DB adapter is registered.
export type LockedAuthority = Readonly<{
  scope: Scope;
  ownerAccess: "verified_lifecycle_owner" | "unavailable";
  lifecycle: "active" | "blocked" | "unknown";
  lifecycleVersion: bigint;
  commonStop: "clear" | "stopped" | "unknown";
  connection: Connection | null;
  // Existing settings row's updated_at, as an exact UTC microsecond revision.
  contentRevision: string | null;
  settings: Settings | null;
  nowMs: number;
}>;

type OwnerAction = Readonly<{
  actorId: string;
  action: "explicit_ai_approve" | "explicit_ai_off";
}>;

export type Terms = Readonly<{
  connection: Connection;
  settingsVersion: bigint;
  revocationVersion: bigint;
  lifecycleVersion: bigint;
  contentRevision: string;
  weekFrom: string;
  expiresAtMs: number;
}>;

type SaveBinding = Readonly<{
  scope: Scope;
  approvalId: string;
  generation: string;
  settingsVersion: bigint;
  revocationVersion: bigint;
  lifecycleVersion: bigint;
  weekFrom: string;
}>;

const maxBigint = 9223372036854775807n;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const generationHash = /^[0-9a-f]{64}$/u;
const utcMicroseconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u;

function pgVersion(value: bigint, minimum: bigint) {
  return typeof value === "bigint" && value >= minimum && value <= maxBigint;
}

function sameScope(a: Scope, b: Scope) {
  return !!a.ownerId && !!a.workspaceId && !!a.accountId &&
    a.ownerId === b.ownerId && a.workspaceId === b.workspaceId &&
    a.accountId === b.accountId;
}

function ownedSettings(scope: Scope, locked: LockedAuthority | null) {
  const settings = locked?.settings;
  return locked?.ownerAccess === "verified_lifecycle_owner" && settings &&
      sameScope(locked.scope, scope) && sameScope(settings.scope, scope) &&
      pgVersion(settings.version, 1n) &&
      pgVersion(settings.revocationVersion, 0n)
    ? settings
    : null;
}

function matchesConnection(
  current: Connection,
  expected: Connection,
  scope: Scope,
) {
  return sameScope(current.scope, scope) && sameScope(expected.scope, scope) &&
    !!current.xUserId && current.xUserId === expected.xUserId &&
    generationHash.test(current.generation) &&
    current.generation === expected.generation;
}

function currentTerms(
  locked: LockedAuthority,
  settings: Settings,
  terms: Terms,
) {
  const { nowMs, lifecycleVersion, contentRevision, connection, scope } =
    locked;
  const weekStart = Date.parse(terms.weekFrom + "T00:00:00+09:00");
  const jstDay = new Date(weekStart + 9 * 3600000);
  const end = weekStart + 7 * 86400000;
  return locked.lifecycle === "active" && locked.commonStop === "clear" &&
    settings.pendingOffId === null && pgVersion(lifecycleVersion, 1n) &&
    lifecycleVersion === terms.lifecycleVersion &&
    !!connection && matchesConnection(connection, terms.connection, scope) &&
    !!contentRevision && utcMicroseconds.test(contentRevision) &&
    Number.isFinite(Date.parse(contentRevision)) &&
    contentRevision === terms.contentRevision &&
    settings.version === terms.settingsVersion &&
    settings.revocationVersion === terms.revocationVersion &&
    /^\d{4}-\d{2}-\d{2}$/u.test(terms.weekFrom) &&
    Number.isFinite(weekStart) &&
    jstDay.toISOString().slice(0, 10) === terms.weekFrom &&
    jstDay.getUTCDay() === 1 &&
    Number.isSafeInteger(nowMs) && Number.isSafeInteger(terms.expiresAtMs) &&
    weekStart <= nowMs && nowMs < terms.expiresAtMs && terms.expiresAtMs <= end;
}

// The owner writer must insert this immutable approval and set the active pointer
// together, in the same transaction that supplied authority and candidateIdUsed.
// confirmed is the explicit server-verified confirmation, candidateId comes from the issuer.
export function planOwnerIssue(
  scope: Scope,
  locked: LockedAuthority | null,
  actor: OwnerAction | null,
  confirmed: Terms,
  candidateId: string,
  candidateIdUsed: boolean | null,
) {
  const settings = ownedSettings(scope, locked);
  if (
    !settings || !locked || actor?.action !== "explicit_ai_approve" ||
    actor.actorId !== scope.ownerId || !uuid.test(candidateId) ||
    settings.activeApprovalId === candidateId || candidateIdUsed !== false ||
    !currentTerms(locked, settings, confirmed) || !locked.connection ||
    !locked.contentRevision
  ) return null;
  const approval: Approval = {
    id: candidateId,
    connection: structuredClone(locked.connection),
    settingsVersion: settings.version,
    revocationVersion: settings.revocationVersion,
    lifecycleVersion: locked.lifecycleVersion,
    contentRevision: locked.contentRevision,
    weekFrom: confirmed.weekFrom,
    expiresAtMs: confirmed.expiresAtMs,
  };
  return { approval, settings: { ...settings, activeApprovalId: approval.id } };
}

// The verified owner can revoke a proven scope even if posting is stopped or
// disconnected. An unresolved OFF keeps readers fenced until exact readback.
export function planOwnerOff(
  scope: Scope,
  locked: LockedAuthority | null,
  actor: OwnerAction | null,
  pendingOperationId: string,
): Settings | null {
  const settings = ownedSettings(scope, locked);
  if (
    !settings || !locked ||
    (locked.lifecycle !== "active" && locked.lifecycle !== "blocked") ||
    actor?.action !== "explicit_ai_off" ||
    actor.actorId !== scope.ownerId || !uuid.test(pendingOperationId) ||
    settings.pendingOffId !== pendingOperationId ||
    settings.revocationVersion === maxBigint
  ) return null;
  return {
    ...settings,
    revocationVersion: settings.revocationVersion + 1n,
    activeApprovalId: null,
    pendingOffId: null,
  };
}

// Pure decision for the lifecycle owner's internal read in the G3 save
// transaction. approval comes from a separate immutable row lookup under the
// same fence as settings, never reconstructed from expected or current settings.
export function readOwnerSaveConsent(
  expected: SaveBinding,
  locked: LockedAuthority | null,
  approval: Approval | null,
) {
  const settings = ownedSettings(expected.scope, locked);
  if (
    !settings || !locked || !approval || !uuid.test(approval.id) ||
    settings.activeApprovalId !== approval.id ||
    expected.approvalId !== approval.id ||
    expected.generation !== approval.connection.generation ||
    expected.settingsVersion !== approval.settingsVersion ||
    expected.revocationVersion !== approval.revocationVersion ||
    expected.lifecycleVersion !== approval.lifecycleVersion ||
    expected.weekFrom !== approval.weekFrom ||
    !currentTerms(locked, settings, approval)
  ) return null;
  return {
    settingsVersion: settings.version.toString(),
    approvedSettingsVersion: approval.settingsVersion.toString(),
    revocationVersion: settings.revocationVersion.toString(),
    lifecycleVersion: locked.lifecycleVersion.toString(),
  };
}
