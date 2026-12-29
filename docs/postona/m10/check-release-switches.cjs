// Run from the repository root. Read only local TS/JS source, never execute the application.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require(path.resolve('apps/social-mobile/node_modules/typescript'));
const roots = { A: 'apps/social-mobile/src', S: 'supabase/functions' };
const docPath = 'docs/postona/m10/release-switches.md';
const inventory = [];
const read = name => fs.readFileSync(name, 'utf8');

function literal(expr) {
  while (expr && (ts.isAsExpression(expr) || ts.isParenthesizedExpression(expr) ||
    ts.isSatisfiesExpression(expr) || ts.isTypeAssertionExpression(expr))) expr = expr.expression;
  return expr?.kind;
}

// All top-level boolean constants in product entry points, including unexported ones.
// In other Edge folders also look for POSTONA/Threads flags on shared paths.
function collect(file, side, source) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  assert.equal(ast.parseDiagnostics.length, 0, file);
  const product = side === 'A' || /^(?:postona-|social-mobile-|threads-|x-oauth-connect-user\/|account-delete\/|_shared\/(?:postona_|social\/|ai_gateway\/|ai_provider\/))/.test(file);
  const found = [];
  for (const stmt of ast.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name)) continue;
      const name = decl.name.text;
      const kind = literal(decl.initializer);
      const flag = /_(?:ENABLED|WIRED|PREREQUISITES_MET|REVOKE_AVAILABLE|ALLOW_SEND|SEND_OPEN|LIVE)$/.test(name);
      // The shared account-deletion entry is selected at build time, not a source literal.
      if (name === 'ACCOUNT_DELETION_ENABLED' &&
          decl.initializer?.getText() === 'process.env.EXPO_PUBLIC_ACCOUNT_DELETION_ENABLED') continue;
      if (!product && !/^(POSTONA|THREADS|X)_/.test(name)) continue;
      if (!flag && (!/^[A-Z][A-Z0-9_]*$/.test(name) ||
          ![ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(kind))) continue;
      const line = ast.getLineAndCharacterOfPosition(decl.name.getStart(ast)).line + 1;
      const closed = !!(stmt.declarationList.flags & ts.NodeFlags.Const) && kind === ts.SyntaxKind.FalseKeyword;
      found.push({ name, location: side + '/' + file + ':' + line, closed });
    }
  }
  return found;
}

function walk(base, relative, side) {
  const dir = path.join(base, relative);
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.isSymbolicLink() || item.name.startsWith('.') ||
        /^(?:node_modules|__tests__|tests?|fixtures?|mocks?|coverage|dist|build)$/.test(item.name)) continue;
    const file = path.posix.join(relative, item.name);
    if (item.isDirectory()) walk(base, file, side);
    if (!item.isFile() || !/\.[cm]?[jt]sx?$/.test(file) ||
        /(?:^|[._-])(?:tests?|spec|bench|integration|fixtures?|mock|e2e|fake)(?:[._-]|$)|\.d\.ts$/i.test(item.name)) continue;
    inventory.push(...collect(file, side, read(path.join(base, file))));
  }
}

function reconcile(rows, doc) {
  const errors = [];
  const remaining = new Map(rows.map(row => [row.location, row.name]));
  for (const row of rows) if (!row.closed) errors.push('OPEN_OR_UNKNOWN ' + row.location + ' ' + row.name);
  const handles = new Set();
  for (const line of doc.split('\n')) {
    if (!/^\|\s*[AS]\d+\s*\|/.test(line)) continue;
    const [, id, file, name, status, phase, impact, purpose] = line.split('|').map(cell => cell.trim().replaceAll('\x60', ''));
    if (handles.has(id)) errors.push('DUPLICATE ' + id);
    handles.add(id);
    if (!file || !name || !phase || !impact || !purpose || status !== 'OFF' ||
        file[0] !== id[0] || remaining.get(file) !== name) errors.push('STALE ' + file + ' ' + name);
    else remaining.delete(file);
  }
  for (const [file, name] of remaining) errors.push('UNDOCUMENTED ' + file + ' ' + name);
  return errors;
}

for (const [side, base] of Object.entries(roots)) walk(base, '', side);
assert.equal(new Set(inventory.map(row => row.location)).size, inventory.length, 'Repeated source location');
// These are independent release decisions, even when two operations share an Edge.
const split = [
  'POSTONA_META_MAINTENANCE_ENABLED',
  'THREADS_META_CALLBACKS_ENABLED',
  'POSTONA_AUTOPILOT_MAINTENANCE_ENABLED',
  'POSTONA_AUTOPILOT_GENERATION_JOB_ENABLED',
  'POSTONA_AUTOPILOT_X_SEND_ENABLED',
  'POSTONA_AUTOPILOT_THREADS_SEND_ENABLED',
  'POSTONA_AUTOPILOT_X_REFRESH_ENABLED',
  'POSTONA_AUTOPILOT_API_VIEW_STOP_ENABLED',
  'POSTONA_AUTOPILOT_API_START_ENABLED',
  'POSTONA_AUTOPILOT_LEGACY_ENTRY_ENABLED',
];
const checkSplit = (rows) => {
  const issues = [];
  for (const name of split) {
    const count = rows.filter(row => row.name === name).length;
    if (count !== 1) issues.push('SPLIT ' + name + ' ' + count);
  }
  for (const obsolete of ['POSTONA_AUTOPILOT_ENABLED', 'POSTONA_AUTOPILOT_REAL_SEND_ENABLED', 'POSTONA_AUTOPILOT_API_ENABLED']) {
    if (rows.some(row => row.name === obsolete)) issues.push('LEGACY ' + obsolete);
  }
  return issues;
};

const doc = read(docPath);
const problems = reconcile(inventory, doc).concat(checkSplit(inventory));
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  for (const side of Object.keys(roots)) {
    const count = inventory.filter(row => row.location.startsWith(side + '/')).length;
    assert(count > 0, 'No switches in ' + side);
    console.log(side, count, 'OFF');
  }
  // Reparse one mutated module in memory. Neither the document nor product files are written.
  const probe = inventory.find(row => row.name.endsWith('_GENERATION_ENABLED'));
  assert(probe, 'Missing generation gate');
  const file = probe.location.slice(2).split(':')[0];
  const source = read(path.join(roots.S, file));
  function rejected(label, changed, reason) {
    const others = inventory.filter(row => !row.location.startsWith('S/' + file + ':'));
    const errors = reconcile(others.concat(collect(file, 'S', changed)), doc);
    assert(errors.some(error => error.startsWith(reason + ' ')), label);
    console.log('PASS', label, reason);
  }
  for (const name of split) {
    const definition = inventory.find(row => row.name === name);
    assert(checkSplit(inventory.filter(row => row !== definition)).length > 0);
    assert(checkSplit(inventory.concat(definition)).length > 0);
  }
  console.log('PASS independent declarations', split.length);
  const name = probe.name;
  rejected('new source flag', source + '\nconst POSTONA_UNLISTED_ENABLED = false;', 'UNDOCUMENTED');
  rejected('removed source flag', source.replace(new RegExp('^.*const ' + name + '.*$', 'm'), ''), 'STALE');
  rejected('opened source flag', source.replace(new RegExp('(const ' + name + '[^;]*?=\\s*)false'), '$1true'), 'OPEN_OR_UNKNOWN');
  console.log('PASS', inventory.length, 'definitions,', new Set(inventory.map(row => row.name)).size, 'names');
}
