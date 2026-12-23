// Offline estimate only, even with CLI arguments. The trial API is separate.
import { estimateQualityPlan } from "./quality_runner.ts";
const model = Deno.args[0];
if (!model || Deno.args.length !== 1) {
  throw new Error("Usage: estimate.ts <catalog OpenAI model>");
}
console.log(JSON.stringify(await estimateQualityPlan(model), null, 2));
