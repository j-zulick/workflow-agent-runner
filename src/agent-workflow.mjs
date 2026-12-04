import { exampleTools, releaseDemo } from "../tools/examples-suite.mjs";
import { replayOfflineSearch } from "../tools/offline-replay.mjs";
import { batchStatus, validateGoalBatch } from "./supervisor.mjs";

export const workflow = {
  name: "workflow-agent-runner",
  toolName: "run_workflow_batch",
  description: "Run a bounded batch of registered local tasks with per-task outcomes.",
  inputDescription: "One to twelve registered tasks and an optional offlineReplay boolean. Omit for the fixture batch.",
  demo: releaseDemo,
  prepare({ tasks, offlineReplay = false }) {
    validateGoalBatch(tasks, exampleTools);
    if (typeof offlineReplay !== "boolean") throw new TypeError("offlineReplay must be boolean");
    return { tasks, offlineReplay };
  },
  allowPartial: true,
  roles: { ...exampleTools, offline_replay: replayOfflineSearch },
  stages: [({ tasks, offlineReplay }) => [
    ...tasks.map(({ id, tool, input }, index) => ({ id: "task-" + index, key: "task-" + id, role: tool, input })),
    ...(offlineReplay ? [{ id: "offline-replay", key: "offline-replay", role: "offline_replay", input: null }] : []),
  ]],
  finish({ tasks }, outcomes) {
    const batch = tasks.map(({ id, tool }, index) => {
      const outcome = outcomes.get("task-" + index);
      return outcome.state === "completed"
        ? { id, tool, status: outcome.output?.status ?? "completed", output: outcome.output }
        : { id, tool, status: "held", reason: outcome.reason, ...(outcome.conflict && { conflict: outcome.conflict }) };
    });
    const replay = outcomes.get("offline-replay");
    const status = batchStatus(batch);
    return { status: status === "completed" && replay?.state === "held" ? "partial" : status, outcomes: batch,
      ...(replay ? { replay: replay.state === "completed" ? replay.output : { status: "held", reason: replay.reason } } : {}) };
  },
};
