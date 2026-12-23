import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";
import { runGoalBatch } from "../src/supervisor.mjs";
import { runExamples } from "../tools/examples-suite.mjs";

test("all eight fixture tasks have separate trace receipts", () => {
  const report = runExamples();
  assert.equal(report.outcomes.length, 8);
  assert.deepEqual(report.trace.map(entry => entry.task_id), report.outcomes.map(item => item.id));
  assert.equal(report.outcomes.some(item => item.status === "held"), false);
});

test("validation rejects duplicate or unknown tools before execution and isolates tool failures", () => {
  let calls = 0;
  const tools = { yes: () => { calls++; return { status: "done" }; }, bad: () => { throw new TypeError("fixture"); } };
  assert.throws(() => runGoalBatch([{ id: "a", tool: "yes" }, { id: "a", tool: "yes" }], tools), /Duplicate/);
  assert.throws(() => runGoalBatch([{ id: "a", tool: "yes" }, { id: "b", tool: "no" }], tools), /Unsupported/);
  assert.equal(calls, 0);
  const result = runGoalBatch([{ id: "a", tool: "bad" }, { id: "b", tool: "yes" }], tools);
  assert.deepEqual(result.outcomes.map(x => x.status), ["held", "done"]);
  assert.equal(result.outcomes[0].reason, "invalid_input");
});

test("offline replay verifies the expected twenty fixture decisions", () => {
  const report = JSON.parse(execFileSync(process.execPath, ["tools/demo.mjs"], { encoding: "utf8" }));
  assert.deepEqual(report.summary, { queries: 10, decisions: 20, supported_passages: 12, insufficient_evidence: 4, ambiguous: 4 });
  assert.ok(report.results.flatMap(x => x.citations).every(x => /^[0-9a-f]{64}$/.test(x.text_sha256)));
});

test("a subprocess MCP exchange lists both tools and returns source-backed output", () => {
  const messages = [
    { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { id: 2, method: "tools/list" },
    { id: 3, method: "tools/call", params: { name: "land_cruiser_reference", arguments: {
      question: "Was a third row available on the 2021 Heritage Edition?" } } },
    { id: 4, method: "tools/call", params: { name: "workflow_fixture_report", arguments: {} } },
  ].map(message => JSON.stringify({ jsonrpc: "2.0", ...message })).join("\n") + "\n";
  const reply = spawnSync(process.execPath, ["tools/mcp.mjs"], { input: messages, encoding: "utf8", timeout: 8000 });
  assert.equal(reply.status, 0, reply.stderr);
  const lines = reply.stdout.trim().split("\n").map(JSON.parse);
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(lines[0].result.serverInfo.version, version);
  assert.deepEqual(lines[1].result.tools.map(tool => tool.name), ["land_cruiser_reference", "workflow_fixture_report"]);
  const vehicle = JSON.parse(lines[2].result.content[0].text);
  assert.equal(vehicle.status, "supported");
  assert.equal(new URL(vehicle.output.citations[0].url).hostname, "pressroom.toyota.com");
  assert.equal(JSON.parse(lines[3].result.content[0].text).outcomes.length, 8);
});

test("the shared vehicle task and reference tool cover both AHC model years", () => {
  const batch = runExamples();
  const vehicle = batch.outcomes.find(item => item.tool === "vehicle-chat");
  assert.equal(vehicle.status, "supported");
  assert.deepEqual(vehicle.output.citations.map(item => item.year), [2006, 2006, 2007, 2007]);
  const call = [
    { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { id: 2, method: "tools/call", params: { name: "land_cruiser_reference", arguments: {
      question: "Was AHC a factory option on the 2007 Land Cruiser?",
    } } },
  ].map(item => JSON.stringify({ jsonrpc: "2.0", ...item })).join("\n");
  const response = execFileSync(process.execPath, ["tools/mcp.mjs"], { input: call + "\n", encoding: "utf8" });
  const messages = response.trim().split("\n").map(line => JSON.parse(line));
  const result = JSON.parse(messages.find(item => item.id === 2).result.content[0].text);
  assert.equal(result.status, "supported");
  assert.deepEqual(result.output.citations.map(item => item.id), ["lc-2007-ahc-availability"]);
});
