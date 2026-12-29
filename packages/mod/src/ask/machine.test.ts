// Asking the earlier session from a coding agent other than Claude Code (isoplan-app#490): against a
// stand-in office, whose session the hello says it is, and that nothing goes to an office that
// doesn't take that agent's sessions.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { agentWords } from "../agent-words.js";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { candidatesOf, machineHomeIo } from "../data-layer/home.js";
import { remoteAndClone } from "../handoff/fixture.js";
import { connectedComputer, standInOffice } from "../handoff/office-fixture.js";
import { askFromMachine, type MachineAsk } from "./machine.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const THREAD = "019b4f3a-6c21-7d40-9a5e-3f2b1c0d9e8f";
const ANSWER = { type: "asked", question: "q1", text: "Which branch?", state: "answered", answer: "main", owner: "Sam" };

const closers: (() => unknown)[] = [];
beforeEach(() => vi.stubEnv("CLAUDE_CONFIG_DIR", ""));
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const close of closers.splice(0)) await close();
});

async function computer(o: Parameters<typeof standInOffice>[0] = { answers: { "ask-room": () => ANSWER } }) {
  const root = tempRoot();
  const { clone } = remoteAndClone(root);
  const office = await standInOffice(o);
  closers.push(office.close);
  const env = connectedComputer(root, [{ label: "Shop", server: office.server, repos: [(await candidatesOf(clone, machineHomeIo(12))).projects[0]!.id] }]);
  vi.stubEnv("CLAUDE_CONFIG_DIR", env.CLAUDE_CONFIG_DIR!);
  const ask = (more: Partial<MachineAsk>) => askFromMachine({ session: THREAD, cwd: clone, servers: [office.server], question: "Which branch?", appDir: modDir, scan: async () => null, ...more });
  return { office, ask };
}

test("a Codex session asks as itself, in an office that takes Codex's sessions", async () => {
  const c = await computer();
  expect((await c.ask({ source: "codex", officeTakes: () => true })).text).toContain("main");
  expect(c.office.heard).toMatchObject([{ type: "hello", source: "codex", session: `codex:${THREAD}` }, { type: "ask-room", question: "Which branch?" }, { type: "asked-ack" }]);
});

test("a Codex session's question isn't sent to an office that doesn't take Codex's sessions, hasn't said so, or was never asked whether it does", async () => {
  const c = await computer();
  for (const officeTakes of [() => false, () => null, undefined]) expect(await c.ask({ source: "codex", ...(officeTakes && { officeTakes }) })).toEqual({ text: expect.stringMatching(/^The earlier session can't be asked: .*Shop office.*Carry on without the answer\.$/), failed: true });
  expect(c.office.heard).toEqual([]);
  // Every office takes Claude Code's, so its own ask never waits on that.
  expect((await c.ask({ officeTakes: () => false })).text).toContain("main");
  expect(c.office.heard[0]).toMatchObject({ source: "claude-code", session: `claude-code:${THREAD}` });
});

test("a Codex session's question in an office this computer isn't paired with says that a link pairs it, not to try again", async () => {
  const c = await computer();
  const said = await c.ask({ source: "codex", officeTakes: () => null, isUnpaired: (server) => server === c.office.server });
  expect(said).toEqual({ text: expect.stringContaining("This computer needs pairing with the office"), failed: true });
  expect(said.text).not.toContain("Try again in a moment");
  expect(c.office.heard).toEqual([]);
});

test("an office that refuses the pairing says where each agent's person finds the link", async () => {
  for (const source of ["codex", "claude-code"] as const) {
    const c = await computer({ refuses: "not-paired" });
    expect(await c.ask({ source, officeTakes: () => true })).toEqual({ text: `${agentWords(source).askNotPaired} Carry on without the answer.`, failed: true });
  }
}, 60000);
