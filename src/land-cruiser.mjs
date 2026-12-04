import { textValue, token, webUrl } from "./feed.mjs";

function landCruiserTopics(question) {
  const asksForHeightControl = /\b(?:ahc|(?:active|automatic|adjustable) height control|(?:ride )?height (?:control|modes?))\b/i.test(question);
  if (asksForHeightControl) {
    const availability = /\b(?:available|availability|offered|option(?:al|s)?|standard|equipped|factory|include[ds]?)\b/i.test(question);
    const modes = /\b(?:modes?|settings?|positions?|high|low|normal)\b/i.test(question);
    return [
      ...(availability || !modes ? ["ahc_availability"] : []),
      ...(modes || !availability ? ["ahc_modes"] : []),
    ];
  }
  const patterns = {
    seating: /\b(seat(?:s|ing)?|rows?|third.row)\b/i,
    series: /\b(series|generation|platform|chassis|250)\b/i,
    powertrain: /\b(hybrid|engine|powertrains?|four.wheel drive|4wd)\b/i,
    grades: /\b(grade|trim|1958)\b/i,
  };
  return Object.keys(patterns).filter(key => patterns[key].test(question));
}

export function scopeLandCruiserQuestion({ question, corpus, market = "us" }) {
  textValue(question, "Land Cruiser question", 300);
  if (market !== corpus?.market) {
    return { decision: { status: "out_of_scope", output: "This collection covers the U.S. market.", citations: [] } };
  }
  if (/\b(?:lexus|lx\s?(?:470|570|600)|prado|4runner)\b/i.test(question)) {
    return { decision: { status: "out_of_scope", output: "This collection covers the Toyota Land Cruiser. Other vehicle lines need their own documentation.", citations: [] } };
  }
  // Questions about a specific VIN, safety or mechanical procedures need appropriate service information.
  if (/\b(vin|recalls?|repair|torque|tow(?:s|ing)?|fluids?|pressure|warning lights?|part numbers?|safety|jack(?:s|ing)?|bleed(?:ing)?|calibrat(?:e|ion)|bypass|diagnos(?:e|is))\b/i.test(question)) {
    return { decision: { status: "insufficient_evidence", output: "This collection cannot verify that request. Use the manual, service information, or official VIN lookup that applies to your vehicle.", citations: [] } };
  }
  const years = [...new Set((question.match(/\b(?:19|20)\d{2}\b/g) ?? []).map(Number))];
  const topics = landCruiserTopics(question);
  if (years.includes(1958) && topics.includes("grades")) years.splice(years.indexOf(1958), 1);
  if (!years.length || !topics.length) {
    return { decision: { status: "clarification_needed", output: "Include a model year and ask about AHC availability or height modes, or a covered series, grade, seating, or powertrain fact.", citations: [] } };
  }
  if (years.length > 3 || topics.length > 3) {
    return { decision: { status: "clarification_needed", output: "Ask about a smaller set of model years and topics.", citations: [] } };
  }
  if (!Array.isArray(corpus.records) || corpus.records.length > 100) throw new TypeError("Invalid automotive corpus");
  return { years, topics, market };
}

export function retrieveLandCruiserYear({ year, topics, corpus }) {
  const citations = [];
  const missing = [];
  for (const topic of topics) {
    const matches = corpus.records.filter(item => item.year === year && item.topic === topic);
    if (!matches.length) missing.push({ year, topic });
    for (const row of matches) {
      citations.push({
        id: token(row.id, "evidence ID"), year, topic,
        title: textValue(row.title, "source title", 200),
        url: webUrl(row.url),
        summary: textValue(row.text, "source summary", 600),
        basis: "curated_source_summary",
        ...(row.locator ? { locator: textValue(row.locator, "source location", 180) } : {}),
      });
    }
  }
  return { citations, missing };
}

export function describeMissingLandCruiserFact({ year, topic }) {
  const names = { ahc_availability: "AHC availability", ahc_modes: "AHC modes" };
  return year + " " + (Object.hasOwn(names, topic) ? names[topic] : topic);
}

export function composeLandCruiserAnswer({ market, retrieved }) {
  const citations = retrieved.flatMap(facts => facts.citations);
  const missing = retrieved.flatMap(facts => facts.missing);
  const status = citations.length ? (missing.length ? "partial" : "supported") : "insufficient_evidence";
  const lines = citations.map(row => row.summary + " [Source: " + row.url + "]");
  if (missing.length) lines.push("Unverified in this collection: " + missing.map(describeMissingLandCruiserFact).join(", ") + ".");
  return { status, market, output: lines.join("\n\n"), citations, missing };
}

export function landCruiserChat({ question, corpus, market = "us" }) {
  const scope = scopeLandCruiserQuestion({ question, corpus, market });
  if (scope.decision) return scope.decision;
  const retrieved = scope.years.map(year => retrieveLandCruiserYear({ year, topics: scope.topics, corpus }));
  return composeLandCruiserAnswer({ market, retrieved });
}
