import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { workflow } from "../src/agent-workflow.mjs";
import { digest } from "../src/agent-harness/json.mjs";
import { openAIPlanner } from "../src/agent-harness/planner.mjs";
import { runWorkflow } from "../src/agent-harness/run.mjs";

const fixture = () => workflow.name === "vehicle-rag-chatbot"
  ? { question: "Compare the 2024 and 2025 powertrains" } : workflow.demo();

test("model routing can reorder eligible siblings without changing evidence", async () => {
  const input = await fixture();
  const baseline = await runWorkflow(workflow, input);
  const calls = [];
  const chooseOrder = openAIPlanner({ model: "fixture-model", apiKey: "fixture-key",
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(init.redirect, "error");
      const request = JSON.parse(init.body);
      assert.equal(request.store, false);
      assert.equal(request.parallel_tool_calls, false);
      assert.equal(request.tool_choice.name, "schedule_roles");
      const route = JSON.parse(request.input);
      assert.deepEqual(Object.keys(route).sort(), ["candidates", "workflow"]);
      assert.ok(route.candidates.every(role => Object.keys(role).sort().join(",") === "id,role"));
      const order = route.candidates.map(({ id }) => id).reverse();
      calls.push(order);
      return Response.json({ status: "completed", output: [
        { type: "function_call", name: "schedule_roles", arguments: JSON.stringify({ order }) },
      ] });
    },
  });
  const routed = await runWorkflow(workflow, input, { chooseOrder });
  assert.ok(calls.length > 0);
  assert.notDeepEqual(routed.trace.map(step => step.id), baseline.trace.map(step => step.id));
  assert.deepEqual(routed.result, baseline.result);
  assert.equal(routed.result_sha256, digest(baseline.result));
  assert.deepEqual(routed.planning.filter(stage => stage.source === "model").map(stage => stage.order), calls);
  await assert.rejects(runWorkflow(workflow, input, { chooseOrder: () => ["unregistered-role"] }), /eligible role IDs/);
});

test("inputs, cancellation and CLI contracts are bounded", async () => {
  const input = await fixture();
  const controller = new AbortController();
  controller.abort();
  const held = await runWorkflow(workflow, input, { signal: controller.signal });
  assert.equal(held.status, "held");
  assert.equal(held.result, null);
  assert.equal(held.trace.length, 0);
  const timedOut = await runWorkflow(workflow, input, { workerTimeoutMs: 1 });
  assert.equal(timedOut.status, "held");
  assert.ok(timedOut.trace.some(entry => entry.reason === "worker_timeout"));
  await assert.rejects(runWorkflow(workflow, { text: "x".repeat(1024 * 1024) }), /byte limit/);
  const cli = JSON.parse(execFileSync(process.execPath, ["tools/agent.mjs", "-"], {
    input: JSON.stringify(input), encoding: "utf8", timeout: 15_000,
  }));
  assert.equal(cli.schema, "portfolio-agent-run/1");
  assert.equal(cli.input_sha256, digest(input));
  assert.equal(cli.result_sha256, digest(cli.result));
});

function exchange(messages) {
  const wire = messages.map(message => JSON.stringify({ jsonrpc: "2.0", ...message })).join("\n") + "\n";
  return execFileSync(process.execPath, ["tools/agent.mjs", "--mcp"], {
    input: wire, encoding: "utf8", timeout: 15_000, maxBuffer: 8 * 1024 * 1024,
  }).trim().split("\n").map(line => JSON.parse(line));
}

test("modern MCP discovery and a no-model tool call work over stdio", () => {
  const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
  const replies = exchange([
    { id: 1, method: "server/discover", params: { _meta } },
    { id: 2, method: "tools/list", params: { _meta } },
    { id: 3, method: "tools/call", params: { _meta, name: workflow.toolName } },
    { id: 4, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01" } } },
    { id: 5, method: "tools/call", params: { _meta, name: workflow.toolName, arguments: { model: "blocked" } } },
  ]);
  const byId = new Map(replies.map(reply => [reply.id, reply]));
  assert.equal(byId.get(1).result.supportedVersions[0], "2026-07-28");
  assert.deepEqual(byId.get(2).result.tools.map(tool => tool.name), [workflow.toolName]);
  const call = byId.get(3).result;
  assert.equal(call.resultType, "complete");
  assert.equal(call.isError, false);
  const receipt = JSON.parse(call.content[0].text);
  assert.equal(receipt.workflow, workflow.name);
  assert.equal(receipt.status, "partial");
  assert.deepEqual(receipt.trace.map(step => step.state), ["completed", "completed", "completed", "held"]);
  assert.equal(byId.get(4).error.code, -32022);
  assert.equal(byId.get(5).error.code, -32602);
});

test("pre-2026 MCP clients can still initialize and list the local tool", () => {
  const [handshake, list] = exchange([
    { id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
  ]);
  assert.equal(handshake.result.protocolVersion, "2025-11-25");
  assert.equal(list.result.tools[0].name, workflow.toolName);
  assert.equal(list.result.resultType, undefined);
});

test("MCP reports the version in package.json", async () => {
  const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const messages = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {} } },
    { jsonrpc: "2.0", id: 2, method: "server/discover" },
  ].map(message => JSON.stringify(message)).join("\n") + "\n";
  const output = execFileSync(process.execPath, ["tools/agent.mjs", "--mcp"], { input: messages, encoding: "utf8", timeout: 8000 });
  const [initialized, discovered] = output.trim().split("\n").map(line => JSON.parse(line).result);
  assert.equal(initialized.serverInfo.version, version);
  assert.equal(discovered._meta["io.modelcontextprotocol/serverInfo"].version, version);
});
