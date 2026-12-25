import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { lstatSync, realpathSync } from 'node:fs';
import { resolve, join, dirname, isAbsolute, basename, sep } from 'node:path';
import { connect, postX, postThreads, gates } from './gates.mjs';

export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
export function requireSafe(test, error) {
  if (!test) throw new Error(error);
}

export function profileOf(names, callback) {
  requireSafe(Array.isArray(names) && new Set(names).size === names.length, 'SWITCH_LIST');
  for (const key of names) requireSafe(typeof key === 'string' && Object.hasOwn(gates, key), 'UNKNOWN_SWITCH');
  const x = names.includes(postX);
  const threads = names.includes(postThreads);
  requireSafe(!(x && threads), 'TWO_SENDERS');
  requireSafe(names.every((key) => [connect, postX, postThreads].includes(key)), 'CLOSED_SWITCH');
  requireSafe(names.includes(connect) === Boolean(callback), 'CALLBACK_SWITCH');
  requireSafe(!threads || Boolean(callback), 'THREADS_CALLBACK_REQUIRED');
  return x ? 'x' : threads ? 'threads' : 'first';
}

// Match the repository preflight policy. Never accept an arbitrary HTTPS alias
// for a project, a normalized alternative spelling, or an unknown production set.
export function validate(data, deny, original) {
  requireSafe(data && Object.getPrototypeOf(data) === Object.prototype &&
    Object.keys(data).every((k) => ['name', 'bundleId', 'url', 'publicKey', 'callback', 'switches', 'output'].includes(k)), 'INPUT');
  const { name, bundleId, url, publicKey, callback, switches } = data;
  requireSafe(typeof name === 'string' && /^[\p{L}\p{N} ._-]{1,35}$/u.test(name) &&
    name.trim() === name && name !== original.name && !/production|本番|secret|sb_|eyJ/iu.test(name), 'NAME');
  requireSafe(typeof bundleId === 'string' && bundleId.length <= 128 &&
    /^(?:[a-z][a-z0-9-]*\.){2,}staging$/u.test(bundleId) &&
    !/(?:^|\.)(?:prod|production|example|yourcompany|placeholder|change-?me|apple|expo|todo|unknown)(?:\.|$)/u.test(bundleId) &&
    bundleId !== original.ios?.bundleIdentifier && bundleId !== original.android?.package, 'BUNDLE_ID');
  requireSafe(typeof publicKey === 'string' && /^sb_publishable_[A-Za-z0-9_-]{10,128}$/u.test(publicKey) &&
    !/secret|service[_-]?role|private[_-]?key|bearer|eyJ[A-Za-z0-9_-]{6,}/iu.test(publicKey), 'PUBLIC_KEY');
  requireSafe(deny.size > 0, 'NO_PRODUCTION_REFERENCE');
  const match = typeof url === 'string' && /^https:\/\/([a-z0-9]{20})\.supabase\.co$/u.exec(url);
  const local = typeof url === 'string' && /^https?:\/\/127\.0\.0\.1(?::[1-9][0-9]{0,4})?$/u.test(url);
  const synthetic = typeof url === 'string' && /^https:\/\/[a-z][a-z0-9-]{0,60}\.invalid$/u.test(url);
  requireSafe((local || synthetic || (match && !deny.has(match[1]))) && new URL(url).origin === url, 'TARGET');
  if (callback !== undefined) {
    requireSafe(typeof callback === 'string' &&
      /^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,63}\/[a-zA-Z0-9/_-]+$/u.test(callback), 'CALLBACK');
    const { hostname, href } = new URL(callback);
    requireSafe(href === callback && !isIP(hostname) &&
      hostname.split('.').every((label) => /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$|^[a-z0-9]$/u.test(label)) &&
      (hostname.endsWith('.invalid') || hostname.split('.').includes('staging')) &&
      !/(?:^|\.)(?:prod|production|supabase)(?:\.|$)/u.test(hostname) &&
      ![...deny].some((id) => hostname.includes(id)), 'CALLBACK_HOST');
  }
  return profileOf(switches, callback);
}

// Require a fresh leaf. Resolve aliases first, including /tmp on macOS. Never
// follow an existing destination, even a dangling symlink or an empty folder.
export function outputPath(path) {
  requireSafe(typeof path === 'string' && isAbsolute(path) && resolve(path) === path &&
    /^[\p{L}\p{N}_ ./-]+$/u.test(path) && !path.split(sep).some((s) => s.startsWith('.')), 'OUTPUT_PATH');
  const parent = realpathSync(dirname(path));
  const actual = join(parent, basename(path));
  requireSafe(!lstatSync(actual, { throwIfNoEntry: false }), 'OUTPUT_EXISTS');
  for (let dir = parent; ; dir = dirname(dir)) {
    for (const entry of ['.git', 'HEAD', 'GIT_DIR']) {
      requireSafe(!lstatSync(join(dir, entry), { throwIfNoEntry: false }), 'OUTPUT_IN_GIT');
    }
    if (dir === dirname(dir)) break;
  }
  return actual;
}
