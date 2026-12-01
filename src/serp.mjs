import { textValue, timestamp, webUrl } from "./feed.mjs";

function readContext(context) {
  const fields = ["provider", "engine", "query", "market", "location", "language", "device"];
  const clean = Object.fromEntries(fields.map(key => [key, textValue(context?.[key], key, 180)]));
  if (!["desktop", "mobile", "tablet"].includes(clean.device)) throw new TypeError("Invalid search device");
  if (!Number.isInteger(context.depth) || context.depth < 1 || context.depth > 100) {
    throw new TypeError("Invalid search depth");
  }
  return { ...clean, depth: context.depth };
}

export function normalizeSnapshot(input) {
  const context = readContext(input.context);
  const observedAt = timestamp(input.observed_at);
  if (!["complete", "partial", "unavailable"].includes(input.coverage)) {
    throw new TypeError("Unknown coverage");
  }
  if (!Array.isArray(input.results) || input.results.length > context.depth) {
    throw new TypeError("Invalid result list");
  }
  if (input.coverage === "unavailable" && input.results.length) throw new TypeError("Unavailable snapshot has results");
  const urls = new Set();
  const ranks = new Set();
  const results = input.results.map(row => {
    if (!Number.isInteger(row.rank) || row.rank < 1 || row.rank > context.depth || ranks.has(row.rank)) {
      throw new TypeError("Invalid or duplicate result rank");
    }
    const url = webUrl(row.url);
    if (urls.has(url)) throw new TypeError("Duplicate normalized result URL");
    ranks.add(row.rank);
    urls.add(url);
    return { rank: row.rank, url, title: textValue(row.title, "result title", 300) };
  }).sort((a, b) => a.rank - b.rank);
  if (input.coverage === "complete" && results.some((row, index) => row.rank !== index + 1)) {
    throw new TypeError("Complete results must be contiguous from rank one");
  }
  return { context, observed_at: observedAt, coverage: input.coverage, results };
}

export function fromSavedSerpApi({ payload, context, observed_at, coverage }) {
  if (context?.provider !== "serpapi") throw new TypeError("Expected SerpApi provider context");
  if (payload?.error || payload?.search_metadata?.status !== "Success") {
    return normalizeSnapshot({ context, observed_at, coverage: "unavailable", results: [] });
  }
  const parameters = payload.search_parameters ?? {};
  if (parameters.q !== context.query || parameters.engine !== context.engine ||
      parameters.device !== context.device || parameters.gl !== context.market ||
      parameters.hl !== context.language || parameters.location !== context.location ||
      (parameters.start ?? 0) !== 0) {
    throw new TypeError("Saved response does not match supplied search context");
  }
  const organic = payload.organic_results;
  if (!Array.isArray(organic)) throw new TypeError("Saved response lacks organic results");
  // The caller declares the observed coverage. A successful provider status cannot attest to scope.
  return normalizeSnapshot({
    context, observed_at, coverage,
    results: organic.map(row => ({ rank: row.position, url: row.link, title: row.title })),
  });
}

export function compareSnapshots({ before, after }) {
  const prior = normalizeSnapshot(before);
  const current = normalizeSnapshot(after);
  if (JSON.stringify(prior.context) !== JSON.stringify(current.context)) {
    return { status: "held", reason: "context_mismatch", changes: [] };
  }
  if (current.observed_at <= prior.observed_at) {
    return { status: "held", reason: "nonincreasing_observation_time", changes: [] };
  }
  if (prior.coverage !== "complete" || current.coverage !== "complete") {
    return { status: "held", reason: "incomplete_coverage", changes: [] };
  }
  const existing = new Map(prior.results.map(row => [row.url, row.rank]));
  const next = new Map(current.results.map(row => [row.url, row.rank]));
  const changes = current.results.flatMap(row => {
    const rank = existing.get(row.url);
    if (rank === undefined) return [{ type: "entered", url: row.url, after: row.rank }];
    if (rank !== row.rank) return [{ type: "moved", url: row.url, before: rank, after: row.rank }];
    return [];
  });
  for (const row of prior.results) {
    if (!next.has(row.url)) changes.push({ type: "left", url: row.url, before: row.rank });
  }
  return { status: "compared", before: prior.observed_at, after: current.observed_at, changes };
}

export function reviewSerp(input) {
  const snapshots = {};
  for (const name of ["before", "after"]) {
    const entry = input[name];
    snapshots[name] = entry?.format === "serpapi" ? fromSavedSerpApi(entry) : entry;
  }
  return compareSnapshots(snapshots);
}
