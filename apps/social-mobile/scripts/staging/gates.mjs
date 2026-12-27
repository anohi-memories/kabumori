// Only this table describes the product switches. Interactive settings on the
// account detail and ungated routes are separately excluded from trial builds.
import ts from 'typescript';

export const gates = Object.freeze({
  POSTONA_APPROVAL_UI_ENABLED: 'src/features/approvals/approval-gate.ts',
  POSTONA_AUTOPILOT_APP_ENABLED: 'src/features/autopilot/app-entry.ts',
  POSTONA_MEDIA_BOX_ENABLED: 'src/features/media-box/media-box-gate.ts',
  POSTONA_RESERVATION_PERSISTENCE_ENABLED: 'src/features/schedule/reservation-store.ts',
  POSTONA_THREADS_RESERVATION_PERSISTENCE_ENABLED: 'src/features/schedule/remote-threads-reservation-store.ts',
  POSTONA_X_SINGLE_POST_APP_ENABLED: 'src/lib/x-single-post.ts',
  THREADS_CONNECT_UI_ENABLED: 'src/domain/threads-connect.ts',
  THREADS_DISCONNECT_UI_ENABLED: 'src/domain/threads-disconnect.ts',
  THREADS_MANUAL_PUBLISH_UI_ENABLED: 'src/domain/threads-manual-publish.ts',
  EXPO_PUBLIC_ACCOUNT_DELETION_ENABLED: 'src/providers/auth-provider.tsx',
});
export const connect = 'THREADS_CONNECT_UI_ENABLED';
export const postX = 'POSTONA_X_SINGLE_POST_APP_ENABLED';
export const postThreads = 'THREADS_MANUAL_PUBLISH_UI_ENABLED';
export const deletion = 'EXPO_PUBLIC_ACCOUNT_DELETION_ENABLED';

// Scan declarations, not consumers. Even a new flag in an unrelated module
// or one changed to a runtime expression must stop preparation.
export function audit(sources) {
  const seen = new Set();
  for (const [path, source] of sources) {
    if (!path.startsWith('src/') || !/\.tsx?$/u.test(path)) continue;
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    if (file.parseDiagnostics.length) throw Error('SOURCE_PARSE');
    function visit(node) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const name = node.name.text;
        if (/^[A-Z][A-Z0-9_]*_(?:ENABLED|GATE|SWITCH|ROLLOUT|LIVE)$/u.test(name) ||
            /^export const [A-Z][A-Z0-9_]+ = (?:true|false)\b/u.test(node.parent.parent.getText(file))) {
          const env = node.initializer?.getText(file);
          const gate = name === 'ACCOUNT_DELETION_ENABLED' ? deletion : name;
          if (!Object.hasOwn(gates, gate) || gates[gate] !== path || seen.has(gate)) throw Error('UNKNOWN_SWITCH');
          if (gate === deletion ? env !== 'process.env.' + deletion :
            !['false', 'false as const'].includes(env) || !node.parent.parent.getText(file).startsWith('export const ' + name + ' = ')) {
            throw Error('GATE_DRIFT');
          }
          seen.add(gate);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  if (seen.size !== Object.keys(gates).length) throw Error('MISSING_SWITCH');
}
