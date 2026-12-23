const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
const resolve = config.resolver.resolveRequest ?? ((context, name, platform) => context.resolveRequest(context, name, platform));
const permitted = new Set([
  'device-entry.js', 'qa/autopilot/entry.tsx', 'qa/autopilot/fixture.ts', 'qa/autopilot/route.ts',
  'src/components/ui.tsx', 'src/constants/theme.ts',
  ...['panel.tsx', 'screens.tsx', 'session.ts', 'contract.ts', 'wire.ts', 'start-flow.ts'].map(name => `src/features/autopilot/${name}`),
]);
config.resolver.resolveRequest = (context, name, platform) => {
  if (/^(?:@supabase\/|expo-router(?:\/|$)|expo-notifications(?:\/|$)|expo-updates(?:\/|$))/.test(name)) {
    throw new Error('Product service is unavailable in the offline preview');
  }
  const result = resolve(context, name, platform);
  if (result.type === 'sourceFile') {
    // SDK57 supplies the asset registry as an in-memory virtual module.
    if (result.filePath === '\0polyfill:assets-registry') return result;
    const relative = path.relative(__dirname, result.filePath).split(path.sep).join('/');
    if (!relative.startsWith('node_modules/') && !permitted.has(relative)) {
      throw new Error(`Unexpected preview module: ${relative}`);
    }
  }
  return result;
};
module.exports = config;
