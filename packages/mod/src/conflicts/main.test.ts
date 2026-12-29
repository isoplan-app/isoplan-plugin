// The script a hooks module runs for what its session's agent says about a conflict, against the runner's
// pipe: a real pipe, with a stand-in for what the runner does with it.

import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { openPipe, readPipeInfo, writeLine } from "../pipe/pipe.js";
import { createPipeServer } from "../pipe/server.js";
import { NOT_RUNNING, runConflict } from "./main.js";
import type { ConflictRequest, PipeConflict } from "./request.js";

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function runner(o: { agreesOnConflicts?: true; registered?: boolean } = {}) {
  const claudeDir = path.join(tempRoot(), "claude");
  const asked: PipeConflict[] = [];
  const log: string[] = [];
  const server = await createPipeServer({ claudeDir, onChange: () => {}, ask: async () => ({ text: "" }), log: (text) => void log.push(text), conflicts: async (request) => (asked.push(request), request.request.do === "shown" ? { text: "" } : { text: "Proposed.", failed: true }) });
  closing.push(() => server.close());
  if (o.registered !== false) {
    const info = (await readPipeInfo(claudeDir))!;
    const socket = (await openPipe(info, () => {}))!;
    closing.push(() => socket.destroy());
    writeLine(socket, { type: "hello", v: 1, token: info.token, session: "s1", cwd: "C:/w/shop", since: 1, messages: false, root: "C:/p", version: "1.0.0", ...(o.agreesOnConflicts && { agreesOnConflicts: true }) });
    await expect.poll(() => server.hooked("s1")).not.toBeNull();
  }
  const says = (request: unknown) => runConflict(["--session", "s1", "--cwd", "C:/elsewhere"], JSON.stringify(request), claudeDir);
  return { server, asked, log, says };
}

const agree: ConflictRequest = { do: "agree-on-conflict", key: "toolu_1", said: { outcome: "agree", file: "cart.ts" } };

test("what the agent says goes to the runner as its session, in that session's folder, and what comes of it back", async () => {
  const { says, asked, log } = await runner();
  expect(await says(agree)).toEqual({ text: "Proposed.", code: 2 });
  expect(await says({ do: "shown", server: "wss://a", id: "cf-1", revision: 2 } satisfies ConflictRequest)).toEqual({ text: "", code: 0 });
  expect(asked.map(({ cwd, request }) => [cwd, request])).toEqual([["C:/w/shop", agree], ["C:/w/shop", { do: "shown", server: "wss://a", id: "cf-1", revision: 2 }]]);
  // No word of what was said is in the log.
  expect(log.join("\n")).toMatch(/s1 [^\n]*conflict/);
  expect(log.join("\n")).not.toMatch(/cart\.ts/);
});

test("a hooks module says whether it can take part", async () => {
  expect((await runner({ agreesOnConflicts: true })).server.hooked("s1")).toMatchObject({ agreesOnConflicts: true });
  expect((await runner()).server.hooked("s1")).toMatchObject({ agreesOnConflicts: false });
});

test("without the runner, or a session it knows, the agent is told that nothing was sent", async () => {
  expect(await runConflict(["--session", "s1", "--cwd", "C:/w"], JSON.stringify(agree), path.join(tempRoot(), "claude"))).toEqual({ text: NOT_RUNNING, code: 2 });
  const { says, asked } = await runner({ registered: false });
  expect(await says(agree)).toEqual({ text: NOT_RUNNING, code: 2 });
  expect(asked).toEqual([]);
});

test("what isn't a request goes nowhere", async () => {
  const { says, asked } = await runner();
  for (const not of ["text", { do: "agree-on-conflict", key: 3, said: {} }, { do: "shown", server: "a", id: "cf-1", revision: "2" }, { do: "delete" }]) expect((await says(not)).code).toBe(2);
  expect(asked).toEqual([]);
});
