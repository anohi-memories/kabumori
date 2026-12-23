import { registerRootComponent } from 'expo';
import { AutopilotQa } from './qa/autopilot/entry';

// The release preview is entirely fixture-driven. Refuse network entry
// points even if a future UI change accidentally tries to use them.
function offline() {
  throw new Error('Offline preview: network disabled');
}
globalThis.fetch = offline;
globalThis.XMLHttpRequest = offline;
globalThis.WebSocket = offline;
registerRootComponent(AutopilotQa);
