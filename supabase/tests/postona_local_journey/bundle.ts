// Fail closed on every non-relative runtime module except built-in node: names.
const base=Deno.args[0];
const done=new Set<string>();
async function verify(p:string):Promise<void>{
  if(done.has(p))return;
  if(!p.startsWith(base+"/"))throw Error("IMPORT_OUTSIDE_COPY");
  done.add(p);
  const source=await Deno.readTextFile(p);
  for(const m of source.replace(/\/\*[\s\S]*?\*\//g,"").replace(/^\s*\/\/.*$/gm,"").matchAll(/(?:from\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g)){
    if(m[1].startsWith("node:"))continue;
    if(/^(?:https?:|npm:|jsr:)/.test(m[1]))throw Error("UNRESOLVED_RUNTIME_IMPORT");
    if(m[1].startsWith(".") && m[1].endsWith(".ts")){
      const file=await Deno.realPath(p.slice(0,p.lastIndexOf("/")+1)+m[1]);
      await verify(file);
    }
  }
}
await verify(await Deno.realPath(base+"/journey.ts"));
if (done.size<50) throw Error("INCOMPLETE_BUNDLE");
console.log("offline closure",done.size);

// Import everything in the Edge graph without invoking a listener or loading a product configuration.
const port = Deno.serve;
let boundary=false;
try {
  Deno.serve = (() => { boundary=true; throw new Error("DRY_LISTENER"); }) as unknown as typeof Deno.serve;
  await import("file://"+base+"/journey.ts");
} catch(e) {
  if (!boundary || !(e instanceof Error && e.message === "DRY_LISTENER")) throw e;
} finally {
  Deno.serve=port;
}
if (!boundary) throw Error("NO_TEST_ENTRY");
