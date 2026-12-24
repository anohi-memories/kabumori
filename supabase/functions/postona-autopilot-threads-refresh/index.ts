// M6 source candidate. The dedicated gate is static and no dependencies are wired.
import { createThreadsRefreshHandler } from "../_shared/postona_autopilot/threads_refresh_http.ts";
export const handler=createThreadsRefreshHandler({get:name=>Deno.env.get(name)});
if(import.meta.main) Deno.serve(handler);
