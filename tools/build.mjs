import { runExamples } from "./examples-suite.mjs";
const report = runExamples();
if (report.outcomes.length !== 8 || report.outcomes.some(outcome => outcome.status === "held")) {
  throw new Error("The bundled example batch did not complete as expected");
}
