import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { outputPath, requireSafe } from './policy.mjs';
import { prepare } from './render.mjs';
import { snapshot, verifyClean } from './source.mjs';

export function buildTrial(input) {
  const { head, tree, deny, files } = snapshot();
  const destination = outputPath(input?.output);
  const result = prepare({ head, tree, deny, files }, input);
  verifyClean(head);
  mkdirSync(destination, { mode: 0o700 });
  function save(path, data) {
    const file = join(destination, path);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, data, { flag: 'wx', mode: 0o600 });
    requireSafe(readFileSync(file, 'utf8') === data, 'VERIFY_OUTPUT');
  }
  for (const [path, data] of result.files) save(path, data);
  verifyClean(head);
  save('summary.txt', result.summary);
  // Only a fully verified copy has a manifest. Never reuse a failed directory.
  save('manifest.json', JSON.stringify(result.report, null, 2) + '\n');
  return result.report;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    requireSafe(process.argv.length === 2 && !process.stdin.isTTY, 'PIPE_JSON');
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const { trial, head, tree } = buildTrial(input);
    console.log('STAGING_ONLY', trial, head, tree);
  } catch (error) {
    const reason = error instanceof Error && /^[A-Z_]{3,40}$/u.test(error.message) ? error.message : 'INPUT_OR_IO';
    console.error('STOP', reason);
    process.exitCode = 1;
  }
}
