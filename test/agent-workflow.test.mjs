import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { workflow } from "../src/agent-workflow.mjs";
import { runWorkflow } from "../src/agent-harness/run.mjs";
import { exampleTools, runExamples, sampleTasks } from "../tools/examples-suite.mjs";

test("the eight registered task types run with fixture parity and twenty replay outcomes", async () => {
  const editorial = sampleTasks.find(task => task.tool === "editorial-review");
  const tasks = [...sampleTasks, { id: "brief", tool: "editorial-brief", input: editorial.input.brief }];
  assert.deepEqual(Object.keys(exampleTools).sort(), [
    "channel-drafts", "editorial-brief", "editorial-review", "index-batch",
    "outreach-draft", "source-discovery", "structured-data", "vehicle-chat",
  ]);
  assert.deepEqual([...new Set(tasks.map(task => task.tool))].sort(), Object.keys(exampleTools).sort());

  const report = await runWorkflow(workflow, { tasks, offlineReplay: true });
  assert.equal(report.status, "completed");
  assert.deepEqual(report.result.outcomes, runExamples(tasks).outcomes);
  assert.equal(report.result.outcomes.at(-1).status, "ready_for_review");
  assert.equal(report.result.replay.summary.queries, 10);
  assert.equal(report.result.replay.summary.decisions, 20);
  await assert.rejects(runWorkflow(workflow, { tasks: [{ ...tasks[0], tool: "unknown-tool" }] }), /Unsupported tool/);
});

test("the mixed demo retains three results and explains the held task", async () => {
  const input = await workflow.demo();
  const report = await runWorkflow(workflow, input);
  assert.equal(report.status, "partial");
  assert.equal(report.result.status, "partial");
  const [vehicle, audit, editorial, held] = report.result.outcomes;
  assert.equal(vehicle.status, "supported");
  assert.deepEqual([...new Set(vehicle.output.citations.map(item => item.year))], [2006, 2007]);
  assert.equal(audit.status, "review_required");
  assert.deepEqual(audit.output.differences, ["headline"]);
  assert.deepEqual(audit.output.unexpected, []);
  assert.equal(editorial.status, "ready_for_review");
  assert.deepEqual(held, {
    id: "missing-page-title", tool: "structured-data", status: "held", reason: "invalid_input",
  });
  assert.deepEqual(report.trace.map(step => step.state), ["completed", "completed", "completed", "held"]);
  const legacy = runExamples(input.tasks);
  assert.equal(legacy.status, "completed");
  assert.equal(legacy.batch_status, "partial");

  const sample = JSON.parse(await readFile(new URL("../examples/sample-receipt.json", import.meta.url), "utf8"));
  assert.deepEqual({ ...sample, run_id: report.run_id }, report);
});

test("an all-held batch remains held even when the replay succeeds", async () => {
  const tasks = [
    { id: "bad-article", tool: "structured-data", input: {} },
    { id: "unsupported-ahc", tool: "vehicle-chat",
      input: { ...sampleTasks[0].input, question: "Was AHC a factory option on a 1900 Land Cruiser?" } },
  ];
  const report = await runWorkflow(workflow, { tasks, offlineReplay: true });
  assert.equal(report.status, "held");
  assert.equal(report.result.status, "held");
  assert.equal(report.result.outcomes[0].reason, "invalid_input");
  assert.deepEqual(report.result.outcomes[1].output.citations, []);
  assert.equal(report.result.outcomes[1].status, "insufficient_evidence");
  assert.equal(report.result.replay.summary.decisions, 20);
  const legacy = runExamples(tasks);
  assert.equal(legacy.status, "completed");
  assert.equal(legacy.batch_status, "held");
});
