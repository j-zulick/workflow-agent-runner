import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { digest, INPUT_LIMIT, isObject } from "./json.mjs";

const WORKER_LIMIT = 4;
const STAGE_LIMIT = 4;
const ROLE_LIMIT = 16;

function runWorker(task, signal, timeoutMs) {
  if (signal.aborted) return Promise.resolve({ state: "held", reason: "cancelled" });
  return new Promise(resolve => {
    let settled = false;
    const worker = new Worker(new URL("worker.mjs", import.meta.url), {
      workerData: { role: task.role, input: task.input },
      env: {},
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 96, stackSizeMb: 4 },
    });
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      void worker.terminate().then(() => resolve(result), () => resolve(result));
    };
    const cancel = () => finish({ state: "held", reason: "cancelled" });
    const timer = setTimeout(() => finish({ state: "held", reason: "worker_timeout" }), timeoutMs);
    signal.addEventListener("abort", cancel, { once: true });
    worker.once("message", finish);
    worker.once("error", () => finish({ state: "held", reason: "worker_failed" }));
    worker.once("exit", () => finish({ state: "held", reason: "worker_exited" }));
  });
}

function validateStage(tasks, roles, seen) {
  if (!Array.isArray(tasks) || tasks.length > ROLE_LIMIT || seen.size + tasks.length > ROLE_LIMIT) {
    throw new TypeError("Workflow exceeds its role limit");
  }
  for (const { id, role } of tasks) {
    if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(id) ||
        seen.has(id) || !Object.hasOwn(roles, role)) throw new TypeError("Invalid or duplicate role");
    seen.add(id);
  }
}

export async function runWorkflow(workflow, request, options = {}) {
  const { chooseOrder, signal: externalSignal, workerTimeoutMs = 5000, store } = options;
  if (!isObject(request)) throw new TypeError("Supply a JSON input object");
  if (!Number.isInteger(workerTimeoutMs) || workerTimeoutMs < 1 || workerTimeoutMs > 5000) {
    throw new TypeError("Invalid worker timeout");
  }
  const inputSha = digest(request, INPUT_LIMIT);
  const input = workflow.prepare ? workflow.prepare(request) : request;
  const stages = workflow.stages;
  if (stages.length > STAGE_LIMIT) throw new TypeError("Workflow exceeds its stage limit");
  const runId = randomUUID();
  const deadline = AbortSignal.timeout(45_000);
  const signal = externalSignal ? AbortSignal.any([externalSignal, deadline]) : deadline;
  const trace = [];
  const decisions = [];
  const outcomes = new Map();
  const seen = new Set();
  let blocked = false;
  for (const [index, stage] of stages.entries()) {
    if (signal.aborted) { blocked = true; break; }
    const tasks = stage(input, outcomes);
    validateStage(tasks, workflow.roles, seen);
    const candidates = tasks.map(({ id, role }) => ({ id, role }));
    const order = chooseOrder && tasks.length > 1
      ? await chooseOrder({ workflow: workflow.name, candidates, signal }) : tasks.map(({ id }) => id);
    if (!Array.isArray(order) || order.length !== tasks.length ||
        new Set(order).size !== tasks.length ||
        order.some(id => !candidates.some(candidate => candidate.id === id))) {
      throw new TypeError("Planner must return exactly the eligible role IDs");
    }
    decisions.push({ stage: index + 1, order, source: chooseOrder && tasks.length > 1 ? "model" : "code" });
    const byId = new Map(tasks.map(task => [task.id, task]));
    for (let offset = 0; offset < order.length; offset += WORKER_LIMIT) {
      await Promise.all(order.slice(offset, offset + WORKER_LIMIT).map(async id => {
        const task = byId.get(id);
        const compute = () => runWorker(task, signal, workerTimeoutMs);
        const result = store && task.key
          ? await store.settle({ key: task.key ?? task.id, role: task.role, input: task.input, runId, compute })
          : await compute();
        outcomes.set(id, result);
      }));
    }
    for (const id of order) {
      const { state, reason, sha256, conflict, store: saved } = outcomes.get(id);
      trace.push({ stage: index + 1, id, role: byId.get(id).role, state,
        ...(state === "completed" ? { output_sha256: sha256 } : { reason }),
        ...(conflict && { conflict }), ...(saved && { store: saved }) });
    }
    if (!workflow.allowPartial && trace.some(row => row.state === "held")) { blocked = true; break; }
  }
  const result = blocked || signal.aborted ? null : workflow.finish(input, outcomes);
  return {
    schema: "portfolio-agent-run/1",
    workflow: workflow.name,
    run_id: runId,
    input_sha256: inputSha,
    status: result === null ? "held" : result.status ?? "completed",
    planning: decisions,
    trace,
    result,
    result_sha256: result === null ? null : digest(result),
  };
}
