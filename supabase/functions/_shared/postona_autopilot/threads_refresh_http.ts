import { createWorkerHandler } from "./worker_http.ts";
import { threadsRefreshLane, type ThreadsRefreshDb, type ThreadsRefreshTransport } from "./threads_refresh_lane.ts";
export const POSTONA_AUTOPILOT_THREADS_REFRESH_ENABLED=false as const;
export function createThreadsRefreshHandler(env:{get(name:string):string|undefined}, deps?:{
  db:()=>ThreadsRefreshDb;
  transport:()=>ThreadsRefreshTransport;
}, enabled:boolean=POSTONA_AUTOPILOT_THREADS_REFRESH_ENABLED) {
  return createWorkerHandler(env,()=>{
    if(typeof deps?.db!=="function" || typeof deps.transport!=="function") return undefined;
    const transport=deps.transport();
    if(typeof transport!=="function") return undefined;
    const db=deps.db();
    return ()=>threadsRefreshLane(db,transport);
  },{enabled,realSendEnabled:false});
}
