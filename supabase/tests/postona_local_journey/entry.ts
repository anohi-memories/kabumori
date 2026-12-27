// Single origin for the disposable app. Reject redirects and other transports.
const only = "http://127.0.0.1:55721";
export function endpoint(value:string) {
  if (value !== only) throw Error("H4_ORIGIN");
  return only;
}
export function route(path:string) {
  if (!/^\/(?:register|login|enroll|connect|api|book|instant|tick|expiry|generate|check|withdraw|finish)$/u.test(path)) throw Error("H4_PATH");
  return endpoint(only) + path;
}
