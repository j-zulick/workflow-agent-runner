import { textValue, token, webUrl } from "./feed.mjs";
import { buildEditorialBrief } from "./content-work.mjs";

function htmlText(value) {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

export function prepareChannels({ brief, channels }) {
  const supported = ["newsletter", "social", "web"];
  if (!Array.isArray(channels) || !channels.length || channels.length > supported.length ||
      new Set(channels).size !== channels.length || channels.some(channel => !supported.includes(channel))) {
    throw new TypeError("Invalid draft channel selection");
  }
  const proposal = buildEditorialBrief(brief);
  if (proposal.status !== "ready_for_review") {
    return { status: "held_for_evidence", revision: proposal.revision, missing: proposal.sections.filter(s => !s.proposed_text) };
  }
  const posts = [];
  for (const section of proposal.sections) {
    const source = section.citations[0];
    const cite = "\n" + source.url;
    for (const channel of channels) {
      if (channel === "social") {
        const draft = section.proposed_text + cite;
        const tooLong = Array.from(draft).length > 280;
        posts.push({ channel, heading: section.heading, status: tooLong ? "held_for_length" : "ready_for_review",
          ...(tooLong ? {} : { draft }), sources: section.citations });
      } else if (channel === "web") {
        const draft = "<h2>" + htmlText(section.heading) + "</h2><p>" + htmlText(section.proposed_text) +
          '</p><p><a href="' + htmlText(source.url) + '">Source</a></p>';
        posts.push({ channel, heading: section.heading, status: "ready_for_review", draft, sources: section.citations });
      } else {
        posts.push({ channel, heading: section.heading, status: "ready_for_review",
          draft: section.proposed_text + cite, sources: section.citations });
      }
    }
  }
  return { status: posts.some(post => post.status !== "ready_for_review") ? "partial" : "ready_for_review",
    revision: proposal.revision, posts };
}

export function discoverCandidates({ input, host, scope, maximum = 30 }) {
  if (!Array.isArray(input) || input.length > 150 || !Number.isInteger(maximum) || maximum < 1 || maximum > 100) {
    throw new TypeError("Invalid discovery boundaries");
  }
  token(scope, "scope");
  const authority = textValue(host, "authoritative hostname", 200).toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(authority)) throw new TypeError("Invalid hostname");
  const pattern = /^https?:\/\/([^/:?]+)(?::\d+)?(?:[^?]*)/;
  const accepted = new Map();
  let refused = 0;
  let overflow = 0;
  for (const item of input) {
    let url;
    try {
      url = webUrl(item.url);
      if (pattern.exec(url)?.[1] !== authority) throw new TypeError("Unexpected host");
    } catch {
      refused++;
      continue;
    }
    if (accepted.has(url)) continue;
    if (accepted.size >= maximum) {
      overflow++;
      continue;
    }
    accepted.set(url, { url, scope });
  }
  return { status: refused || overflow ? "partial" : "complete",
    selected: [...accepted.values()], refused, overflow };
}
