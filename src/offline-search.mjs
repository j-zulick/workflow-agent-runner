import { answerQuestion } from "./retrieve.mjs";

export function offlineSearch(request) {
  const primary = request.primary;
  if (!["available", "unavailable", "timeout"].includes(primary?.state)) {
    throw new TypeError("Unknown primary state");
  }
  if (primary.state === "available") {
    const response = answerQuestion({ ...request, feeds: primary.feeds });
    return { ...response, route: "primary_fixture", primary_state: primary.state };
  }
  const response = answerQuestion({ ...request, feeds: request.feeds });
  return { ...response, route: "local_fixture", primary_state: primary.state };
}
