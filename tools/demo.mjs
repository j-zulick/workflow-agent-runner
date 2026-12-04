import { replayOfflineSearch } from "./offline-replay.mjs";

process.stdout.write(JSON.stringify(await replayOfflineSearch(), null, 2) + "\n");
