import type { Overview, PostsResult, Provider, Settings, StopScope } from './wire.ts';

export type StartInput = {
  provider: Provider;
  settings: Settings;
  expectedSettingsVersion: number;
  termsVersion: string;
};
export type MutationResult = { kind: 'applied' | 'unknown' } | { kind: 'refused'; code: string };
export interface AutopilotPort {
  readOverview(): Promise<Overview>;
  readPosts(from: string, to: string): Promise<PostsResult>;
  saveSettingsWithConsent(input: StartInput): Promise<MutationResult>;
  enable(provider: Provider): Promise<MutationResult>;
  disable(provider: Provider): Promise<MutationResult>;
  setStopped(scope: StopScope, stopped: boolean): Promise<MutationResult>;
}
