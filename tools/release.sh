#!/usr/bin/env bash
set -euo pipefail

repo=$GITHUB_REPOSITORY
sha=$GITHUB_SHA
version=$(node -p 'require("./package.json").version')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
tag=v$version
archive=workflow-agent-runner-$version.tar.gz
receipt=verification-receipt.json
files=("$archive" "$receipt" SHA256SUMS)
expected_assets=$(printf '%s\n' "${files[@]}" | jq -R . | jq -sc sort)
assets=$(cd "$1" && pwd)

[[ "$PUBLISH_COMMIT" == "$sha" && "$(git rev-parse HEAD)" == "$sha" ]] ||
  { echo "Publish input and checkout must identify the tested commit." >&2; exit 1; }
[[ "$(gh api "repos/$repo" --jq .visibility)" == public ]] ||
  { echo "The destination must be public before publishing." >&2; exit 1; }
current_main() {
  test "$(git ls-remote --exit-code origin refs/heads/main)" = "$sha"$'\t'refs/heads/main
}
verify_hashes() {
  (cd "$1" && sha256sum "$archive" "$receipt" | cmp - SHA256SUMS)
}
current_main
verify_hashes "$assets"

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
verify_archive() {
  local directory=$1
  local extract
  extract=$(mktemp -d "$scratch/extracted.XXXXXXXX")
  tar -xzf "$directory/$archive" -C "$extract"
  (cd "$extract/workflow-agent-runner" && env -u OPENAI_API_KEY node tools/agent.mjs) > "$extract/replayed.json"
  node --input-type=module - "$directory/$receipt" "$extract/replayed.json" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const withoutRunId = path => {
  const report = JSON.parse(readFileSync(path, "utf8"));
  delete report.run_id;
  return report;
};

const [published, replayed] = process.argv.slice(2).map(withoutRunId);
assert.equal(replayed.status, "partial");
assert.deepEqual(replayed, published);
JS
}
verify_archive "$assets"
releases=$(gh api --paginate "repos/$repo/releases" |
  jq -sc --arg tag "$tag" '[.[][] | select(.tag_name == $tag)]')
if [[ "$(jq length <<< "$releases")" == 0 ]]; then
  existing_tag=$(git ls-remote origin "refs/tags/$tag")
  test -z "$existing_tag"
  awk -v version="$version" '
    /^# / { if (found) exit; found = ($0 == "# " version) }
    found { print }
  ' CHANGELOG.md > "$scratch/notes.md"
  test -s "$scratch/notes.md"
  gh release create "$tag" --repo "$repo" --target "$sha" --title "$tag" --draft --notes-file "$scratch/notes.md"
else
  test "$(jq length <<< "$releases")" = 1
fi
metadata=$(gh release view "$tag" --repo "$repo" --json targetCommitish,isDraft,assets)
jq -e --arg sha "$sha" --argjson expected "$expected_assets" '
  .targetCommitish == $sha and (([.assets[].name] - $expected) == [])
' <<< "$metadata" >/dev/null
if jq -e .isDraft <<< "$metadata" >/dev/null; then
  for file in "${files[@]}"; do
    if ! jq -e --arg name "$file" '.assets | any(.name == $name)' <<< "$metadata" >/dev/null; then
      gh release upload "$tag" "$assets/$file" --repo "$repo"
    fi
  done
  mkdir "$scratch/draft"
  gh release download "$tag" --repo "$repo" --dir "$scratch/draft"
  for file in "${files[@]}"; do cmp "$assets/$file" "$scratch/draft/$file"; done
  current_main
  gh release edit "$tag" --repo "$repo" --draft=false
fi

metadata=$(gh release view "$tag" --repo "$repo" --json targetCommitish,isDraft,assets)
jq -e --arg sha "$sha" --argjson expected "$expected_assets" '
  .targetCommitish == $sha and (.isDraft | not) and ([.assets[].name] | sort) == $expected
' <<< "$metadata" >/dev/null
test "$(git ls-remote --exit-code origin "refs/tags/$tag")" = "$sha"$'\t'"refs/tags/$tag"
for file in "${files[@]}"; do
  curl -q --fail --silent --show-error --location --retry 4 --retry-all-errors --max-time 60 \
    --output "$scratch/$file" "https://github.com/$repo/releases/download/$tag/$file"
  cmp "$assets/$file" "$scratch/$file"
done
verify_hashes "$scratch"
verify_archive "$scratch"
echo "Verified public release $tag at $sha"
