// When Isoplan's app has a new Codex window show a waiting handover's menu, and what it does with a take
// picked there. Codex's background server is made up.

import fs from "node:fs";
import path from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { tempRoot } from "../../../data-layer/fixture.js";
import type { SessionNotice } from "../../../lines.js";
import { HANDOVER } from "../session-fixture.js";
import type { BackgroundServer, OpenSession } from "./background-server.js";
import { openWaitingPopups } from "./waiting-popup.js";

const NEW: OpenSession = { folder: "/team/app", isUnused: true, isSubagents: false };

function computer({ configToml = "", codes = ["ABCD-EFGH"], invitations = [] as string[], isCutOff = false } = {}) {
  const home = tempRoot();
  fs.mkdirSync(path.join(home, "app-server-control"));
  fs.writeFileSync(path.join(home, "app-server-control", "app-server-control.sock"), "");
  fs.writeFileSync(path.join(home, "config.toml"), configToml);
  const made = {
    codes,
    sessions: {} as Record<string, OpenSession | null>,
    known: new Set<string>(),
    opened: 0,
    /** Its socket is there, and nothing answers on it. */
    isCutOff,
    home,
    asked: [] as string[],
    prompts: [] as string[],
    /** What the person does with the menu. */
    answer: async (): Promise<object> => ({}),
  };
  const server: BackgroundServer = {
    threads: async () => Object.keys(made.sessions),
    session: async (thread) => made.sessions[thread]!,
    callIsoplan: async (thread, tool) => (made.asked.push(`${thread} ${tool}`), JSON.stringify(await made.answer())),
    prompt: async (thread, text) => void made.prompts.push(`${thread} ${text}`),
    isOpen: () => true,
    close: () => {},
  };
  onTestFinished(
    openWaitingPopups({
      codex: async () => ({ command: ["/bin/codex"], home }),
      notices: async (_session, folder) => made.codes.map((code) => ({ kind: "handover-waiting", ...HANDOVER, code, here: folder === "/team/app" }) as SessionNotice),
      invitations: async (folder) => (folder === null || folder === "/team/app" ? invitations : []),
      isKnown: (session) => made.known.has(session),
      config: async () => ({ codexPopupLookSeconds: 0.01 }),
      log: () => {},
      connect: async () => {
        made.opened++;
        if (made.isCutOff) throw new Error("it didn't answer");
        return server;
      },
    }),
  );
  return made;
}
const looks = () => new Promise((resolve) => setTimeout(resolve, 100));

test("a new window in the handover's repo is asked once, and a take picked there is typed as its first prompt", async () => {
  const here = computer();
  here.answer = async () => ({ take: "ABCD-EFGH" });
  here.sessions.a = NEW;
  await expect.poll(() => here.prompts).toEqual(["a $isoplan:take ABCD-EFGH"]);
  await looks();
  expect(here.asked).toEqual(["a waiting_handover"]);
});

test("a background server that was cut off is tried ever less often, and one that starts in its place at once", async () => {
  const here = computer({ isCutOff: true });
  here.sessions.a = NEW;
  await new Promise((resolve) => setTimeout(resolve, 600));
  // At each look, every 10 ms, it would have been dozens of times.
  expect(here.opened).toBeGreaterThan(1);
  expect(here.opened).toBeLessThan(8);
  here.isCutOff = false;
  const socket = path.join(here.home, "app-server-control", "app-server-control.sock");
  fs.rmSync(socket);
  fs.writeFileSync(socket, "");
  await expect.poll(() => here.asked, { timeout: 200 }).toEqual(["a waiting_handover"]);
});

test("closed there, it isn't opened again but for another handover, and never two at once", async () => {
  const here = computer();
  let close = () => {};
  here.answer = () => new Promise((resolve) => (close = () => resolve({})));
  here.sessions.a = NEW;
  await expect.poll(() => here.asked).toHaveLength(1);
  here.codes.push("JKLM-NPQR");
  await looks();
  expect(here.asked).toHaveLength(1);
  close();
  await expect.poll(() => here.asked).toHaveLength(2);
  close();
  await looks();
  expect(here.asked).toHaveLength(2);
  expect(here.prompts).toEqual([]);
});

test("a session with work in it, a subagent's, one in another folder, and one the app heard of itself are left alone", async () => {
  const here = computer();
  here.known.add("known");
  here.sessions = { used: { ...NEW, isUnused: false }, sub: { ...NEW, isSubagents: true }, unread: null, else: { ...NEW, folder: "/other" }, known: NEW };
  await looks();
  expect(here.asked).toEqual([]);
});

test("with no handover waiting, or Isoplan's own footer, Codex isn't even asked", async () => {
  const none = computer({ codes: [] });
  none.sessions.a = NEW;
  const ours = computer({ configToml: '[tui]\nstatus_line_provider = { server = "isoplan", tool = "footer" }\n' });
  ours.sessions.a = NEW;
  await looks();
  expect(none.opened).toBe(0);
  expect(ours.opened).toBe(0);
});

test("so is an invitation, with no handover waiting, and a join picked there is typed too", async () => {
  const here = computer({ codes: [], invitations: ["mp-1"] });
  here.answer = async () => ({ join: true });
  here.sessions = { a: NEW, else: { ...NEW, folder: "/other" } };
  await expect.poll(() => here.prompts).toEqual(["a Join the multiplayer session."]);
  await looks();
  expect(here.asked).toEqual(["a waiting_handover"]);
});
