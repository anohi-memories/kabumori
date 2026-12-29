import { useLayoutEffect, useState } from 'react';
import { AutopilotPanel } from './panel.tsx';
import { createAutopilotFetchTransport, createAutopilotPort } from './port.ts';
import { scopedAutopilotPort } from './scope-port.ts';
import type { Provider } from './wire.ts';

type TokenSource = () => Promise<string | null>;
type Props = {
  brand: string;
  sessionKey: string;
  supabaseUrl: string;
  anonKey: string;
  getAccessToken: TokenSource;
  onConnection: (provider: Provider) => void;
  onManage?: () => void;
};

// Created once per keyed mount. The token source is installed only after
// commit and removed synchronously on unmount. Former mounts stay closed.
function createScope(brand: string, supabaseUrl: string, anonKey: string) {
  let tokenSource: TokenSource | null = null;
  const isCurrent = () => tokenSource !== null;
  const connected = createAutopilotPort({
    brand,
    getAccessToken: async () => {
      const source = tokenSource;
      if (!source) return null;
      const token = await source();
      return isCurrent() ? token : null;
    },
    transport: createAutopilotFetchTransport({ supabaseUrl, anonKey }),
  });
  return {
    port: scopedAutopilotPort(connected, isCurrent),
    setTokenSource: (source: TokenSource | null) => { tokenSource = source; },
  };
}

function MountedAutopilotScope({ brand, supabaseUrl, anonKey, getAccessToken, onConnection, onManage }: Props) {
  const [scope] = useState(() => createScope(brand, supabaseUrl, anonKey));
  useLayoutEffect(() => {
    scope.setTokenSource(getAccessToken);
  }, [scope, getAccessToken]);
  useLayoutEffect(() => () => scope.setTokenSource(null), [scope]);
  return <AutopilotPanel port={scope.port} onConnection={onConnection} onManage={onManage} />;
}

export function ConnectedAutopilotPanel(props: Props) {
  const scopeKey = JSON.stringify([props.brand, props.supabaseUrl, props.sessionKey, props.anonKey]);
  return <MountedAutopilotScope key={scopeKey} {...props} />;
}
