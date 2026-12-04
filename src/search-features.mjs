import { reviewSerp } from "./serp.mjs";
import { textValue, webUrl } from "./feed.mjs";

function savedFeature(snapshot, partial) {
  const state = snapshot?.state;
  if (!["observed", "absent", "unknown"].includes(state)) throw new TypeError("Invalid feature observation state");
  const links = snapshot?.links ?? [];
  const related = snapshot?.related ?? [];
  const questions = snapshot?.questions ?? [];
  if (![links, related, questions].every(a => Array.isArray(a) && a.length <= 40)) {
    throw new TypeError("Invalid search features");
  }
  if (state !== "observed" && links.length) throw new TypeError("Only observed AI Overview may carry links");
  return {
    state: partial && state === "absent" ? "unknown" : state,
    links: [...new Set(links.map(webUrl))].sort(),
    related: [...new Set(related.map(value => textValue(value, "related search", 200)))].sort(),
    questions: [...new Set(questions.map(value => textValue(value, "related question", 200)))].sort(),
  };
}

export function reportSearchFeatures({ before, after, feature_before, feature_after }) {
  const organic = reviewSerp({ before, after });
  const prev = savedFeature(feature_before, before.coverage !== "complete");
  const next = savedFeature(feature_after, after.coverage !== "complete");
  if (organic.status !== "compared" || [prev.state, next.state].includes("unknown")) {
    return { status: "held", reason: organic.reason ?? "feature_coverage_unknown", organic, before: prev, after: next };
  }
  return {
    status: "compared", organic, before: prev, after: next,
    citations_added: next.links.filter(link => !prev.links.includes(link)),
    citations_removed: prev.links.filter(link => !next.links.includes(link)),
  };
}
