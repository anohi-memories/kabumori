import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const configDir = dirname(fileURLToPath(import.meta.url));
const app = resolve(configDir, '../..');
const destination = process.argv[2];
if (!destination || !isAbsolute(destination)) throw Error('Specify a new absolute directory outside the product checkout');
const target = resolve(destination);
const checkout = resolve(app, '../..');
if (target === checkout || target.startsWith(`${checkout}/`)) throw Error('Preview must use a separate directory');
// mkdir without recursive: never consume or overwrite an existing project.
await mkdir(target);
const copied = [
  'qa/autopilot/entry.tsx', 'qa/autopilot/fixture.ts', 'qa/autopilot/route.ts',
  'src/components/ui.tsx', 'src/constants/theme.ts',
  ...['panel.tsx', 'screens.tsx', 'session.ts', 'contract.ts', 'wire.ts', 'start-flow.ts', 'port-types.ts'].map(name => `src/features/autopilot/${name}`),
];
for (const relative of copied) {
  await mkdir(dirname(join(target, relative)), { recursive: true });
  await copyFile(join(app, relative), join(target, relative));
}
for (const name of ['app.json', 'package.json', 'device-entry.js', 'metro.config.cjs']) {
  await copyFile(join(configDir, name), join(target, name === 'metro.config.cjs' ? 'metro.config.js' : name));
}
// Seed npm's resolution with the existing lock only (no application config or environment).
await copyFile(join(app, 'package-lock.json'), join(target, 'package-lock.json'));
await writeFile(join(target, 'tsconfig.json'), JSON.stringify({
  extends: 'expo/tsconfig.base', compilerOptions: { paths: { '@/*': ['./src/*'] }, allowImportingTsExtensions: true },
}, null, 2) + '\n');
console.log(target);
