import type { Overview } from './wire.ts';
import type { AutopilotPort, MutationResult, StartInput } from './port.ts';
export type { StartInput } from './port.ts';

export type StartResult =
  | { kind: 'read_back' | 'uncertain_read_back'; overview: Overview }
  | { kind: 'save_failed' | 'enable_failed' | 'write_failed'; overview: null; code: string }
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
  if (result.kind === 'refused') return { kind: 'write_failed', overview: null, code: result.code };
  return readOnce(port, result.kind === 'unknown');
}
export async function startAutopilot(
  port: StartPort,
  input: StartInput,
  changeOnly = false,
): Promise<StartResult> {
  const saved = await safelyWrite(() => port.saveSettingsWithConsent(input));
  if (saved.kind === 'refused') return { kind: 'save_failed', overview: null, code: saved.code };
  // Lost save response must not lead to enable. Never retry a mutation.
  if (saved.kind === 'unknown') return readOnce(port, true);
  if (changeOnly) return readOnce(port, false);
  const enabled = await safelyWrite(() => port.enable(input.provider));
  if (enabled.kind === 'refused') {
    return { kind: 'enable_failed', overview: null, code: enabled.code };
  }
  return readOnce(port, enabled.kind === 'unknown');
}
