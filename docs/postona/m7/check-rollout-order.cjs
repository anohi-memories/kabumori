// Run from repository root with Node and the app's installed TypeScript. No DB or network.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const ts = require(path.resolve('apps/social-mobile/node_modules/typescript'));
const read = file => fs.readFileSync(file, 'utf8');
const root = 'supabase/functions';
const doc = read('docs/postona/m7/rollout-order.md');
const calls = new Set();
const seen = new Set();
const rpc = name => calls.add('public.' + name);

// Dynamic HTTP calls use a constant map or a helper whose first argument is the function.
// For account removal, deps.rpc('preview', ...) is a local operation key (mapped by http.ts).
function scan(file) {
  if (seen.has(file)) return;
  seen.add(file);
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  assert.equal(source.parseDiagnostics.length, 0, file);
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const spec = node.moduleSpecifier?.text;
      if (spec?.startsWith('.') && spec.endsWith('.ts')) scan(path.join(path.dirname(file), spec));
    }
    if (ts.isVariableDeclaration(node) && /(?:^|_)RPC(?:S|_NAMES)?$/.test(node.name.getText()) && node.initializer) {
      function values(n) {
        if (ts.isStringLiteralLike(n) && /^[a-z]\w+$/.test(n.text)) rpc(n.text);
        ts.forEachChild(n, values);
      }
      values(node.initializer);
    }
    // Ignore comments, type-only strings and the short aliases mapped by RPC_NAMES.
    if (node.parent && !ts.isLiteralTypeNode(node.parent) && (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))) {
      const s = ts.isTemplateExpression(node)
        ? [node.head.text, ...node.templateSpans.map(part => part.literal.text)].join('?')
        : node.text;
      for (const m of s.matchAll(/\b((?:postona\w*|private|public|ai_\w+)\.\w+)\s*\(/gi)) calls.add(m[1].toLowerCase());
      for (const m of s.matchAll(/\/rest\/v1\/rpc\/([a-z]\w+)/g)) rpc(m[1]);
      if (/^[a-z]\w+$/.test(s)) {
        const p = node.parent;
        if (ts.isCallExpression(p) && p.arguments[0] === node) {
          const fn = p.expression.getText();
          if (/^(?:this\.#rpc|call)$/.test(fn) || (fn.endsWith('.rpc') && !file.includes('account-delete/'))) rpc(s);
        }
        if (ts.isPropertyAssignment(p) && p.name.getText() === 'name' && file.endsWith('oauth_logic.ts')) rpc(s);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
// Follow local imports and also inspect shared adapters that can be wired independently.
for (const name of fs.readdirSync(root)) {
  if (!/^(?:postona-|social-mobile-|threads-|x-oauth-connect-user$|account-delete$)/.test(name)) continue;
  const index = path.join(root, name, 'index.ts');
  if (fs.existsSync(index)) scan(index);
}
for (const file of fs.readdirSync(root+'/_shared',{recursive:true})) {
  if (/^(?:postona_\w+|social|ai_gateway|ai_provider)\//.test(file) && file.endsWith('.ts') &&
      !/test|fixture|integration|_e2e|_bench|_mock/.test(file)) scan(path.join(root, '_shared', file));
}

// Use only forward DDL from the numbered rows and the explicitly ordered addenda.
const row = /^\| \d+ [^|]*\| \x60([^ \x60]+\.sql)\x60/gm;
const sqlRefs = part => Array.from(part.matchAll(/\x60((?:candidates|migrations)\/[^\x60\s]+\.sql)\x60/g), m => m[1]);
const standard = [...doc.matchAll(row)].map(m => m[1]);
const { execFileSync } = require('node:child_process');
const worldPath = 'supabase/candidates/postona_ai_v2/world/W-G4R.tsv';
const pinPrefix = 'supabase/candidates/postona_threads_reservations/007_postona_threads_reservations.sql';
const staleCommit = 'b6efb9940d51643f486427bffcf9ceeb40ae1c09';
const staleHash = '0e51005dbb5e6d2c442175fe2460925bb6416ccccf78da1f7433f3b7a113dbd3';

// Resolve local blobs only. A stale hash can still be internally consistent with its old pin.
function compareBlob(ref, file, digest) {
  assert(/^[0-9a-f]{8,40}$/.test(ref) && /^supabase\/[\w./-]+\.sql$/.test(file) && !file.includes('..'));
  const bytes = execFileSync('git', ['--no-lazy-fetch', '--no-replace-objects', 'cat-file', 'blob', ref + ':' + file],
    { maxBuffer: 8 * 1024 * 1024 });
  if (digest) assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), digest, 'SHA: '+file);
  assert(bytes.equals(fs.readFileSync(file)), 'STALE '+file);
}

function checkOrder(source) {
  const refs = [...source.matchAll(/^\| \d+ [^|]*\| \x60([^ \x60]+\.sql)\x60 @ \x60([a-f0-9]+)\x60/gm)];
  assert.equal(refs.length, standard.length);
  for (const [, file, ref] of refs) compareBlob(ref, 'supabase/'+file);
  return refs.length;
}

function checkWorld(source) {
  const pins = source.split(/\r?\n/).filter(line => line.split('\t')[2]?.startsWith('pin:'));
  assert.equal(pins.length, 68);
  for (const line of pins) {
    const [step, , origin, hash] = line.split('\t');
    const [, ref, file] = origin.split(':');
    assert.match(hash, /^[a-f0-9]{64}$/, step);
    compareBlob(ref, file, hash);
  }
  return pins.length;
}

const world = read(worldPath);
console.log('Local SQL pins:', checkOrder(doc), 'order,', checkWorld(world), 'world');
const oldRow = doc.replace(/^(\| 68 [^|]*\| [^|]* @ \x60)[a-f0-9]+/m, (_, prefix) => prefix + staleCommit.slice(0,8));
const oldWorld = world.split('\n').map(line => {
  if (!line.startsWith('59\t')) return line;
  const fields = line.split('\t');
  fields[2] = 'pin:' + staleCommit + ':' + pinPrefix;
  fields[3] = staleHash;
  return fields.join('\t');
}).join('\n');
assert.throws(() => checkOrder(oldRow), /STALE .*threads_reservations\/007/);
assert.throws(() => checkWorld(oldWorld), /STALE .*threads_reservations\/007/);
console.log('PASS stale 007 rejected independently: order and world');

const supplements = doc.split('<!-- rpc-supplements -->')[1].split('<!-- /rpc-supplements -->')[0];
const supplemental = sqlRefs(supplements);
const tick = sqlRefs(doc).find(f => /\/016_.*_tick\.sql$/.test(f));
const cache = new Map();
function sql(f) {
  assert(f && !f.includes('..'), 'Check SQL path');
  if (!cache.has(f)) {
    cache.set(f, read('supabase/' + f).replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, '').toLowerCase());
  }
  return cache.get(f);
}
function functions(paths) {
  const found = new Set();
  for (const file of paths) {
    for (const m of sql(file).matchAll(/\bcreate\s+(?:or\s+replace\s+)?function\s+((?:\w+\.)?\w+)\s*\(/g)) {
      if (!m[1].startsWith('pg_temp.')) found.add(m[1].includes('.')?m[1]:'public.'+m[1]);
    }
  }
  return found;
}

// These call sites are real, but cannot be part of the ordinary personal profile.
const onlyFull = 'private.account_lifecycle_brand_owner_epoch';
const onlyTick = 'postona_x_resv.consume_worker_tick';
assert(calls.has(onlyFull) && calls.has(onlyTick), 'Check the two conditional paths');
for (const op of ['retry_pending', 'purge', 'pending_summary']) {
  assert(calls.has('postona_meta.' + op), 'Missing Meta maintenance call: ' + op);
}
const required = [...calls].filter(f => f !== onlyFull && f !== onlyTick);
const always = [...standard, ...supplemental];
const base = functions(standard);
console.log("Extended calls:", required.filter(name => !base.has(name)).sort().join(", "));
assert(!functions(always).has(onlyFull), 'Personal G5PV rejects the full-profile owner epoch');
assert(!functions(always).has(onlyTick), '016 must remain deferred');
assert(functions([tick]).has(onlyTick), 'Missing separately approved 016');
const full = sqlRefs(doc).find(f => f.endsWith('/001_brand_owner_epoch.sql'));
assert(functions([full]).has(onlyFull), 'Missing full-profile prerequisite');

function coverage(files) {
  const created = functions(files);
  const missing = required.filter(name => !created.has(name));
  assert.deepEqual(missing, [], 'Undefined POSTONA calls: '+missing.join(', '));

  // 012 already creates both names. Require 017's output column on the actual read type.
  const resv = files.filter(f => f.includes('/postona_x_reservations/')).map(sql).join('\n');
  const view = resv.match(/create\s+type\s+postona_x_resv\.reservation_read_view\s+as\s*\(([^;]+)\)\s*;/);
  assert(view && /\bconnection_generation\s+text\b/.test(view[1]), 'Missing connection_generation');
  for (const name of ['list_reservations', 'get_reservation']) {
    const signature =
      'create\\s+(?:or\\s+replace\\s+)?function\\s+postona_x_resv\\.'+name+'\\s*\\([^)]*\\)\\s*returns\\s+setof\\s+([\\w.]+)';
    const definitions = [...resv.matchAll(new RegExp(signature, 'g'))];
    assert.equal(definitions.at(-1)?.[1], 'postona_x_resv.reservation_read_view', name);
  }
}
coverage(always);

// Order and hash are independent from RPC coverage. The rollback list is not a reversed install.
const manifest = read('supabase/candidates/postona_reservations_rollout/MANIFEST.tsv')
  .trim().split(/\r?\n/).filter(line => line && !line.startsWith('#'));
const stages = new Map();
for (const line of manifest) {
  const [kind, step, file, sha] = line.split('\t');
  const f = 'candidates/' + file;
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync('supabase/'+f)).digest('hex'), sha, f);
  stages.set(kind+':'+step, f);
}
const installs = [...stages].filter(([k]) => k.startsWith('install:')).map(([, f]) => f);
const lastFour = installs.slice(-4);
const start = standard.indexOf(lastFour[0]);
assert.deepEqual(standard.slice(start, start + 4), lastFour, 'Keep 014/015/017/018 contiguous');
assert.deepEqual(standard.filter(f => f.includes('_reservations/')), installs, 'Reservation order');
for (const [step, reason] of [['x015', /pre_publish_check_bound/], ['x017', /connection_generation/], ['x018', /submit_approval/]]) {
  const file = stages.get('install:'+step);
  // Run the contract independently of file counts, hashes and manifest equality.
  assert.throws(() => coverage(always.filter(f => f !== file)), reason, step+' was not detected');
  console.log('PASS omission rejected:', step, reason.source);
}
assert.equal(standard.length, 99);
const schedule = sqlRefs(doc).find(file => file.endsWith('_worker_tick_schedule.sql'));
assert(schedule && !always.includes(schedule), 'pg_cron must have its own approval');
assert.match(sql(schedule), /cron\.schedule\(/);
assert.match(sql(tick), /consume_worker_tick\s*\(/);
assert.equal(installs.length, 17);
const rollbacks = doc.split('\n').filter(s => /^\| \d+ /.test(s) && s.includes('_reservations/'));
assert.equal(rollbacks.length, installs.length);
for (const line of rollbacks) {
  const [up, down] = sqlRefs(line);
  const key = [...stages].find(([, file]) => file === up)[0];
  assert.equal(down, stages.get(key.replace('install:', 'rollback:')), up);
}
console.log('PASS', seen.size, 'server files,', required.length, 'standard and extended calls, 1 deferred, 1 full profile');
