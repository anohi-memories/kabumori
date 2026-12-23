import type { Overview, Provider, Settings } from './contract.ts';

export type StartInput = { provider: Provider; settings: Settings; expectedSettingsVersion: number };

// Local interface for the design's three operations. M4a supplies only a
// simulated implementation; the server will own the canonical terms hash.
export interface StartPort {
  saveSettingsWithConsent(input: StartInput): Promise<void>;
  enable(provider: Provider): Promise<void>;
  readOverview(): Promise<Overview>;
}

export type StartResult =
  | { kind: 'read_back'; overview: Overview }
  | { kind: 'save_failed' | 'enable_failed' | 'read_failed'; overview: null };

export async function startAutopilot(port: StartPort, input: StartInput): Promise<StartResult> {
  try {
    await port.saveSettingsWithConsent(input);
  } catch {
    return { kind: 'save_failed', overview: null };
  }
  try {
    await port.enable(input.provider);
  } catch {
    return { kind: 'enable_failed', overview: null };
  }
  try {
    return { kind: 'read_back', overview: await port.readOverview() };
  } catch {
    return { kind: 'read_failed', overview: null };
  }
}
