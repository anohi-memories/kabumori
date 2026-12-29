// Candidate only. No secrets, database, provider clients, or runner wired.
export const POSTONA_AUTOPILOT_LEGACY_ENTRY_ENABLED = false;
export function handler(_request: Request): Response {
  return new Response(JSON.stringify({ code: "POSTONA_AUTOPILOT_DISABLED" }), {
    status: 503,
    headers: { "content-type": "application/json" },
  });
}
if (import.meta.main) Deno.serve(handler);
