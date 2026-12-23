const path = require('node:path');

if (process.env.POSTONA_QA_TARGET !== 'm4a-autopilot-offline') {
  throw new Error('Dedicated M4a QA target required');
}
const app = path.resolve(__dirname, '../..');
const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(app);
const baseResolve = config.resolver.resolveRequest ?? ((context, name, platform) => context.resolveRequest(context, name, platform));

config.resolver.resolveRequest = (context, name, platform) => {
  if (/^(?:@supabase\/|expo-router(?:\/|$))/.test(name)) {
    throw new Error('Live service and product router are unavailable in this QA target');
  }
  const result = baseResolve(context, name, platform);
  if (result.type === 'sourceFile') {
    const relative = path.relative(app, result.filePath).split(path.sep).join('/');
    const allowed = relative.startsWith('qa/autopilot/') ||
      relative.startsWith('src/features/autopilot/') ||
      relative === 'src/components/ui.tsx' || relative === 'src/constants/theme.ts';
    if ((relative.startsWith('src/') || relative.startsWith('qa/')) && !allowed ||
        /(^|\/)node_modules\/(?:@supabase|expo-router)\//.test(relative)) {
      throw new Error('Unexpected source module in M4a QA: ' + relative);
    }
  }
  return result;
};
module.exports = config;
