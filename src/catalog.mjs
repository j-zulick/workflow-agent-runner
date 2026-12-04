import { normalizeFeed, timestamp, token } from "./feed.mjs";

export function indexBatch({ source, batch, prior = [] }) {
  const id = token(batch?.id, "batch ID");
  const observed = timestamp(batch.observed_at);
  if (!["complete", "partial"].includes(batch.coverage)) throw new TypeError("Invalid batch coverage");
  const feed = normalizeFeed(source);
  if (!Array.isArray(prior) || prior.length > 1000) throw new TypeError("Invalid prior index");
  const index = new Map();
  for (const entry of prior) {
    if (typeof entry?.key !== "string" || index.has(entry.key) ||
        !["current", "inactive"].includes(entry.state)) throw new TypeError("Invalid or duplicate index key");
    timestamp(entry.last_observed_at);
    index.set(entry.key, entry);
  }
  const seen = new Set();
  const changed = [];
  for (const row of feed.records) {
    seen.add(row.key);
    const previous = index.get(row.key);
    const equal = previous && previous.state === "current" &&
      JSON.stringify(previous.record) === JSON.stringify(row);
    if (previous && previous.last_observed_at >= observed) {
      if (previous.last_observed_at === observed && equal && previous.last_batch === id) continue;
      throw new TypeError("Stale or conflicting row observation");
    }
    index.set(row.key, { key: row.key, state: "current", last_observed_at: observed, last_batch: id, record: row });
    if (!equal) changed.push(row.key);
  }
  const retired = [];
  if (batch.coverage === "complete" && Array.isArray(batch.scopes) && batch.scopes.length) {
    const authoritative = new Set(batch.scopes.map(scope => token(scope, "replica scope")));
    if (feed.records.some(row => !authoritative.has(row.scope))) throw new TypeError("Batch returned an out-of-scope row");
    for (const [key, row] of index) {
      if (!seen.has(key) && row.state === "current" && row.last_observed_at < observed &&
          row.record?.source_id === feed.source_id && authoritative.has(row.record.scope)) {
        index.set(key, { ...row, state: "inactive", last_observed_at: observed, last_batch: id });
        retired.push(key);
      }
    }
  }
  return { batch: id, source: feed.source_id, coverage: batch.coverage, changed, retired,
    index: [...index.values()].sort((a, b) => a.key.localeCompare(b.key)) };
}

export function reconcileIndex({ checkpoint, current, reconcile_batch }) {
  const id = token(reconcile_batch?.id, "reconciliation batch ID");
  const observed = timestamp(reconcile_batch.observed_at);
  const target = token(reconcile_batch.target_batch, "batch to compensate");
  if (!Array.isArray(checkpoint) || !Array.isArray(current) || checkpoint.length > 1000 || current.length > 1000) {
    throw new TypeError("Invalid reconciliation records");
  }
  const old = new Map(checkpoint.map(row => [row.key, row]));
  if (old.size !== checkpoint.length || new Set(current.map(row => row.key)).size !== current.length) {
    throw new TypeError("Duplicate reconciliation key");
  }
  const restored = [];
  const result = current.map(row => {
    if (row.last_batch !== target) return row;
    if (timestamp(row.last_observed_at) >= observed) throw new TypeError("Reconciliation time predates the batch");
    restored.push(row.key);
    return { ...(old.get(row.key) ?? { ...row, state: "inactive" }), key: row.key,
      last_observed_at: observed, last_batch: id, compensates: target };
  });
  return { batch: id, restored, index: result };
}
