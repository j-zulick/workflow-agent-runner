import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { digest, INPUT_LIMIT } from "./json.mjs";

// Opt-in durable task store for restart recovery.
// Each stable task key has three files, each created once with an atomic exclusive link:
//   tasks/<key>.json      binding: task key -> input digest and artifact digest
//   artifacts/<key>.json  the saved output bytes
//   acks/<key>.json       acknowledgment that the saved bytes were accepted
// A crash between the artifact and the ack leaves a written, unacknowledged artifact.
// A retry with the same input acknowledges those exact bytes without rewriting them.
// tmp/ only holds staging files; one left by an interrupted process is never read.
// A corrupt binding or ack holds only its task (state_corrupt); a file-system error holds it as state_unavailable.

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const fileName = key => encodeURIComponent(key) + ".json";

async function readIf(path) {
  try {
    return await readFile(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Create path with the complete bytes or return false if it already exists.
async function createOnce(tmp, path, bytes) {
  const temp = join(tmp, randomUUID() + ".tmp");
  await writeFile(temp, bytes, { flag: "wx" });
  try {
    await link(temp, path);
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  } finally {
    await rm(temp, { force: true });
  }
}

// A binding or ack that does not parse to the expected digests (for example, an empty file) is corrupt.
function record(bytes) {
  try {
    const value = JSON.parse(bytes);
    return /^[0-9a-f]{64}$/.test(value?.input_sha256) && /^[0-9a-f]{64}$/.test(value?.artifact_sha256) ? value : null;
  } catch {
    return null;
  }
}

export async function openTaskStore(dir, { workflow, failpoint } = {}) {
  if (typeof dir !== "string" || !dir) throw new TypeError("Supply a state directory");
  if (failpoint !== undefined && typeof failpoint !== "function") throw new TypeError("Invalid failpoint");
  await Promise.all(["tasks", "artifacts", "acks", "tmp"].map(name => mkdir(join(dir, name), { recursive: true })));
  const paths = key => ({
    binding: join(dir, "tasks", fileName(key)),
    artifact: join(dir, "artifacts", fileName(key)),
    ack: join(dir, "acks", fileName(key)),
  });
  const tmp = join(dir, "tmp");
  const json = value => Buffer.from(JSON.stringify(value) + "\n");

  // Returns a worker-shaped outcome plus `store` evidence of what this process wrote.
  async function settle({ key, role, input, runId, compute }) {
    let inputSha;
    try {
      inputSha = digest({ role, input }, INPUT_LIMIT);
    } catch {
      // Not a JSON input (for example, a missing `input`): run it unsaved, exactly as without --state.
      return compute();
    }
    const evidence = { binding: false, artifact: false, ack: false };
    try {
      return await save({ key, role, inputSha, runId, compute, evidence });
    } catch {
      return { state: "held", reason: "state_unavailable", store: { action: "held", ...evidence } };
    }
  }

  async function save({ key, role, inputSha, runId, compute, evidence }) {
    const p = paths(key);
    const held = (reason, extra = {}) => ({ state: "held", reason, ...extra, store: { action: "held", ...evidence } });

    let binding = await readIf(p.binding);
    let artifact = binding && await readIf(p.artifact);
    let computed;
    if (!binding || !artifact) {
      const result = await compute();
      if (result.state !== "completed") return result;
      computed = Buffer.from(JSON.stringify(result.output));
    }
    if (!binding) {
      const entry = { schema: "workflow-agent-task/1", workflow, task_id: key, role, input_sha256: inputSha,
        artifact_sha256: sha(computed), artifact_bytes: computed.length, written_by_run: runId };
      evidence.binding = await createOnce(tmp, p.binding, json(entry));
      binding = await readFile(p.binding);
    }
    const bound = record(binding);
    if (!bound) return held("state_corrupt");
    if (bound.input_sha256 !== inputSha) {
      return held("task_conflict", { conflict: { task_id: key,
        recorded_input_sha256: bound.input_sha256, input_sha256: inputSha } });
    }
    if (computed && sha(computed) !== bound.artifact_sha256) return held("artifact_mismatch");
    let action = "resumed";
    if (!artifact) {
      evidence.artifact = await createOnce(tmp, p.artifact, computed);
      if (evidence.artifact) action = "written";
      artifact = await readFile(p.artifact);
    }
    if (sha(artifact) !== bound.artifact_sha256) return held("artifact_mismatch");
    if (evidence.artifact) await failpoint?.({ stage: "after-artifact-write", key });

    const ack = await readIf(p.ack);
    if (!ack) {
      evidence.ack = await createOnce(tmp, p.ack, json({ task_id: key, input_sha256: inputSha,
        artifact_sha256: bound.artifact_sha256, acknowledged_by_run: runId }));
    } else if (action === "resumed") {
      action = "reused";
    }
    if (!evidence.ack) {
      const acked = record(ack ?? await readFile(p.ack));
      if (!acked) return held("state_corrupt");
      if (acked.input_sha256 !== inputSha || acked.artifact_sha256 !== bound.artifact_sha256) {
        return held("artifact_mismatch");
      }
    }
    const output = JSON.parse(artifact);
    return { state: "completed", output, sha256: digest(output),
      store: { action, artifact_sha256: bound.artifact_sha256, ...evidence } };
  }

  return { dir, settle };
}
