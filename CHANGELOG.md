# Unreleased

- Report the released version over MCP. The v0.2.1 server identifies itself as 0.2.0, and the legacy server as 0.1.0.

# 0.2.1

- Resume a batch after an interruption by reusing verified task artifacts already saved to the state directory. A retry checks the task input and artifact bytes before reusing them.
- Report recovered, pending, held, and failed tasks in the restart walkthrough. Check receipt and artifact hashes when replaying the demo.

# 0.2.0

- Run a keyless local batch with a 2006–2007 Toyota Land Cruiser AHC evidence lookup, an Article JSON-LD audit, and an editorial review. The sample receipt includes three completed workers and a held task with an empty title.
- Report completed, partial, and held batches with task outcomes and reasons. The legacy supervisor keeps its original status field and adds `batch_status`.
- Validate up to twelve tasks and run up to four local workers at once across eight registered task types. Replay ten evidence queries in two modes for twenty fixture outcomes.
- Discover and call `run_workflow_batch` over local MCP. The original MCP tools and fixture scripts remain available.
