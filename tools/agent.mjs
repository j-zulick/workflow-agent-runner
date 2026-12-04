import { createReadStream } from "node:fs";
import { parseArgs } from "node:util";
import { workflow } from "../src/agent-workflow.mjs";
import { readJson } from "../src/agent-harness/json.mjs";
import { runWorkflow } from "../src/agent-harness/run.mjs";
import { openAIPlanner } from "../src/agent-harness/planner.mjs";
import { serveMcp } from "../src/agent-harness/mcp.mjs";

try {
  const { values, positionals } = parseArgs({
    options: { mcp: { type: "boolean" }, help: { type: "boolean" }, model: { type: "string" } },
    allowPositionals: true,
  });
  if (values.help) {
    process.stdout.write("Usage: node tools/agent.mjs [input.json|-] [--model MODEL]\n"
      + "Without input, run the bundled demo. Use --mcp for a local tools server.\n");
  } else if (values.mcp) {
    if (positionals.length || values.model !== undefined) throw new TypeError("Use --mcp on its own");
    await serveMcp(workflow);
  } else {
    if (positionals.length > 1) throw new TypeError("Supply one input JSON file or - for stdin");
    const [path] = positionals;
    const input = path ? await readJson(path === "-" ? process.stdin : createReadStream(path)) : await workflow.demo();
    const chooseOrder = values.model === undefined ? undefined
      : openAIPlanner({ model: values.model, apiKey: process.env.OPENAI_API_KEY });
    const report = await runWorkflow(workflow, input, { chooseOrder });
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  }
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : "Agent execution failed") + "\n");
  process.exitCode = 2;
}
