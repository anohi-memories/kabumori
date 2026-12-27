// Node-only native surface. React DOM drives real hooks, context, unmounts,
// keyed remounts and Suspense. Only native views and Expo navigation are hosts.
import { Buffer } from 'node:buffer';
import React from 'react';
import * as ReactJsx from 'react/jsx-runtime';
import { fileURLToPath } from 'node:url';

import { createRoot } from 'react-dom/client';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const appGates = [
  'THREADS_CONNECT_UI_ENABLED', 'THREADS_DISCONNECT_UI_ENABLED', 'THREADS_MANUAL_PUBLISH_UI_ENABLED',
  'POSTONA_AUTOPILOT_APP_ENABLED', 'POSTONA_APPROVAL_UI_ENABLED', 'POSTONA_MEDIA_BOX_ENABLED',
  'POSTONA_RESERVATION_PERSISTENCE_ENABLED', 'POSTONA_THREADS_RESERVATION_PERSISTENCE_ENABLED',
];
const originalRoot = fileURLToPath(new URL('../../src/', import.meta.url));
const propsOf = new WeakMap();
class Host {
  constructor(name, document) {
    this.nodeType = name === '#text' ? 3 : 1;
    this.nodeName = this.tagName = name.toUpperCase();
    this.ownerDocument = document;
    this.namespaceURI = 'http://www.w3.org/1999/xhtml';
    this.childNodes = [];
    this.style = {};
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes.at(-1) ?? null; }
  get textContent() { return this.nodeValue ?? this.childNodes.map((child) => child.textContent).join(''); }
  set textContent(value) { this.childNodes = []; this.nodeValue = value || null; }
  insertBefore(child, next) {
    child.parentNode?.removeChild(child);
    this.nodeValue = null;
    child.parentNode = this;
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, child);
  }
  appendChild(child) { this.insertBefore(child, null); }
  removeChild(child) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = null; }
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
  scrollTo() {}
  scrollToEnd() {}
  *walk() {
    if (this.style.display === 'none') return;
    yield this;
    for (const child of this.childNodes) yield* child.walk();
  }
}

function nativeView(name) {
  return function NativeView(props) {
    return React.createElement('div', {
      ref: (node) => { if (node) propsOf.set(node, { ...props, name }); },
    }, props.children);
  };
}

// Compile only checked-in project modules. No Expo CLI, filesystem config,
// dependency downloads, or dynamic evaluation of a server response.
export function mountApp({ sdk, send, browser, storage, callback }, { release = true, manual = false, staged } = {}) {
  if (staged && (release || manual)) throw Error('No overrides in a staging run');
  const rootPath = staged ? resolve(staged, 'src') : originalRoot;
  const account = React.createContext({});
  const document = {
    nodeType: 9, addEventListener() {}, removeEventListener() {},
    createElement: (name) => new Host(name, document),
    createTextNode: (value) => Object.assign(new Host('#text', document), { nodeValue: value }),
  };
  // Advance only request deadlines. Short UI timers still use the event loop.
  const deadlines = new Map();
  function schedule(fn, ms, ...args) {
    if (ms < 1000) return setTimeout(fn, ms, ...args);
    const key = {};
    deadlines.set(key, () => fn(...args));
    return key;
  }
  function cancel(key) {
    if (!deadlines.delete(key)) clearTimeout(key);
  }
  const previous = globalThis.window;
  const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = document.defaultView = { document, HTMLIFrameElement: class {}, event: undefined };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = new Host('div', document);
  const renderer = createRoot(root);
  const env = {
    EXPO_PUBLIC_AUTH_PROVIDERS: 'email', EXPO_PUBLIC_DATA_SOURCE: 'supabase',
    EXPO_PUBLIC_ACCOUNT_DELETION_ENABLED: String(release), EXPO_PUBLIC_SUPABASE_URL: 'https://fixture.invalid',
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture00',
  };
  const config = { url: env.EXPO_PUBLIC_SUPABASE_URL, publishableKey: env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY };
  const route = React.createContext('/');
  let navigate, confirmDialog;
  const router = { push: (href) => navigate(href), dismissTo: (href) => navigate(href) };
  function Stack() {
    const page = React.useContext(route);
    if (typeof page === 'string') return React.createElement(screen(page), { key: page });
    return React.createElement(account.Provider, { value: page.params }, React.createElement(screen(page.pathname), { key: page.params.id }));
  }
  Stack.Screen = function Screen() { return null; };
  const modules = {
    react: React, 'react/jsx-runtime': ReactJsx,
    'react-native': {
      Keyboard: { addListener: () => ({ remove() {} }) },
      ...Object.fromEntries(['View', 'Pressable', 'Text', 'TextInput', 'ScrollView', 'Image', 'ActivityIndicator',
        'KeyboardAvoidingView', 'SafeAreaView', 'Switch', 'Modal'].map((name) => [name, nativeView(name)])),
      Alert: { alert: (_title, _note, actions) => { confirmDialog = actions; } },
      Platform: { OS: 'ios', Version: '18.0', select: (options) => options.ios ?? options.default },
      StyleSheet: { create: (styles) => styles, hairlineWidth: 1 },
      AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
      Linking: { openURL() { throw Error('unexpected link'); } },
    },
    'expo-router': {
      Stack, useLocalSearchParams: () => React.useContext(account), useRouter: () => router, useFocusEffect: (fn) => React.useEffect(fn, [fn]),
      Link: function Link({ href, children }) {
        const props = { onPress: () => router.push(href) };
        if (React.isValidElement(children)) return React.cloneElement(children, props);
        return React.createElement(modules['react-native'].Pressable, props, children);
      },
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    'expo-constants': { __esModule: true, default: { expoConfig: staged
      ? JSON.parse(readFileSync(resolve(staged, 'app.json'), 'utf8')).expo
      : { scheme: 'kabumori-social', ios: { associatedDomains: ['applinks:fixture.invalid'] },
        extra: { threadsConnectCallbackUrl: callback } },
    } },
    'expo-linking': { createURL: (name, opts) => opts.scheme + '://' + name, getInitialURL: async () => null, addEventListener: () => ({ remove() {} }) },
    'expo-web-browser': { maybeCompleteAuthSession() {}, openAuthSessionAsync: browser, dismissAuthSession() {} },
    'expo-apple-authentication': { isAvailableAsync: async () => false },
    'expo/fetch': { fetch: send },
    'expo-crypto': {
      randomUUID: () => crypto.randomUUID(),
      getRandomBytesAsync: async (size) => crypto.getRandomValues(new Uint8Array(size)),
      CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, CryptoEncoding: { BASE64: 'base64' },
      digestStringAsync: async (algorithm, value) => Buffer.from(await crypto.subtle.digest(algorithm, new TextEncoder().encode(value))).toString('base64'),
    },
    'expo-file-system': {}, 'expo-image-picker': {}, 'expo-video': { useVideoPlayer: () => null }, 'expo-status-bar': { StatusBar: () => null },
    '@react-native-async-storage/async-storage': { __esModule: true, default: storage },
    '@/lib/supabase': { supabase: sdk, getSupabaseConfig: () => ({ ok: true, config }), getSupabaseHost: () => 'fixture.invalid' },
  };
  const runtime = vm.createContext({
    __DEV__: false, process: { env }, fetch: send, console, URL, URLSearchParams, Request, Response, Headers,
    setTimeout: schedule, clearTimeout: cancel, AbortController, atob, btoa, TextDecoder, TextEncoder, crypto, structuredClone,
  });
  const cache = new Map();
  function load(spec, parent = rootPath) {
    if (Object.hasOwn(modules, spec)) return modules[spec];
    if (!spec.startsWith('@/') && !spec.startsWith('.')) throw Error('Unexpected native dependency: ' + spec);
    const base = spec.startsWith('@/') ? resolve(rootPath, spec.slice(2)) : resolve(parent, spec);
    const file = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => base + end).find((name) => /\.tsx?$/u.test(name) && existsSync(name));
    if (!file) throw Error('Missing source module ' + spec);
    if (cache.has(file)) return cache.get(file);
    const module = { exports: {} };
    cache.set(file, module.exports);
    const js = ts.transpileModule(readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    vm.compileFunction(js, ['require', 'module', 'exports'], { parsingContext: runtime, filename: file })(
      (name) => load(name, dirname(file)), module, module.exports,
    );
    // Only the journey's module cache sees release overrides. Product sources remain closed.
    if (release) {
      for (const key of appGates) {
        if (module.exports[key] === false) module.exports[key] = true;
      }
    }
    if (manual && module.exports.POSTONA_X_SINGLE_POST_APP_ENABLED === false) {
      module.exports.POSTONA_X_SINGLE_POST_APP_ENABLED = true;
    }
    return module.exports;
  }
  function screen(path) {
    return load('@/app/' + (path === '/' ? '(tabs)/index' : path.slice(1))).default;
  }
  const Layout = load('@/app/_layout').default;
  function App() {
    const [page, setPage] = React.useState('/');
    navigate = setPage;
    return React.createElement(route.Provider, { value: page }, React.createElement(Layout));
  }
  async function settle(action = () => {}) {
    for (let i = 0; i < 5; i++) {
      await React.act(async () => {
        if (!i) await action();
        await new Promise((done) => setImmediate(done));
      });
    }
  }
  const all = () => Array.from(root.walk()).map((node) => ({ text: node.textContent, ...propsOf.get(node) }));
  const label = (pattern) => {
    const found = all().findLast((n) => n.name === 'Pressable' && (pattern instanceof RegExp ? pattern.test(n.text) : n.text === pattern));
    if (!found) throw Error('Button missing: ' + pattern + ' / ' + root.textContent.slice(-640));
    return found;
  };
  return {
    expireTimers: () => settle(() => {
      for (const [key, fn] of [...deadlines]) if (deadlines.delete(key)) fn();
    }),
    twice: (pattern) => settle(() => {
      const btn = label(pattern);
      if (btn.disabled) throw Error('Disabled button: ' + pattern);
      btn.onPress();
      btn.onPress();
    }),
    confirm: () => settle(() => {
      const choice = confirmDialog?.find((action) => action.style === 'destructive');
      if (!choice) throw Error('Missing confirmation');
      confirmDialog = null;
      choice.onPress();
    }),
    restart: async () => {
      await settle(() => renderer.render(null));
      await settle(() => renderer.render(React.createElement(App)));
    },
    start: () => settle(() => renderer.render(React.createElement(App))),
    text: () => root.textContent,
    values: () => all().filter((item) => item.name === 'TextInput').map((item) => item.value),
    button: label,
    tap: (pattern) => settle(() => {
      const btn = label(pattern);
      if (btn.disabled) throw Error('Button disabled: ' + pattern);
      return btn.onPress();
    }),
    fill: (field, value) => settle(() => {
      const inputs = all().filter((item) => item.name === 'TextInput');
      const target = typeof field === 'number' ? inputs[field] : inputs.find((n) => n.accessibilityLabel === field || n.placeholder === field);
      if (!target) throw Error('Input missing: ' + field + ': ' + inputs.map((i) => i.accessibilityLabel ?? i.placeholder));
      target.onChangeText(value);
    }),
    settle,
    go: (path) => settle(() => navigate(path)),
    async close() {
      await React.act(async () => renderer.unmount());
      if (previous === undefined) Reflect.deleteProperty(globalThis, 'window');
      else globalThis.window = previous;
      globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct;
    },
  };
}
