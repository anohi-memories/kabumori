const path = require('node:path');
if (process.env.POSTONA_QA_TARGET !== 'm5-autopilot-local-rig') throw new Error('Dedicated local rig required');
const app = path.resolve(__dirname, '../..');
const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(app);
const baseResolve = config.resolver.resolveRequest ?? ((context, name, platform) => context.resolveRequest(context, name, platform));
config.resolver.resolveRequest = (context, name, platform) => {
  if (/^(?:@supabase\/|expo-router(?:\/|$))/.test(name)) throw new Error('Product router/auth unavailable');
  const result = baseResolve(context, name, platform);
  if (result.type === 'sourceFile') {
    const relative = path.relative(app, result.filePath).split(path.sep).join('/');
    const allowed = relative.startsWith('qa/autopilot-live/') || relative.startsWith('src/features/autopilot/') ||
      relative === 'src/components/ui.tsx' || relative === 'src/constants/theme.ts';
    if (((relative.startsWith('src/') || relative.startsWith('qa/')) && !allowed) ||
        /(^|\/)node_modules\/(?:@supabase|expo-router)\//.test(relative)) throw new Error('Unexpected QA module: ' + relative);
  }
  return result;
};
module.exports = config;
