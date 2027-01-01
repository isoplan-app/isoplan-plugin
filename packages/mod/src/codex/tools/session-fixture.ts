// A Codex session on a made-up computer for the tests of what its tools and its person's takes do: real
// git, a stand-in office, and Isoplan's app as far as it answers this session. What goes through a real
// pipe, and a real Codex, is tested in runner-link/ and kit-codex/.

import fs from "node:fs";
import path from "node:path";
import { onTestFinished, vi } from "vitest";
import type { WaitingHandover } from "../../band/handover-rows.js";
import { loadConfig } from "../../data-layer/config.js";
import { modDir, tempRoot } from "../../data-layer/fixture.js";
import { candidatesOf, machineHomeIo } from "../../data-layer/home.js";
import { nodeIo } from "../../data-layer/io.js";
import { git, remoteAndClone } from "../../handoff/fixture.js";
import { connectedComputer, standInOffice } from "../../handoff/office-fixture.js";
import { NOTHING_DRAWN, offerDrawn } from "../footer/drawn-offer.js";
import type { ToolCall } from "../mcp/tools.js";
import type { CodexParts } from "../parts.js";
import { readPluginFiles } from "../plugin-files.js";
import type { PersonsPrompt } from "../prompt/step.js";
import type { FromApp, ToApp } from "../runner-link/ask-app.js";
import { createThreads } from "../thread/thread.js";

export const THREAD = "019b4f3a-6c21-7d40-9a5e-3f2b1c0d9e8f";

export interface AppAnswers {
  /** What the app knows of the session; null while it hasn't it. */
  about: { folder: string | null; editedFiles: string[]; hasTurns: boolean; mayBeACopy?: true } | null;
  notes: string | null;
  /** The answers to all that is answered in words: an ask, a reject, a remind-later. */
  text: (message: ToApp) => { text: string; failed?: true };
}

/** Sam's handover h9 waits in the office for this person, under ABCD-EFGH. `old`: this computer last read the office's list of repos an hour ago. `on`: what happens as the office hears a message of that type. */
export async function codexSession({ handoff = {} as object, on = {} as Record<string, () => void>, old = false } = {}) {
  const root = tempRoot();
  const { remote, clone } = remoteAndClone(root);
  const giver = remoteAndClone(root, "giver").clone;
  git(giver, "switch", "-q", "-c", "isoplan/handoff/h9");
  fs.writeFileSync(path.join(giver, "app.js"), "console.log(9);\n");
  git(giver, "commit", "-aqm", "work in progress");
  git(giver, "push", "-q", "origin", "isoplan/handoff/h9");
  const project = (await candidatesOf(clone, machineHomeIo(12))).projects[0]!.id;
  type Answers = NonNullable<NonNullable<Parameters<typeof standInOffice>[0]>["answers"]>;
  const answers: Answers = {
    // As the office answers it: its title comes only with the handovers that wait.
    take: () => ({ type: "handoff", handoff: { id: "h9", brief: "Goal: the refund button.", repos: [{ path: ".", remote, branch: "isoplan/handoff/h9", commit: git(giver, "rev-parse", "HEAD") }], ...handoff } }),
    "hand-over-check": (m) => ({ type: "hand-over-ready", handoff: m.handoff, to: { id: "claude:sam", name: "Sam" } }),
    "hand-over": (m) => ({ type: "handed-over", handoff: (m.handoff as { id: string }).id, to: { id: "claude:sam", name: "Sam" }, code: "WXYZ-2345" }),
  };
  for (const [type, happens] of Object.entries(on)) {
    const says = answers[type];
    answers[type] = (m) => (happens(), says?.(m)) as ReturnType<Answers[string]>;
  }
  const office = await standInOffice({ room: () => ({ project, repos: [{ path: ".", remote }] }), answers, repos: [project] });
  onTestFinished(office.close);
  const claudeDir = connectedComputer(root, [{ label: "Shop", server: office.server, repos: [project], ...(old && { old }) }]).CLAUDE_CONFIG_DIR!;
  vi.stubEnv("CLAUDE_CONFIG_DIR", claudeDir);
  onTestFinished(() => void vi.unstubAllEnvs());

  const app: AppAnswers = { about: { folder: clone, editedFiles: [], hasTurns: false }, notes: null, text: () => ({ text: "" }) };
  const told: ToApp[] = [];
  const answer = (message: ToApp): object => {
    if (message.type === "agent-session") return app.about ? { about: { ...app.about, isNew: !app.about.hasTurns, officesTake: { [office.server]: true } } } : { unregistered: true };
    if (message.type === "agent-notes") return app.notes === null ? {} : { context: app.notes };
    return app.text(message);
  };
  const plugin = readPluginFiles(modDir);
  const parts: CodexParts = {
    claudeDir,
    codexHome: path.join(root, "codex"),
    plugin,
    config: () => loadConfig(plugin.over(nodeIo()), path.join(modDir, "config.json"), path.join(claudeDir, "isoplan", "config.json")),
    threads: createThreads(),
    askApp: async <Answer>(message: ToApp) => (told.push(message), { answer: answer(message) as Answer }) as FromApp<Answer>,
    log: () => {},
  };
  const thread = parts.threads.of(THREAD);
  thread.folder = clone;
  // Its footer is on the screen, with the hooks approved: it offers what waits.
  thread.readAt = Date.now();
  Object.assign(thread.shown, { app: "up", hooks: "approved" });
  const handover: WaitingHandover = { id: "h9", title: "Refund button", from: "Sam", code: "ABCD-EFGH", repo: "clone", here: true, rejectable: true, server: office.server };
  thread.shown.waiting = new Map([[office.server, [handover]]]);

  const never = new AbortController().signal;
  /** A call of the model's, by the session's lead unless `more` says another. */
  const call = (more: Partial<ToolCall> = {}): ToolCall => ({ thread: THREAD, session: THREAD, callId: "call-1", signal: never, forms: { ask: async () => ({ did: "unseen" }) }, ...more });
  const prompt = (text: string, signal = never): PersonsPrompt => {
    // Its footer offers what waited as the first one was typed, unless a test drew it.
    if (thread.drawnOffer === NOTHING_DRAWN) offerDrawn(thread);
    return { text, thread, folder: clone, signal, forms: { ask: async () => ({ did: "unseen" }) }, typedBy: async () => "person" };
  };
  return { root, remote, clone, giver, office, app, told, parts, thread, handover, call, prompt, heard: () => office.heard.map((m) => m.type), branch: () => git(clone, "branch", "--show-current") };
}
