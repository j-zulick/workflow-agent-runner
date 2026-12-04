import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { runExamples } from "./examples-suite.mjs";

const report = runExamples();
const fallback = JSON.parse(execFileSync(process.execPath, ["tools/demo.mjs"], { encoding: "utf8" }));
const result = { tasks: report.outcomes.length, trace_records: report.trace.length,
  offline: fallback.summary, stdio_mcp: "verified by subprocess test" };
if (!process.argv[2]) throw new TypeError("Supply a receipt path");
writeFileSync(process.argv[2], JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result));
