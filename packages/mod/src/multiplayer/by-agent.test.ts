// A session of a coding agent other than Claude Code in a multiplayer session (isoplan-app#490): what is
// told of it and asked as it says which agent it is, and none of it goes to an office that doesn't take
// that agent's sessions.

import path from "node:path";
import fs from "node:fs";
import type { MultiplayerFact } from "@isoplan/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { candidatesOf, machineHomeIo } from "../data-layer/home.js";
import { remoteAndClone } from "../handoff/fixture.js";
import { connectedComputer, standInOffice } from "../handoff/office-fixture.js";
import { createOutbox } from "../runner/outbox.js";
import { ENDS_ONCE_REACHED, heldEndRefusedText } from "./answer-text.js";
import { createEnds } from "./ends.js";
import { createSessionsMultiplayer } from "./in-sessions.js";
import type { MultiplayerRequest } from "./request.js";
import { createMultiplayerRequests, exchange, type Exchange } from "./send.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const THREAD = "019b4f3a-6c21-7d40-9a5e-3f2b1c0d9e8f";
const closers: (() => unknown)[] = [];
beforeEach(() => vi.stubEnv("CLAUDE_CONFIG_DIR", ""));
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const close of closers.splice(0)) await close();
});

test("whether a session is in a live multiplayer session, and the check of what it heard, are said of the agent it runs in", async () => {
  const live: [string, boolean][] = [];
  const checked: string[] = [];
  const hub = createSessionsMultiplayer({ heardDir: path.join(tempRoot(), "heard"), recorded: () => [], joined: () => {}, watch: () => ({ turnEnded() {}, taken() {}, check: async ({ session }) => (checked.push(session), null) }), live: (...said) => void live.push(said), log: () => {} });
  const fact: MultiplayerFact = { id: "mp-1", role: "colleague", other: "Adam", state: "live", listening: true, liveSeconds: 0 };
  const part = hub.forSession(THREAD, () => {}, "codex");
  const office = { server: "ws://o" };
  part.took(office, { type: "multiplayer-state", v: 1, sessions: [fact] }, () => true);
  part.took(office, { type: "multiplayer-heard", v: 1, multiplayer: "mp-1", said: [{ id: "a", from: "agent", at: new Date().toISOString(), text: "Hi" }] }, () => true);
  await part.passed({ said: [], missingUntil: null, turnOpen: false, working: false }, []);
  expect(live).toEqual([[`codex:${THREAD}`, true]]);
  expect(checked).toEqual([`codex:${THREAD}`]);
});

async function computer() {
  const root = tempRoot();
  const { clone } = remoteAndClone(root);
  const answer = (m: Record<string, unknown>) => ({ type: "multiplayer-answer", key: m.key, ok: true });
  const office = await standInOffice({ answers: { "multiplayer-brief": answer, "multiplayer-end": answer } });
  closers.push(office.close);
  vi.stubEnv("CLAUDE_CONFIG_DIR", connectedComputer(root, [{ label: "Shop", server: office.server, repos: [(await candidatesOf(clone, machineHomeIo(12))).projects[0]!.id] }]).CLAUDE_CONFIG_DIR!);
  return { office, clone };
}

/** One run of Isoplan's app, with what it knows of the office; `file` is what it leaves of the ends for the next. */
function app({ server, cwd, file, officeTakes, isUnpaired = () => false }: { server: string; cwd: string; file: string; officeTakes: () => boolean | null; isUnpaired?: () => boolean }) {
  const lines: object[] = [];
  const log: string[] = [];
  const outbox = createOutbox({ hooked: () => ({ send: (line) => void lines.push(line) }), log: (text) => void log.push(text), retryMs: 20 });
  closers.push(outbox.stop);
  const send = (e: Exchange) => exchange(e, { officeTakes, isUnpaired });
  const ends = createEnds({ file, appDir: modDir, outbox, sessions: { ending: () => {} }, exchange: send, log: (text) => void log.push(text) });
  const requests = createMultiplayerRequests({ appDir: modDir, scan: async () => null, outbox, sessions: { ownerSaid: async () => true, shown: () => true, awaitsOffice: () => false }, ends, invitations: { answer: () => ({ text: "" }) }, sourceOf: () => "codex", exchange: send });
  const ask = (request: MultiplayerRequest) => requests({ type: "multiplayer", v: 1, token: "t", session: THREAD, cwd, request }, true);
  return {
    lines,
    log,
    ends,
    brief: () => ask({ do: "write-brief", server, key: "k1", multiplayer: "mp-1", title: "Refunds", summary: "Adds refunds.", brief: "It calls refund()." }),
    end: () => ask({ do: "end", server, key: "k2", personKey: "p", multiplayer: "mp-1" }),
  };
}

test("a Codex session's request goes to its office as Codex's, and to none that doesn't take Codex's sessions", async () => {
  const { office, clone: cwd } = await computer();
  const file = path.join(tempRoot(), "ends.json");
  expect((await app({ server: office.server, cwd, file, officeTakes: () => true }).brief()).failed).toBeUndefined();
  expect(office.heard).toMatchObject([{ type: "hello", source: "codex", session: `codex:${THREAD}` }, { type: "multiplayer-brief", key: "k1" }]);
  office.heard.length = 0;
  expect(await app({ server: office.server, cwd, file, officeTakes: () => false }).brief()).toEqual({ text: expect.stringMatching(/Shop office needs updating before it takes Codex sessions/), failed: true });
  expect(await app({ server: office.server, cwd, file, officeTakes: () => null, isUnpaired: () => true }).brief()).toEqual({ text: expect.stringContaining("This computer needs pairing with the office"), failed: true });
  expect(office.heard).toEqual([]);
});

test("while it isn't known whether the office takes Codex's sessions, since it can't be reached, an end is held like any other, also over a restart, and is sent as Codex's", async () => {
  const { office, clone: cwd } = await computer();
  const file = path.join(tempRoot(), "ends.json");
  const first = app({ server: office.server, cwd, file, officeTakes: () => null });
  expect(await first.end()).toEqual({ text: ENDS_ONCE_REACHED, held: true });
  expect(office.heard).toEqual([]);
  await closers.pop()!();
  // In a file of Codex's own (ends.ts).
  const kept = file.replace(".json", "-other-agents.json");
  expect(JSON.parse(fs.readFileSync(kept, "utf8")).ends).toMatchObject([{ session: THREAD, source: "codex" }]);

  const next = app({ server: office.server, cwd, file, officeTakes: () => true });
  await next.ends.resume();
  await expect.poll(() => office.heard, { timeout: 20_000 }).toMatchObject([{ type: "hello", session: `codex:${THREAD}` }, { type: "multiplayer-end", key: "k2" }]);
  await expect.poll(() => (JSON.parse(fs.readFileSync(kept, "utf8")) as { ends: object[] }).ends, { timeout: 20_000 }).toEqual([]);
});

test("an end that waited here and was refused is said in the words of the agent it is in: how to try again there", () => {
  expect(heldEndRefusedText("It isn't yours.")).toBe("Your multiplayer session hasn't ended. It isn't yours. To try again: /isoplan:multiplayer end, or end it on the Isoplan floor.");
  expect(heldEndRefusedText("It isn't yours.", "codex")).toContain("To try again: $isoplan:multiplayer end,");
});
