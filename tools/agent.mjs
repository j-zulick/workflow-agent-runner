import { createReadStream } from "node:fs";
import { parseArgs } from "node:util";
import { workflow } from "../src/agent-workflow.mjs";
import { readJson } from "../src/agent-harness/json.mjs";
import { runWorkflow } from "../src/agent-harness/run.mjs";
import { openAIPlanner } from "../src/agent-harness/planner.mjs";
import { serveMcp } from "../src/agent-harness/mcp.mjs";
import { openTaskStore } from "../src/agent-harness/store.mjs";

// Deterministic interruption for restart-recovery checks: stop the process after the named
// task's artifact is saved and before its acknowledgment is written.
function interruptAfterWrite(spec) {
  const match = /^after-artifact-write(?::([a-z0-9][a-z0-9-]{0,63}))?$/.exec(spec);
  if (!match) throw new TypeError("Use --failpoint after-artifact-write[:TASK_ID]");
  return ({ stage, key }) => {
    if (stage === "after-artifact-write" && (!match[1] || key === "task-" + match[1])) {
      process.kill(process.pid, "SIGKILL");
    }
  };
}

try {
  const { values, positionals } = parseArgs({
    options: { mcp: { type: "boolean" }, help: { type: "boolean" }, model: { type: "string" },
      state: { type: "string" }, failpoint: { type: "string" } },
    allowPositionals: true,
  });
  if (values.help) {
    process.stdout.write("Usage: node tools/agent.mjs [input.json|-] [--model MODEL] [--state DIR]\n"
      + "Without input, run the bundled demo. Use --mcp for a local tools server.\n"
      + "--state DIR saves each task's artifact and acknowledgment for restart recovery.\n");
  } else if (values.mcp) {
    if (positionals.length || values.model !== undefined || values.state !== undefined ||
        values.failpoint !== undefined) throw new TypeError("Use --mcp on its own");
    await serveMcp(workflow);
  } else {
    if (positionals.length > 1) throw new TypeError("Supply one input JSON file or - for stdin");
    const [path] = positionals;
    const input = path ? await readJson(path === "-" ? process.stdin : createReadStream(path)) : await workflow.demo();
    const chooseOrder = values.model === undefined ? undefined
      : openAIPlanner({ model: values.model, apiKey: process.env.OPENAI_API_KEY });
    if (values.failpoint !== undefined && values.state === undefined) throw new TypeError("--failpoint needs --state");
    const store = values.state === undefined ? undefined : await openTaskStore(values.state, {
      workflow: workflow.name,
      failpoint: values.failpoint === undefined ? undefined : interruptAfterWrite(values.failpoint),
    });
    const report = await runWorkflow(workflow, input, { chooseOrder, store });
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  }
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : "Agent execution failed") + "\n");
  process.exitCode = 2;
}
