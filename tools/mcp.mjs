import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import process from "node:process";
import { sampleTasks, runExamples } from "./examples-suite.mjs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const versions = ["2025-06-18", "2025-03-26", "2024-11-05"];
const definitions = [
  { name: "land_cruiser_reference", description: "Read the curated U.S. Land Cruiser reference collection, including 2006–2007 Active Height Control.",
    inputSchema: { type: "object", required: ["question"], additionalProperties: false,
      properties: { question: { type: "string", minLength: 1, maxLength: 300 },
        market: { type: "string", enum: ["us"] } } } },
  { name: "workflow_fixture_report", description: "Run the local structured-data, editorial, outreach and index examples.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false } },
];

function rpcError(code, message) {
  return { error: { code, message } };
}

function toolOutput(name, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return rpcError(-32602, "Expected arguments object");
  let data;
  if (name === "land_cruiser_reference") {
    if (Object.keys(args).some(key => !["question", "market"].includes(key)) ||
        typeof args.question !== "string" || !args.question.trim() || args.question.length > 300 ||
        (args.market !== undefined && args.market !== "us")) return rpcError(-32602, "Invalid question or market");
    const base = sampleTasks[0];
    data = runExamples([{ ...base, input: { ...base.input, ...args } }]).outcomes[0];
  } else if (name === "workflow_fixture_report") {
    if (Object.keys(args).length) return rpcError(-32602, "This tool takes no arguments");
    data = runExamples();
  } else {
    return rpcError(-32602, "Unknown tool");
  }
  return { result: { content: [{ type: "text", text: JSON.stringify(data) }] } };
}

let initialized = false;
function handle(message) {
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcError(-32600, "Invalid request");
  }
  if (message.method === "initialize") {
    initialized = true;
    const requested = message.params?.protocolVersion;
    return { result: { protocolVersion: versions.includes(requested) ? requested : versions[0],
      capabilities: { tools: {} }, serverInfo: { name: "workflow-agent-runner", version } } };
  }
  if (message.method === "ping") return { result: {} };
  if (!initialized) return rpcError(-32002, "Initialize first");
  if (message.method === "tools/list") return { result: { tools: definitions } };
  if (message.method === "tools/call") return toolOutput(message.params?.name, message.params?.arguments ?? {});
  return rpcError(-32601, "Unknown method");
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (!line.trim()) continue;
  let message;
  let response;
  try {
    if (Buffer.byteLength(line, "utf8") > 16384) throw new SyntaxError("Message too large");
    message = JSON.parse(line);
    if (message?.jsonrpc === "2.0" && typeof message.method === "string" && !Object.hasOwn(message, "id")) continue;
    response = handle(message);
  } catch (error) {
    response = error instanceof SyntaxError ? rpcError(-32700, "Invalid JSON or oversized message") : rpcError(-32603, "Internal error");
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message?.id ?? null, ...response }) + "\n");
}
