// Isolated Personal v2 X start policy. No product-plan resolver is registered.
import { jstDateOf } from "../../../apps/social-mobile/src/domain/schedule-planner.ts";
import { hasExplicitPreviewLink } from "../../functions/_shared/brand/brand_post_generator.ts";
import type { CurrentAuthority } from "./durable-consent-worker.NON_APPLY.ts";

export type PersonalXPostingEntitlement = Readonly<{
  mode: "synthetic_verified";
  ownerId: string;
  workspaceId: string;
  xUserId: string;
  lifecycleVersion: string;
  plainDailyLimit: 0 | 5;
  urlDailyLimit: null;
}>;

export type PersonalXDailyUsage = Readonly<{
  mode: "synthetic_complete";
  ownerId: string;
  jstDay: string;
  plain: number;
  url: number;
}>;

export type SyntheticDailyPublicationRead = Readonly<{
  mode: "synthetic_complete";
  publication: "immediate_auto_publish" | "draft" | "scheduled_reservation";
  destinations: readonly ("x" | "threads")[];
  urlRoute: "unavailable" | "possible" | "unknown";
  occurrence: Readonly<{ id: string; scheduledAt: string }>;
  scope: Pick<
    CurrentAuthority,
    | "ownerId"
    | "workspaceId"
    | "accountId"
    | "xUserId"
    | "credentialGeneration"
    | "lifecycleVersion"
    | "settingsVersion"
  >;
  observedAtMs: number;
  usage: PersonalXDailyUsage | null;
}>;

/** An optimization only. The locked start path still determines eligibility and debits. */
export function noSyntheticXPublicationRoute(
  observed: SyntheticDailyPublicationRead | null,
  occurrence: SyntheticDailyPublicationRead["occurrence"],
  current: CurrentAuthority,
  entitlement: PersonalXPostingEntitlement | null,
): boolean {
  return entitlement?.plainDailyLimit === 5 &&
    observed?.mode === "synthetic_complete" &&
    observed.publication === "immediate_auto_publish" &&
    observed.destinations.length === 1 && observed.destinations[0] === "x" &&
    observed.urlRoute === "unavailable" &&
    observed.occurrence.id === occurrence.id &&
    observed.occurrence.scheduledAt === occurrence.scheduledAt &&
    observed.scope.ownerId === current.ownerId &&
    observed.scope.workspaceId === current.workspaceId &&
    observed.scope.accountId === current.accountId &&
    observed.scope.xUserId === current.xUserId &&
    observed.scope.credentialGeneration === current.credentialGeneration &&
    observed.scope.lifecycleVersion === current.lifecycleVersion &&
    observed.scope.settingsVersion === current.settingsVersion &&
    Number.isSafeInteger(current.nowMs) &&
    observed.observedAtMs === current.nowMs &&
    observed.usage?.mode === "synthetic_complete" &&
    observed.usage.ownerId === current.ownerId &&
    observed.usage.jstDay === jstDateOf(current.nowMs) &&
    observed.usage.plain === entitlement.plainDailyLimit &&
    Number.isSafeInteger(observed.usage.url) && observed.usage.url >= 0;
}

export function verifiedPersonalXPosting(
  entitlement: PersonalXPostingEntitlement | null | undefined,
  current: CurrentAuthority,
) {
  return entitlement?.mode === "synthetic_verified" &&
      entitlement.ownerId === current.ownerId &&
      entitlement.workspaceId === current.workspaceId &&
      entitlement.xUserId === current.xUserId &&
      entitlement.lifecycleVersion === current.lifecycleVersion &&
      (entitlement.plainDailyLimit === 0 ||
        entitlement.plainDailyLimit === 5) &&
      entitlement.urlDailyLimit === null
    ? entitlement
    : null;
}

// Only the complete raw ASCII address gets the plain-text exception.
const standaloneEmail =
  /^(?=[A-Za-z0-9_.+-]{1,64}@)[A-Za-z0-9_+-]+(?:\.[A-Za-z0-9_+-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/u;

export function personalXPostingClass(body: string): "plain" | "url" {
  if (body.length <= 254 && standaloneEmail.exec(body)?.[0] === body) {
    return "plain";
  }
  const text = body.normalize("NFKC");
  // Treat URL-like domains as links conservatively, including bare domains.
  // The production X entity classifier is a separate unbound dependency.
  return hasExplicitPreviewLink(text) ||
      /[a-z][a-z0-9+.-]*:\/\/|\b\d{1,3}(?:\.\d{1,3}){3}\b|[\p{L}\p{N}][\p{L}\p{N}-]*\.\p{L}[\p{L}\p{N}-]*/iu
        .test(
          text,
        )
    ? "url"
    : "plain";
}

/** A definitive full plain quota. Other debit refusals carry no history reason. */
export function personalXPlainQuotaReached(
  body: string,
  atMs: number,
  entitlement: PersonalXPostingEntitlement | null,
  usage: PersonalXDailyUsage | null,
): boolean {
  return entitlement?.plainDailyLimit === 5 &&
    usage?.mode === "synthetic_complete" &&
    usage.ownerId === entitlement.ownerId &&
    Number.isSafeInteger(atMs) && usage.jstDay === jstDateOf(atMs) &&
    usage.plain === entitlement.plainDailyLimit &&
    personalXPostingClass(body) === "plain";
}

export function personalXStartDebit(
  body: string,
  startedAtMs: number,
  entitlement: PersonalXPostingEntitlement | null,
  usage: PersonalXDailyUsage | null | undefined,
) {
  const category = personalXPostingClass(body);
  if (
    !entitlement || !Number.isSafeInteger(startedAtMs) ||
    usage?.mode !== "synthetic_complete" ||
    usage.ownerId !== entitlement.ownerId
  ) return null;
  const jstDay = jstDateOf(startedAtMs);
  const limit = category === "url"
    ? entitlement.urlDailyLimit
    : entitlement.plainDailyLimit;
  const used = usage[category];
  if (
    usage.jstDay !== jstDay || limit === null ||
    !Number.isSafeInteger(used) || used < 0 || used >= limit
  ) return null;
  return Object.freeze({
    ownerId: entitlement.ownerId,
    jstDay,
    startedAtMs,
    category,
    slot: used + 1,
  });
}
