import { createHash } from "node:crypto";

export function verifyFixtureSources(records, manifest) {
  const hashes = manifest?.hashes;
  if (manifest?.schema !== "fixture-source-hashes/1" || !hashes || Object.keys(hashes).length !== records.length) {
    throw new Error("Fixture manifest or record count mismatch");
  }
  for (const record of records) {
    const hash = createHash("sha256").update(record.text, "utf8").digest("hex");
    if (hashes[record.key] !== hash) throw new Error("Fixture source hash mismatch for " + record.key);
  }
  return hashes;
}
