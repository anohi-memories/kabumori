import type { Overview } from './wire.ts';
import type { AutopilotPort, MutationResult, StartInput } from './port-types.ts';
export type { StartInput } from './port-types.ts';

export type RefusalKind = 'save_failed' | 'enable_failed' | 'write_failed';
export type StartResult =
  | { kind: 'read_back' | 'uncertain_read_back'; overview: Overview }
  | { kind: RefusalKind; overview: Overview | null; code: string }
  | { kind: 'read_failed'; overview: null };
type Reader = Pick<AutopilotPort, 'readOverview'>;
export type StartPort = Pick<AutopilotPort, 'saveSettingsWithConsent' | 'enable' | 'readOverview'>;

async function readOnce(port: Reader, uncertain: boolean): Promise<StartResult> {
  try {
    return {
      kind: uncertain ? 'uncertain_read_back' : 'read_back',
      overview: await port.readOverview(),
    };
  } catch {
    return { kind: 'read_failed', overview: null };
  }
}
async function readAfterRefusal(
  port: Reader,
  kind: RefusalKind,
  code: string,
  target?: StartInput['provider'],
): Promise<StartResult> {
  let overview: Overview | null = null;
  try {
    overview = await port.readOverview();
  } catch { /* keep refusal and no confirmed state */ }
  // A known ON refusal cannot be announced as ON even if a contradictory
  // snapshot (e.g. simultaneous operation) reports running for that target.
  if (
    kind === 'enable_failed' &&
    overview?.providers.some((row) => row.provider === target && row.state === 'running')
  ) overview = null;
  return { kind, code, overview };
}
async function safelyWrite(run: () => Promise<MutationResult>): Promise<MutationResult> {
  try {
    return await run();
  } catch {
    return { kind: 'unknown' };
  }
}
export async function writeAndRead(
  port: Reader,
  run: () => Promise<MutationResult>,
): Promise<StartResult> {
  const result = await safelyWrite(run);
  if (result.kind === 'refused') return readAfterRefusal(port, 'write_failed', result.code);
  return readOnce(port, result.kind === 'unknown');
}
export async function startAutopilot(
  port: StartPort,
  input: StartInput,
  changeOnly = false,
): Promise<StartResult> {
  const saved = await safelyWrite(() => port.saveSettingsWithConsent(input));
  if (saved.kind === 'refused') return readAfterRefusal(port, 'save_failed', saved.code);
  if (saved.kind === 'unknown') return readOnce(port, true);
  if (changeOnly) return readOnce(port, false);
  const enabled = await safelyWrite(() => port.enable(input.provider));
  if (enabled.kind === 'refused') {
    return readAfterRefusal(port, 'enable_failed', enabled.code, input.provider);
  }
  return readOnce(port, enabled.kind === 'unknown');
}
