import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hash, requireSafe } from './policy.mjs';

export const app = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const git = (...args) => execFileSync('git', ['--no-optional-locks', '--no-lazy-fetch', ...args], {
  cwd: app, maxBuffer: 32 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'], encoding: 'utf8',
}).trimEnd();

export function assertRevision(status, current, requested) {
  requireSafe(!status, 'DIRTY');
  requireSafe(current === requested, 'HEAD_MOVED');
}

export function verifyClean(head) {
  const status = git('status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none');
  assertRevision(status, git('rev-parse', 'HEAD'), head);
}

// Same sources as supabase/preflight/managed_disposable/cli.ts:14–24.
// Extract only host matches, never the SQL or dotenv. A changed inventory needs review.
export function productionRefs(head) {
  const found = git('grep', '-h', '-I', '-o', '-E', '[a-z0-9]{20}[.]supabase[.]co', head,
    '--', ':(top,glob)supabase/migrations/*.sql');
  const hosts = [...new Set(found.toLowerCase().split('\n').filter(Boolean))].sort();
  requireSafe(hosts.length > 0 && hash(hosts.join('\n') + '\n') === 'b857ce6ee6f99156eea5c980dd1a62a3b98cb9976c05adb40ba345cf9f7ca23e', 'PRODUCTION_UNVERIFIED');
  return new Set(hosts.map((host) => host.split('.')[0]));
}

export function snapshot() {
  const head = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', head + '^{tree}');
  const prefix = git('rev-parse', '--show-prefix');
  requireSafe(/^[a-f0-9]{40}$/u.test(head) && prefix === 'apps/social-mobile/', 'WRONG_APP');
  verifyClean(head);
  const deny = productionRefs(head);
  const files = new Map();
  // No archive, working files, local credentials, native build output, or copied dependencies.
  const paths = ['src', 'plugins', 'app.json', 'package.json', 'package-lock.json', 'tsconfig.json'];
  const entries = git('ls-tree', '-r', '-z', head, '--', ...paths).split('\0').filter(Boolean);
  for (const line of entries) {
    const [metadata, path] = line.split('\t');
    const [mode, kind, oid] = metadata.split(' ');
    requireSafe(kind === 'blob' && mode === '100644' && /^[a-zA-Z0-9_./()[\]-]+$/u.test(path) &&
      !path.split('/').some((part) => part.startsWith('.')) &&
      !/(?:credential[s]?\.json|secret|keychain|\.pem$|\.p12$|\.key$)/iu.test(path) &&
      /^(?:src\/.+\.tsx?|plugins\/.+\.js|(?:app|package|package-lock|tsconfig)\.json)$/u.test(path), 'SOURCE_PATH');
    files.set(path, gitBlob(oid));
  }
  requireSafe(paths.every((name) => files.has(name) || [...files.keys()].some((path) => path.startsWith(name + '/'))), 'SOURCE_MISSING');
  return { files, head, tree, deny };
}

function gitBlob(oid) {
  const data = execFileSync('git', ['--no-lazy-fetch', 'cat-file', 'blob', oid], { cwd: app, stdio: ['ignore', 'pipe', 'pipe'] });
  return new TextDecoder('utf8', { fatal: true }).decode(data);
}
