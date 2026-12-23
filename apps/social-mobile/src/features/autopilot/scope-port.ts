import type { AutopilotPort } from './port-types.ts';

// Reject old responses as well as unsent calls after a host scope changes.
// The host also remounts its keyed panel, so no former state is retained.
export function scopedAutopilotPort(port: AutopilotPort, isCurrent: () => boolean): AutopilotPort {
  async function guarded<T>(call: () => Promise<T>): Promise<T> {
    if (!isCurrent()) throw new Error('AUTOPILOT_SCOPE_CHANGED');
    const reply = await call();
    if (!isCurrent()) throw new Error('AUTOPILOT_SCOPE_CHANGED');
    return reply;
  }
  return {
    readOverview: () => guarded(() => port.readOverview()),
    readPosts: (from, to) => guarded(() => port.readPosts(from, to)),
    saveSettingsWithConsent: (input) => guarded(() => port.saveSettingsWithConsent(input)),
    enable: (provider) => guarded(() => port.enable(provider)),
    disable: (provider) => guarded(() => port.disable(provider)),
    setStopped: (scope, stopped) => guarded(() => port.setStopped(scope, stopped)),
  };
}
