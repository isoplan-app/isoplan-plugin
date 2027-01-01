// Asking Codex which hooks it has, of a stand-in that answers as `codex app-server` does.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../../data-layer/fixture.js";
import { createListHooks } from "./list-hooks.js";

test("a hook of another tool's with a line separator in it is a hook like any other", async () => {
  const codexHome = tempRoot();
  const script = path.join(codexHome, "codex.mjs");
  const hooks = [{ command: "say 'one\u2028two\u2029three'" }, { command: null, eventName: "stop" }];
  // JSON.stringify leaves both characters as they are, and so does Codex.
  fs.writeFileSync(script, `process.stdin.on("data", () => {}); console.log(${JSON.stringify(JSON.stringify({ id: 2, result: { data: [{ hooks }] } }))});`);
  const log: string[] = [];
  const list = createListHooks({ command: async () => [process.execPath, script], codexHome, timeoutMs: 10_000, log: (text) => void log.push(text) });
  expect(await list(codexHome)).toEqual(hooks);
  expect(log).toEqual([]);
});
