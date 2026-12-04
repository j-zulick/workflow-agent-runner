import { createHash } from "node:crypto";

export const INPUT_LIMIT = 1024 * 1024;
export const REPORT_LIMIT = 4 * INPUT_LIMIT;

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function canonical(value, depth = 0) {
  if (depth > 48) throw new TypeError("JSON exceeds the supported nesting depth");
  if (Array.isArray(value)) return "[" + value.map(item => canonical(item, depth + 1)).join(",") + "]";
  if (isObject(value)) {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonical(value[key], depth + 1)
    ).join(",") + "}";
  }
  if (value === null || typeof value === "boolean" || typeof value === "string" ||
      (typeof value === "number" && Number.isFinite(value))) return JSON.stringify(value);
  throw new TypeError("Expected a JSON value");
}

export function digest(value, limit = REPORT_LIMIT) {
  const bytes = canonical(value);
  if (Buffer.byteLength(bytes) > limit) throw new TypeError("JSON exceeds the supported byte limit");
  return createHash("sha256").update(bytes).digest("hex");
}

export async function readJson(stream, limit = INPUT_LIMIT) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new TypeError("Input exceeds the supported byte limit");
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
