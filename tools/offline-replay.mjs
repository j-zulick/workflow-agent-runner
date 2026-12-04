import { readFile } from "node:fs/promises";
import { verifyFixtureSources } from "./source-proof.mjs";
import { normalizeFeed } from "../src/feed.mjs";
import { offlineSearch } from "../src/offline-search.mjs";
import { reviewSerp } from "../src/serp.mjs";

const fixture = async name => JSON.parse(await readFile(new URL("../fixtures/" + name + ".json", import.meta.url)));
export async function replayOfflineSearch() {
  const [feed, serp, cases, manifest] = await Promise.all(["feed", "serp", "queries", "source-hashes"].map(fixture));
  const records = new Map(normalizeFeed(feed).records.map(row => [row.key, row]));
  const hashes = verifyFixtureSources([...records.values()], manifest);
  const results = [];
  for (const test of cases) {
    for (const state of ["available", "unavailable"]) {
      const actual = offlineSearch({
        ...test.request, feeds: [feed], primary: { state, feeds: [feed] },
      });
      const citations = actual.citations.map(citation => {
        const row = records.get(citation.key);
        const matches = row?.text.slice(citation.start, citation.end) === citation.quote;
        if (!matches) throw new Error("Excerpt mismatch for " + test.id);
        return { ...citation, text_sha256: hashes[citation.key] };
      });
      if (actual.status !== test.expected.status ||
          (test.expected.id && citations[0]?.id !== test.expected.id)) {
        throw new Error("Unexpected decision or source for " + test.id);
      }
      results.push({ id: test.id, ...actual, citations });
    }
  }
  const summary = {
    queries: cases.length,
    decisions: results.length,
    supported_passages: results.filter(r => r.status === "supported_passage").length,
    insufficient_evidence: results.filter(r => r.status === "insufficient_evidence").length,
    ambiguous: results.filter(r => r.status === "ambiguous").length,
  };
  return {
    mode: "offline-fixtures",
    summary,
    feed_records: records.size,
    serp: reviewSerp(serp),
    results,
  };
}
