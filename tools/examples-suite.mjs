import { readFile } from "node:fs/promises";
import { prepareChannels, discoverCandidates } from "../src/channels.mjs";
import { indexBatch } from "../src/catalog.mjs";
import { buildEditorialBrief, prepareOutreach, searchEditorialReview } from "../src/content-work.mjs";
import { landCruiserChat } from "../src/land-cruiser.mjs";
import { auditStructuredData, renderJsonLd, structuredData } from "../src/structured.mjs";
import { runGoalBatch } from "../src/supervisor.mjs";

const read = async name => JSON.parse(await readFile(new URL("../fixtures/" + name + ".json", import.meta.url)));
const [corpus, article, car, brief, outreach, features, catalog, discovery] = await Promise.all(
  ["land-cruiser", "article", "car", "brief", "outreach", "features", "catalog", "discovery"].map(read)
);
export const sampleTasks = [
  { id: "land-cruiser", tool: "vehicle-chat", input: { question: "Compare AHC on 2006 and 2007 Land Cruisers", corpus } },
  { id: "article", tool: "structured-data", input: article },
  { id: "vehicle-schema", tool: "structured-data", input: car },
  { id: "editorial", tool: "editorial-review", input: { search: features, brief } },
  { id: "outreach", tool: "outreach-draft", input: outreach },
  { id: "channels", tool: "channel-drafts", input: { brief, channels: ["web", "social", "newsletter"] } },
  { id: "source-selection", tool: "source-discovery", input: discovery },
  { id: "catalog", tool: "index-batch", input: catalog },
];

export async function releaseDemo() {
  return {
    tasks: [
      sampleTasks[0],
      { id: "article-audit", tool: "structured-data", input: { page: article, primary: await read("article-markup") } },
      sampleTasks.find(({ id }) => id === "editorial"),
      { id: "missing-page-title", tool: "structured-data", input: { ...article, title: "" } },
    ],
  };
}

export const exampleTools = {
  "vehicle-chat": landCruiserChat,
  "structured-data": input => {
    if (input && Object.hasOwn(input, "page") && !Object.hasOwn(input, "type")) {
      return auditStructuredData(input);
    }
    const entity = structuredData(input);
    return { entity, markup: renderJsonLd(entity) };
  },
  "editorial-review": searchEditorialReview,
  "editorial-brief": buildEditorialBrief,
  "outreach-draft": prepareOutreach,
  "index-batch": indexBatch,
  "channel-drafts": prepareChannels,
  "source-discovery": discoverCandidates,
};

export function runExamples(tasks = sampleTasks) {
  return runGoalBatch(tasks, exampleTools);
}
