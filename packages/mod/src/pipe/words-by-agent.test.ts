// What a session that isn't registered with the runner is told when it asks for something on its pipe:
// the name its own agent's people know the runner by.

import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { openPipe, readPipeInfo, writeLine } from "./pipe.js";
import { createPipeServer } from "./server.js";

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

const YES = { text: "done" };
const ASKED = [
  { type: "ask", cwd: "C:/w/shop", servers: [], question: "Why?" },
  { type: "take", code: "K4P9-2QXA" },
  { type: "reject", id: "h1" },
  { type: "remind-later", ids: ["h1"], until: 1 },
];

test("a Codex session is told of the Isoplan app, and Claude Code's of Isoplan's runner, as before", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  const server = await createPipeServer({ claudeDir, onChange: () => {}, log: () => {}, ask: async () => YES, take: async () => YES, reject: () => YES, remindLater: () => YES });
  closing.push(() => server.close());
  const info = (await readPipeInfo(claudeDir))!;
  const answers = (source: object) =>
    Promise.all(
      ASKED.map(async (message) => {
        const got: { text?: string }[] = [];
        const socket = (await openPipe(info, (line) => void got.push(line as { text?: string })))!;
        const closed = new Promise((resolve) => socket.on("close", resolve));
        writeLine(socket, { v: 1, token: info.token, session: "t1", ...source, ...message });
        await closed;
        return got[0]?.text;
      }),
    );
  const later = (runner: string) => `This session isn't connected to ${runner} yet: try again in a moment.`;
  const all = (runner: string) => [`The earlier session can't be asked from here: this session isn't connected to ${runner}. Carry on without the answer.`, later(runner), later(runner), later(runner)];
  expect(await answers({ source: "codex" })).toEqual(all("the Isoplan app"));
  expect(await answers({})).toEqual(all("Isoplan's runner"));
  expect(await answers({ source: "an-agent-from-later" })).toEqual([undefined, undefined, undefined, undefined]);
});
