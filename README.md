# Workflow Agent Runner

Run a batch of evidence tasks locally and keep the result and receipt for each task.

## Run the demo

With Node.js 22 or 24, run this command from the repository or extracted release archive. The bundled demo needs no install step, API key, or network connection.

```sh
npm run agent --silent
```

The batch returns `partial` with **three completed tasks and one held task**.

| Task | Result |
| --- | --- |
| Land Cruiser AHC evidence | Returns citations for the U.S. 2006 and 2007 model years. |
| Article structured-data audit | Flags the supplied JSON-LD headline for review against the fixture page title. |
| Editorial review | Returns the search-feature comparison and a source-backed proposal for review. |
| Article with an empty title | Returns `held` with reason `invalid_input`. The receipt retains all three sibling results. |

The [sample receipt](examples/sample-receipt.json) shows each output, the held reason, and the input and result digests. Each run gets a fresh `run_id`.

## Run a batch

```sh
npm run agent --silent -- input.json
npm run agent --silent -- -
```

Supply `{ "tasks": [{ "id": "...", "tool": "...", "input": {} }], "offlineReplay": false }`. The runner validates one to twelve tasks before dispatch and runs up to four workers at a time. IDs must be unique.

- Registered tools include `vehicle-chat`, `structured-data`, `editorial-review`, `editorial-brief`, `outreach-draft`, `index-batch`, `channel-drafts`, and `source-discovery`.
- `structured-data` accepts a page record to generate JSON-LD or `{ "page": {...}, "primary": {...} }` to audit supplied markup against page facts.
- Batch status is `completed` when all tasks return complete results, `partial` when a task is held or partially complete alongside usable results, and `held` when every task is held. Task outcomes retain their own domain statuses. A completed audit can still return `review_required`.
- Set `offlineReplay: true` to check ten fixture queries in normal and unavailable-primary modes, with twenty outcomes, source hashes, and quote offsets. Replay appears separately and a successful replay leaves an all-held batch held. A replay failure makes an otherwise completed run partial.

## Restart recovery

Restart recovery is on `main` after v0.2.0. The v0.2.0 release archive runs the batch demo above and rejects `--state` as an unknown option; use a checkout of `main` for the steps below.

Add `--state DIR` to a CLI run to keep each completed task's output in a local state directory. Without `--state`, runs save nothing and return the same receipt as before.

Each task ID is bound to a digest of its tool and input and to the SHA-256 of the saved artifact bytes. The runner creates the binding (`tasks/`), the artifact (`artifacts/`) and the acknowledgment (`acks/`) once each with an atomic exclusive link. A retry or a competing worker with the same input reuses the saved bytes and never writes a second artifact or acknowledgment.

| Situation on retry | Task result |
| --- | --- |
| Artifact saved, acknowledgment lost | `completed`, `store.action: "resumed"`, the exact saved bytes are acknowledged once |
| Artifact and acknowledgment saved | `completed`, `store.action: "reused"`, nothing written |
| Same task ID, edited input | `held`, reason `task_conflict` with both input digests; the previous record is kept |
| Saved artifact bytes replaced | `held`, reason `artifact_mismatch`; no new acknowledgment |
| Binding or acknowledgment file does not parse, such as empty after power loss | `held`, reason `state_corrupt`; the file is left for inspection |
| A task's state files cannot be read or written during the run | `held`, reason `state_unavailable` |

If `DIR` or its `tasks/`, `artifacts/`, `acks/` and `tmp/` subdirectories cannot be created at startup, for example because `DIR` is a regular file or a new directory you cannot write to, the run stops before any task: exit 2, the error on stderr, and no receipt.

Held tasks do not change their completed siblings. Tasks held by their own tool, such as the demo's `invalid_input` or a task with no `input`, are not saved and run again with the same result as without `--state`. The `offlineReplay` check is never saved and runs its ten fixture queries on every run. Staging files left in `tmp/` by an interrupted process are never read and can be deleted while no run is active.

Replay an interruption between the artifact write and its acknowledgment:

```sh
state="$(mktemp -d)"
npm run agent --silent -- --state "$state" --failpoint after-artifact-write:article-audit   # killed after the write; exit 137
ls "$state/artifacts" "$state/acks"   # article-audit has an artifact and no acknowledgment
npm run agent --silent -- --state "$state" | jq -c '[.status, [.trace[] | .store.action]]'
# ["partial",["resumed","resumed","resumed",null]]: article-audit (second) is always "resumed";
# siblings show "written", "resumed" or "reused" depending on how far the killed run got
```

`npm test` covers the interruption, two competing processes on one state directory, edited input and replaced bytes. MCP keeps its existing `run_workflow_batch` contract and does not save state.

## MCP

Start the local stdio server with `npm run mcp --silent` or configure a client to launch `node /absolute/path/to/tools/agent.mjs --mcp`. Discover and call `run_workflow_batch`. Omit its arguments for the same demo or pass a batch in the `input` argument. MCP uses the keyless coordinator.

The CLI also supports opt-in model ordering with `--model MODEL_ID` and an `OPENAI_API_KEY` environment variable. Only eligible role IDs and types are sent for ordering. Local workers determine the results.

## Legacy entry points

`npm run demo --silent` runs the original fixture suite. Its top-level `status: "completed"` indicates that the supervisor finished evaluating the batch. Read `batch_status` for the aggregate outcome and `outcomes` for individual results. The legacy `trace` field is still available.

`npm run fallback --silent` runs the standalone replay. `npm run mcp:legacy --silent` retains `land_cruiser_reference` and `workflow_fixture_report`.

## Verify

Run `npm run build` and `npm test`. GitHub Actions verifies Node.js 22 and 24 before packaging the source archive, demo receipt, and SHA-256 checksums.

The domain code comes from the Evidence Workflow Suite. This standalone release is based on its Workflow Agent Runner snapshot at `183135fdcd074cd2a21a00e2f348834f6d143556`.
