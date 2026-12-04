import { runExamples } from "./examples-suite.mjs";

const report = runExamples();
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
if (report.outcomes.some(outcome => outcome.status === "held")) process.exitCode = 1;
