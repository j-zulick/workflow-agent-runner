import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { workflow } from "../src/agent-workflow.mjs";
import { digest } from "../src/agent-harness/json.mjs";

// The bundled demo: three completed tasks and one invalid_input hold.
const demo = await workflow.demo();
const completedIds = ["land-cruiser", "article-audit", "editorial"];
const baselineResult = JSON.parse(await readFile(new URL("../examples/sample-receipt.json", import.meta.url))).result_sha256;
const stateDir = () => mkdtemp(join(tmpdir(), "war-state-"));
const files = async (dir, name) => (await readdir(join(dir, name))).sort();
const file = (dir, name, id) => join(dir, name, "task-" + id + ".json");

function agent(state, args = [], input = demo) {
  const run = spawnSync(process.execPath, ["tools/agent.mjs", "-", "--state", state, ...args], {
    input: JSON.stringify(input), encoding: "utf8", timeout: 20_000,
  });
  return { ...run, report: run.status === 0 ? JSON.parse(run.stdout) : null };
}

function contender(state, input = demo) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["tools/agent.mjs", "-", "--state", state], { stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", chunk => { out += chunk; });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(JSON.parse(out)) : reject(new Error("contender exited " + code)));
    child.stdin.end(JSON.stringify(input));
  });
}

function assertDemoShape(report) {
  assert.equal(report.status, "partial");
  assert.deepEqual(report.trace.map(step => step.state), ["completed", "completed", "completed", "held"]);
  assert.equal(report.result.outcomes[3].reason, "invalid_input");
  assert.equal(report.result_sha256, baselineResult);
}

// Sum what each contender actually created, per task.
function counts(reports) {
  return Object.fromEntries(completedIds.map((id, index) => [id, reports.reduce((sum, report) => {
    const saved = report.trace[index].store;
    return { bindings: sum.bindings + saved.binding, writes: sum.writes + saved.artifact, acks: sum.acks + saved.ack };
  }, { bindings: 0, writes: 0, acks: 0 })]));
}

async function interrupted(taskId = "article-audit") {
  const state = await stateDir();
  const run = agent(state, ["--failpoint", "after-artifact-write:" + taskId]);
  assert.equal(run.signal, "SIGKILL");
  assert.equal(run.stdout, "");
  const artifact = file(state, "artifacts", taskId);
  const before = { bytes: await readFile(artifact), inode: (await stat(artifact)).ino };
  assert.ok(!(await files(state, "acks")).includes("task-" + taskId + ".json"), "the ack was lost");
  return { state, artifact, before };
}

test("without --state the demo and its receipt are unchanged", () => {
  const run = spawnSync(process.execPath, ["tools/agent.mjs"], { encoding: "utf8", timeout: 20_000 });
  const report = JSON.parse(run.stdout);
  assertDemoShape(report);
  assert.ok(report.trace.every(step => !Object.hasOwn(step, "store")));
  const mcp = spawnSync(process.execPath, ["tools/agent.mjs", "--mcp", "--state", "x"], { encoding: "utf8" });
  assert.equal(mcp.status, 2);
  assert.match(mcp.stderr, /--mcp on its own/);
});

test("an interruption after the artifact write resumes the exact saved bytes with one acknowledgment", async () => {
  const { state, artifact, before } = await interrupted();
  const retry = agent(state);
  assert.equal(retry.status, 0);
  assertDemoShape(retry.report);
  const audit = retry.report.trace[1].store;
  assert.equal(audit.action, "resumed");
  assert.deepEqual([audit.binding, audit.artifact, audit.ack], [false, false, true]);
  assert.deepEqual(await readFile(artifact), before.bytes);
  assert.equal((await stat(artifact)).ino, before.inode);
  const expected = completedIds.map(id => "task-" + id + ".json").sort();
  assert.deepEqual(await files(state, "artifacts"), expected);
  assert.deepEqual(await files(state, "acks"), expected);

  const again = agent(state);
  assertDemoShape(again.report);
  assert.deepEqual(again.report.trace.slice(0, 3).map(step => step.store.action), ["reused", "reused", "reused"]);
  assert.ok(again.report.trace.slice(0, 3).every(step => !step.store.artifact && !step.store.ack));
  assert.deepEqual(await files(state, "acks"), expected);
});

test("two competing workers accept one artifact and one acknowledgment per task", async () => {
  const fresh = await stateDir();
  const race = await Promise.all([contender(fresh), contender(fresh)]);
  race.forEach(assertDemoShape);
  assert.equal(race[0].result_sha256, race[1].result_sha256);
  for (const count of Object.values(counts(race))) assert.deepEqual(count, { bindings: 1, writes: 1, acks: 1 });

  const { state, artifact, before } = await interrupted();
  const retry = await Promise.all([contender(state), contender(state)]);
  retry.forEach(assertDemoShape);
  assert.deepEqual(counts(retry)["article-audit"], { bindings: 0, writes: 0, acks: 1 });
  assert.deepEqual(await readFile(artifact), before.bytes);
  assert.equal((await stat(artifact)).ino, before.inode);
  assert.equal((await files(state, "acks")).length, 3);
  assert.equal((await files(state, "artifacts")).length, 3);
});

test("edited input under a reused task ID keeps the previous record and surfaces a conflict", async () => {
  const state = await stateDir();
  agent(state);
  const binding = file(state, "tasks", "land-cruiser");
  const recorded = await readFile(binding);
  const edited = structuredClone(demo);
  edited.tasks[0].input.question = "Compare AHC on 2006 and 2007 Land Cruisers in detail";
  const run = agent(state, [], edited);
  assert.equal(run.status, 0);
  assert.equal(run.report.status, "partial");
  const [held, ...siblings] = run.report.result.outcomes;
  assert.equal(held.status, "held");
  assert.equal(held.reason, "task_conflict");
  assert.equal(held.conflict.recorded_input_sha256, JSON.parse(recorded).input_sha256);
  assert.equal(held.conflict.input_sha256, digest({ role: "vehicle-chat", input: edited.tasks[0].input }));
  assert.deepEqual(siblings.map(outcome => outcome.status), ["review_required", "ready_for_review", "held"]);
  assert.deepEqual(run.report.trace.slice(1, 3).map(step => step.store.action), ["reused", "reused"]);
  assert.deepEqual(await readFile(binding), recorded);
});

test("replaced artifact bytes are held whether or not they were acknowledged", async () => {
  const state = await stateDir();
  agent(state);
  const artifact = file(state, "artifacts", "editorial");
  await writeFile(artifact, "{\"status\":\"ready_for_review\",\"replaced\":true}");
  const acked = agent(state);
  assert.equal(acked.report.result.outcomes[2].reason, "artifact_mismatch");
  assert.deepEqual(acked.report.trace.slice(0, 2).map(step => step.store.action), ["reused", "reused"]);

  const pending = await interrupted("editorial");
  await writeFile(pending.artifact, "{}");
  const run = agent(pending.state);
  assert.equal(run.report.result.outcomes[2].reason, "artifact_mismatch");
  assert.ok(!(await files(pending.state, "acks")).includes("task-editorial.json"));
  assert.deepEqual(run.report.result.outcomes.slice(0, 2).map(outcome => outcome.status), ["supported", "review_required"]);
});

test("invalid or missing task input is held as invalid_input and nothing is saved for it", async () => {
  const state = await stateDir();
  const missing = structuredClone(demo);
  delete missing.tasks[3].input;
  const run = agent(state, [], missing);
  assert.equal(run.status, 0);
  assert.equal(run.report.status, "partial");
  assert.deepEqual(run.report.trace.map(step => step.state), ["completed", "completed", "completed", "held"]);
  assert.deepEqual(run.report.result.outcomes[3], {
    id: "missing-page-title", tool: "structured-data", status: "held", reason: "invalid_input",
  });
  assert.equal(Object.hasOwn(run.report.trace[3], "store"), false);
  const saved = completedIds.map(id => "task-" + id + ".json").sort();
  for (const name of ["tasks", "artifacts", "acks"]) assert.deepEqual(await files(state, name), saved);

  const allHeld = { tasks: [{ id: "a", tool: "structured-data", input: {} }, { id: "b", tool: "structured-data" }] };
  const held = agent(state, [], allHeld);
  assert.equal(held.status, 0);
  assert.equal(held.report.status, "held");
  assert.deepEqual(held.report.result.outcomes.map(outcome => outcome.reason), ["invalid_input", "invalid_input"]);
  for (const name of ["tasks", "artifacts", "acks"]) assert.deepEqual(await files(state, name), saved);
});

test("a corrupt binding or acknowledgment holds only its task", async () => {
  const state = await stateDir();
  agent(state);
  await writeFile(file(state, "tasks", "land-cruiser"), "");
  await writeFile(file(state, "acks", "editorial"), "{\"task_id\":");
  const run = agent(state);
  assert.equal(run.status, 0);
  assert.equal(run.report.status, "partial");
  assert.deepEqual(run.report.result.outcomes.map(outcome => outcome.reason ?? outcome.status),
    ["state_corrupt", "review_required", "state_corrupt", "invalid_input"]);
  assert.equal(run.report.trace[1].store.action, "reused");
  assert.equal((await readFile(file(state, "tasks", "land-cruiser"))).length, 0);
});

test("offline replay is re-checked on every run and never saved", async () => {
  const state = await stateDir();
  const input = { tasks: [demo.tasks[1]], offlineReplay: true };
  for (let run = 0; run < 2; run++) {
    const { report } = agent(state, [], input);
    const replay = report.trace.find(step => step.id === "offline-replay");
    assert.equal(replay.state, "completed");
    assert.equal(Object.hasOwn(replay, "store"), false);
    assert.equal(report.result.replay.summary.decisions, 20);
  }
  assert.deepEqual(await files(state, "artifacts"), ["task-article-audit.json"]);
});
