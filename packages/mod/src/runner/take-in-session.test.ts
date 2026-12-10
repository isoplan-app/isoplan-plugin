import { createHmac } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import type { DataLayerLine } from "../lines.js";
import type { Hooked } from "../pipe/server.js";
import { createTakeInSession, handoverPageLink } from "./take-in-session.js";

const SESSION = "0b9f3c1e-2d4a-4e8b-9c7d-5a6b7c8d9e0f";

// A registered hooks module that says `word` of each owner-message as it comes (took it, unless given), or says it can't take messages.
function hooks(messages: boolean, sent: DataLayerLine[], cwd = "C:/w/shop", word: object = { taken: true }): Hooked {
  return {
    session: SESSION,
    cwd,
    since: 1,
    messages,
    endsTurns: false,
    experts: false,
    rejections: false,
    root: "C:/plugins/isoplan",
    version: "0.30.0",
    env: {},
    closed: new Promise(() => {}),
    send: (line) => {
      sent.push(line);
      if (line.type === "owner-message") void fs.writeFile(line.file, JSON.stringify(word));
    },
  };
}

test("the handover page's link is the office's, keyed for that session alone", () => {
  const key = createHmac("sha256", "secret-of-h1").update(SESSION).digest("base64url");
  expect(handoverPageLink("wss://office.example/data-layer", "h1", SESSION, "secret-of-h1")).toBe(`https://office.example/handover?id=h1&session=${SESSION}&key=${key}`);
  expect(handoverPageLink("wss://office.example/data-layer", "h1", "s1", "secret-of-h1")).toBeNull();
});

test("Accept runs /isoplan:take as the session's next turn, only for a session open here, a handover waiting for this person, a session that takes messages and a folder with nothing uncommitted", async () => {
  const sent: DataLayerLine[] = [];
  let open: Hooked | null = hooks(true, sent);
  const take = createTakeInSession({
    hooked: (session) => (session === SESSION ? open : null),
    dir: path.join(tempRoot(), "takes"),
    isWaiting: (code) => code === "K4P9-2QXA",
    // Checked for the handover the code names, in the repos it checks out.
    uncommitted: async (cwd, code) => (cwd === "C:/w/dirty" && code === "K4P9-2QXA" ? "C:/w/dirty has uncommitted changes." : null),
    log: () => {},
    sleep: () => new Promise((r) => setTimeout(r, 5)),
  });
  expect(await take(SESSION, "K4P9-2QXA")).toEqual({ taken: true });
  expect(sent).toEqual([{ type: "owner-message", session: SESSION, text: "/isoplan:take K4P9-2QXA", file: expect.stringMatching(/\.json$/) }]);
  expect(await take("1b9f3c1e-2d4a-4e8b-9c7d-5a6b7c8d9e0f", "K4P9-2QXA")).toEqual({ notHere: true });
  expect(await take(SESSION, "K4P9 2QXA; rm")).toMatchObject({ problem: expect.any(String) });
  expect(await take(SESSION, "ABCD-EFGH")).toEqual({ problem: "This handover isn't waiting for you any more." });
  open = hooks(false, sent);
  expect(await take(SESSION, "K4P9-2QXA")).toEqual({ problem: "This session's Claude Code can't take a turn from Isoplan: type /isoplan:take K4P9-2QXA in it." });
  open = hooks(true, sent, "C:/w/dirty");
  expect(await take(SESSION, "K4P9-2QXA")).toEqual({ problem: "C:/w/dirty has uncommitted changes." });
  expect(sent).toHaveLength(1);
});

test("a take the session's Claude Code didn't let in says so on the page, and the runner logs Claude Code's words for why (isoplan-app#469)", async () => {
  const logged: string[] = [];
  const take = createTakeInSession({
    hooked: () => hooks(true, [], "C:/w/shop", { taken: false, reason: "dropped", why: "unknown command isoplan:take" }),
    dir: path.join(tempRoot(), "takes"),
    isWaiting: () => true,
    uncommitted: async () => null,
    log: (text) => void logged.push(text),
    sleep: () => new Promise((r) => setTimeout(r, 5)),
  });
  expect(await take(SESSION, "K4P9-2QXA")).toEqual({ problem: "Claude Code didn't let the take into the session: type /isoplan:take K4P9-2QXA in it." });
  expect(logged).toEqual([`handover K4P9-2QXA wasn't taken in session ${SESSION}: dropped (Claude Code said: unknown command isoplan:take)`]);
});
