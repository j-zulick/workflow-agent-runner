import { answerQuestion } from "./retrieve.mjs";
import { reportSearchFeatures } from "./search-features.mjs";
import { textValue, token } from "./feed.mjs";
import { structuredData } from "./structured.mjs";

export function buildEditorialBrief({ title, revision, sections, page }) {
  token(revision, "content revision");
  textValue(title, "brief title", 180);
  if (!Array.isArray(sections) || !sections.length || sections.length > 8) {
    throw new TypeError("Expected one to eight sections");
  }
  const headings = new Set();
  const evaluated = sections.map(section => {
    const heading = textValue(section.heading, "section heading", 180);
    if (headings.has(heading)) throw new TypeError("Duplicate heading");
    headings.add(heading);
    const decision = answerQuestion(section.request);
    return { heading, status: decision.status, citations: decision.citations,
      ...(decision.status === "supported_passage" ? { proposed_text: decision.answer } : {}) };
  });
  const schema = page ? structuredData(page) : null;
  return { artifact: "editorial_brief", revision, title, sections: evaluated, schema,
    status: evaluated.every(section => section.status === "supported_passage") ? "ready_for_review" : "held_for_evidence" };
}

export function prepareOutreach({ revision, recipient, subject, evidence }) {
  token(revision, "draft revision");
  const recipientLabel = textValue(recipient, "fictional recipient label", 100);
  const title = textValue(subject, "subject", 140);
  if (/[\r\n]/.test(recipientLabel + title) || recipientLabel.includes("@")) {
    throw new TypeError("Expected a single-line subject and a label without an address");
  }
  const decision = answerQuestion(evidence);
  if (decision.status !== "supported_passage") {
    return { artifact: "outreach_draft", revision, status: "held_for_evidence", citations: decision.citations };
  }
  const source = decision.citations[0];
  const body = [
    "Hello " + recipientLabel + ",",
    "I found this relevant passage in " + source.title + ":",
    "“" + source.quote + "”",
    "Source: " + source.url,
    "Would you be interested in reviewing the underlying reference?",
  ].join("\n\n");
  return { artifact: "outreach_draft", revision, status: "ready_for_review",
    recipient: recipientLabel, subject: title, body, citations: [source] };
}

export function searchEditorialReview({ search, brief }) {
  const findings = reportSearchFeatures(search);
  const proposal = buildEditorialBrief(brief);
  const status = findings.status === "compared" && proposal.status === "ready_for_review"
    ? "ready_for_review" : "held";
  return { status, findings, proposal };
}
