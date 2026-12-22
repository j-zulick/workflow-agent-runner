import { stdin, stdout } from "node:process";
import { INPUT_LIMIT, isObject } from "./json.mjs";
import { runWorkflow } from "./run.mjs";
import metadata from "../../package.json" with { type: "json" };

const modern = "2026-07-28";
const legacy = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const supported = [modern, ...legacy];
const versionKey = "io.modelcontextprotocol/protocolVersion";

async function* readLines(stream) {
  let pending = Buffer.alloc(0);
  let oversized = false;
  for await (const chunk of stream) {
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      const part = chunk.subarray(start, end);
      yield oversized || pending.length + part.length > INPUT_LIMIT
        ? null : Buffer.concat([pending, part]).toString("utf8");
      pending = Buffer.alloc(0);
      oversized = false;
      start = end + 1;
    }
    const remainder = chunk.subarray(start);
    oversized ||= pending.length + remainder.length > INPUT_LIMIT;
    pending = oversized ? Buffer.alloc(0) : Buffer.concat([pending, remainder]);
  }
  if (oversized || pending.length) yield oversized ? null : pending.toString("utf8");
}

export async function serveMcp(workflow) {
  const serverInfo = { name: workflow.name, version: metadata.version };
  const capabilities = { tools: {} };
  const tool = {
    name: workflow.toolName,
    description: workflow.description,
    inputSchema: {
      type: "object",
      properties: { input: { type: "object", description: workflow.inputDescription } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  };
  let initialized = false;
  let active;
  const write = (id, fields) => stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...fields }) + "\n");
  const error = (id, code, message, data) => write(id, { error: { code, message, ...(data && { data }) } });
  for await (const line of readLines(stdin)) {
    if (line !== null && !line.trim()) continue;
    let request;
    try {
      if (line === null) throw new SyntaxError("oversized");
      request = JSON.parse(line);
    } catch {
      error(null, -32700, "Invalid JSON or oversized input");
      continue;
    }
    if (!isObject(request) || request.jsonrpc !== "2.0" || typeof request.method !== "string") {
      error(null, -32600, "Invalid request");
      continue;
    }
    const { id, method, params } = request;
    if (!Object.hasOwn(request, "id")) {
      if (method === "notifications/cancelled" && active && active.id === params?.requestId) active.controller.abort();
      continue;
    }
    if (typeof id !== "string" && !Number.isSafeInteger(id)) {
      error(null, -32600, "Invalid request ID");
      continue;
    }
    const requested = params?._meta?.[versionKey];
    const isModern = requested === modern || method === "server/discover";
    if (requested !== undefined && requested !== modern) {
      error(id, -32022, "Unsupported protocol version", { supported, requested });
      continue;
    }
    const complete = fields => write(id, { result: { ...(isModern && { resultType: "complete" }), ...fields } });
    if (method === "server/discover") {
      complete({ supportedVersions: supported, capabilities,
        _meta: { "io.modelcontextprotocol/serverInfo": serverInfo } });
    } else if (method === "initialize" && !isModern) {
      const version = params?.protocolVersion;
      initialized = true;
      complete({ protocolVersion: legacy.includes(version) ? version : legacy[0], capabilities, serverInfo });
    } else if (method === "ping") {
      write(id, { result: {} });
    } else if (!initialized && !isModern) {
      error(id, -32002, "Initialize or declare a supported MCP version");
    } else if (method === "tools/list") {
      complete({ tools: [tool] });
    } else if (method === "tools/call") {
      const args = params?.arguments ?? {};
      if (params?.name !== tool.name || !isObject(args) ||
          Object.keys(args).some(key => key !== "input") ||
          (Object.hasOwn(args, "input") && !isObject(args.input))) {
        error(id, -32602, "Invalid tool name or arguments");
      } else if (active) {
        error(id, -32000, "One local tool call is already running");
      } else {
        const controller = new AbortController();
        const promise = (async () => {
          try {
            const report = await runWorkflow(workflow, args.input ?? await workflow.demo(), { signal: controller.signal });
            if (!controller.signal.aborted) complete({
              content: [{ type: "text", text: JSON.stringify(report) }], isError: report.result === null,
            });
          } catch (cause) {
            if (!controller.signal.aborted) complete({
              content: [{ type: "text", text: cause instanceof TypeError ? "Invalid workflow input" : "Workflow failed" }],
              isError: true,
            });
          } finally {
            active = undefined;
          }
        })();
        active = { id, controller, promise };
      }
    } else {
      error(id, -32601, "Unknown method");
    }
  }
  await active?.promise;
}
