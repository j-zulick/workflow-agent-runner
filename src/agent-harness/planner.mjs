import { readJson } from "./json.mjs";

const endpoint = "https://api.openai.com/v1/responses";

export function openAIPlanner({ model, apiKey, fetchImpl = fetch }) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/.test(model ?? "") || !apiKey) {
    throw new TypeError("Model routing needs a model ID and OPENAI_API_KEY");
  }
  return async ({ workflow, candidates, signal }) => {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      body: JSON.stringify({
        model,
        store: false,
        max_output_tokens: 512,
        instructions: "Choose a useful execution order for the listed sibling roles. Include every ID exactly once.",
        input: JSON.stringify({ workflow, candidates }),
        parallel_tool_calls: false,
        tool_choice: { type: "function", name: "schedule_roles" },
        tools: [{
          type: "function", name: "schedule_roles", strict: true,
          description: "Order the eligible local roles.",
          parameters: {
            type: "object", additionalProperties: false, required: ["order"],
            properties: { order: { type: "array", items: { type: "string", enum: candidates.map(({ id }) => id) } } },
          },
        }],
      }),
    });
    if (!response.ok) throw new Error("Model routing failed (HTTP " + response.status + ")");
    const body = await readJson(response.body, 128 * 1024);
    const calls = body.output?.filter(item => item.type === "function_call") ?? [];
    if (body.status !== "completed" || calls.length !== 1 || calls[0].name !== "schedule_roles" ||
        typeof calls[0].arguments !== "string" || calls[0].arguments.length > 4096) {
      throw new Error("Model routing did not return one completed scheduling call");
    }
    return JSON.parse(calls[0].arguments).order;
  };
}
