import { token } from "./feed.mjs";

export function validateGoalBatch(tasks, tools) {
  if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > 12) {
    throw new TypeError("Expected one to twelve tasks");
  }
  const ids = new Set();
  for (const task of tasks) {
    token(task.id, "task ID");
    token(task.tool, "tool name");
    if (ids.has(task.id)) throw new TypeError("Duplicate task ID");
    if (!Object.hasOwn(tools, task.tool) || typeof tools[task.tool] !== "function") {
      throw new TypeError("Unsupported tool");
    }
    ids.add(task.id);
  }
}

const heldStatuses = new Set(["held", "held_for_evidence", "insufficient_evidence", "out_of_scope", "clarification_needed"]);

export function batchStatus(outcomes) {
  const held = outcomes.filter(({ status }) => heldStatuses.has(status)).length;
  if (held === outcomes.length) return "held";
  if (held || outcomes.some(({ status }) => status === "partial")) return "partial";
  return "completed";
}

export function runGoalBatch(tasks, tools) {
  validateGoalBatch(tasks, tools);
  const outcomes = tasks.map(({ id, tool, input }) => {
    try {
      const output = tools[tool](input);
      const state = output?.status ?? "completed";
      return { id, tool, status: state, output };
    } catch (error) {
      return { id, tool, status: "held", reason: error instanceof TypeError ? "invalid_input" : "tool_failed" };
    }
  });
  const trace = outcomes.map(({ id, tool, status }) => ({ task_id: id, name: tool, status }));
  return { status: "completed", batch_status: batchStatus(outcomes), outcomes, trace };
}
