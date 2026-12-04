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

## MCP

Start the local stdio server with `npm run mcp --silent` or configure a client to launch `node /absolute/path/to/tools/agent.mjs --mcp`. Discover and call `run_workflow_batch`. Omit its arguments for the same demo or pass a batch in the `input` argument. MCP uses the keyless coordinator.

The CLI also supports opt-in model ordering with `--model MODEL_ID` and an `OPENAI_API_KEY` environment variable. Only eligible role IDs and types are sent for ordering. Local workers determine the results.

## Legacy entry points

`npm run demo --silent` runs the original fixture suite. Its top-level `status: "completed"` indicates that the supervisor finished evaluating the batch. Read `batch_status` for the aggregate outcome and `outcomes` for individual results. The legacy `trace` field is still available.

`npm run fallback --silent` runs the standalone replay. `npm run mcp:legacy --silent` retains `land_cruiser_reference` and `workflow_fixture_report`.

## Verify

Run `npm run build` and `npm test`. GitHub Actions verifies Node.js 22 and 24 before packaging the source archive, demo receipt, and SHA-256 checksums.

The domain code comes from the Evidence Workflow Suite. This standalone release is based on its Workflow Agent Runner snapshot at `183135fdcd074cd2a21a00e2f348834f6d143556`.
