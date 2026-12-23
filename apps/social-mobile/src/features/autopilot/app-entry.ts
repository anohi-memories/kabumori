import { loginSessionIdOf } from '../../domain/service-enrollment.ts';

// Source candidate only. Both the home entry and direct route use this gate.
export const POSTONA_AUTOPILOT_APP_ENABLED = false as const;

type ScopeInput = {
  session: { user: { id: string; is_anonymous?: boolean }; access_token: string } | null;
  status: string;
  verifiedWorkspaceId: string | null;
  snapshotPersonalId: string | null;
  selectedBrandId: string | null;
};

export type AppScope = { brand: string; sessionKey: string };

/** Only the current login's verified personal brand can be selected. */
export function autopilotScope(input: ScopeInput): AppScope | null {
  const { session, status, verifiedWorkspaceId, snapshotPersonalId, selectedBrandId } = input;
  if (
    !session || session.user.is_anonymous === true || status !== 'ready' ||
    !verifiedWorkspaceId || verifiedWorkspaceId !== snapshotPersonalId ||
    verifiedWorkspaceId !== selectedBrandId
  ) return null;
  const loginId = loginSessionIdOf(session.user.id, session.access_token);
  return loginId
    ? { brand: verifiedWorkspaceId, sessionKey: JSON.stringify([session.user.id, loginId]) }
    : null;
}
