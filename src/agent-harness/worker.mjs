import { parentPort, workerData } from "node:worker_threads";
import { digest } from "./json.mjs";
import { workflow } from "../agent-workflow.mjs";

try {
  if (!Object.hasOwn(workflow.roles, workerData.role)) throw new TypeError("Unknown worker role");
  const output = await workflow.roles[workerData.role](workerData.input);
  parentPort.postMessage({ state: "completed", output, sha256: digest(output) });
} catch (error) {
  parentPort.postMessage({ state: "held", reason: error instanceof TypeError ? "invalid_input" : "worker_failed" });
} finally {
  parentPort.close();
}
