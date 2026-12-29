// HTTP entry for threads-meta-callbacks. SOURCE CANDIDATE (G4, Issue #319; see
// ../_shared/social/threads_meta_callback.ts). Routes, by the last path segment:
//   POST .../deauthorize     Meta's deauthorize callback
//   POST .../data-deletion   Meta's data deletion request callback
//   GET  .../deletion-status?code=   the status page the data deletion answer points to
// Every disabled route is 503 before store, environment or body access.
// Status GET shows a static unavailable page. Signed routes retain their fixed JSON errors.
// Deploy-time dependencies, NOT done here: platform JWT verification must be OFF for this function only (Meta sends
// no Supabase JWT; the signed request is the authentication), THREADS_APP_SECRET and THREADS_META_DELETION_STATUS_URL
// set, both URLs registered in the Meta app, and a real Meta call checked on a non-production app.
import {
  receiptPage,
  acceptableAppSecret,
  createThreadsDeletionStatusHandler,
  createThreadsMetaCallbackHandler,
  failure,
  THREADS_META_CALLBACKS_ENABLED,
  type ThreadsDeletionStatusStore,
  type ThreadsMetaCallbackStore,
} from "../_shared/social/threads_meta_callback.ts";

import { configuredStore } from "./store.ts";

export type Env = { get: (name: string) => string | undefined };
export type StoreLoader = () => (ThreadsMetaCallbackStore & ThreadsDeletionStatusStore) | null;

/** Explicit fail-closed fallback for missing configuration. */
export const noDurableStore: StoreLoader = () => null;

export function createGatedHandler(enabled: boolean, env: Env, loadStore: StoreLoader) {
  return async (request: Request): Promise<Response> => {
    const route = new URL(request.url).pathname.replace(/\/+$/u, "").split("/").pop();
    const unavailable = () => route === "deletion-status" ? receiptPage("unavailable") : failure("STORE_UNAVAILABLE");
    if (!enabled) return route === "deletion-status" ? receiptPage("unavailable") : failure("THREADS_META_CALLBACKS_DISABLED");
    if (route !== "deauthorize" && route !== "data-deletion" && route !== "deletion-status") {
      return Response.json({ ok: false, error: "NOT_FOUND" }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    let store: ReturnType<StoreLoader>;
    try { store = loadStore(); } catch { return unavailable(); }
    if (!store) return unavailable();
    if (route === "deletion-status") return await createThreadsDeletionStatusHandler({ store })(request);
    const appSecret = env.get("THREADS_APP_SECRET") ?? "";
    const statusBaseUrl = env.get("THREADS_META_DELETION_STATUS_URL") ?? "";
    if (!acceptableAppSecret(appSecret)) return failure("CONFIG_UNAVAILABLE");
    return await createThreadsMetaCallbackHandler({ appSecret, store, statusBaseUrl })(
      route === "deauthorize" ? "deauthorize" : "data_deletion",
      request,
    );
  };
}

/** The deployable entry: closed while THREADS_META_CALLBACKS_ENABLED is false, whatever the environment says. */
export function createHandler(env: Env, loadStore: StoreLoader = () => configuredStore(env)) {
  return createGatedHandler(THREADS_META_CALLBACKS_ENABLED, env, loadStore);
}
