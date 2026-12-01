import { normalizeFeed, textValue, token } from "./feed.mjs";

function terms(value) {
  const stop = new Set(["a", "an", "and", "for", "i", "in", "is", "me", "of", "on", "the", "to", "what", "when", "where", "which"]);
  return new Set((value.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(term => !stop.has(term)));
}

export function answerQuestion(request) {
  const scope = token(request.scope, "requested scope");
  const topic = token(request.topic, "requested topic");
  const question = textValue(request.question, "question", 300);
  if (!Array.isArray(request.feeds) || request.feeds.length > 10) {
    throw new TypeError("Expected up to ten evidence feeds");
  }
  const query = terms(question);
  const byKey = new Map();
  for (const feed of request.feeds) {
    for (const row of normalizeFeed(feed).records) {
      if (row.scope !== scope || !row.topics.includes(topic)) continue;
      if (byKey.has(row.key)) throw new TypeError("Duplicate eligible source across feeds");
      byKey.set(row.key, row);
    }
  }
  const matches = [];
  for (const row of byKey.values()) {
    for (const paragraph of row.text.matchAll(/[^\r\n]+/g)) {
      const quote = paragraph[0];
      const words = terms(quote);
      const score = [...query].filter(word => words.has(word)).length;
      if (score >= 2 && score / query.size >= 0.5) {
        matches.push({
          id: row.id, key: row.key, source_id: row.source_id, title: row.title,
          url: row.url, observed_at: row.observed_at, quote,
          start: paragraph.index, end: paragraph.index + quote.length, score,
        });
      }
    }
  }
  matches.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key) || a.start - b.start);
  const best = matches[0];
  if (!best) return { status: "insufficient_evidence", scope, topic, citations: [] };
  const other = matches.find(match => match.score === best.score && match.key !== best.key && match.quote !== best.quote);
  if (other) return { status: "ambiguous", scope, topic, citations: [best, other] };
  return { status: "supported_passage", scope, topic, answer: best.quote, citations: [best] };
}
