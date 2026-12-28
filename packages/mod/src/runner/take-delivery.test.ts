// A take accepted on a handover's page for a session of another coding agent than Claude Code: it
// goes in that agent's own way, past the same checks, and is told in its own words.

import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import type { DataLayerLine, MessageTaken } from "../lines.js";
import type { Hooked } from "../pipe/server.js";
import type { TakeDelivery } from "./take-delivery.js";
import { createTakeInSession, HAD_TURNS, type TakeInSessionOptions } from "./take-in-session.js";

const THREAD = "019b4f3a-6c21-7d40-9a5e-3f2b1c0d9e8f";
const CODE = "K4P9-2QXA";

function codexSession(o: Partial<TakeInSessionOptions> & { said?: MessageTaken | null; can?: boolean } = {}) {
  const { said = { taken: true }, can = true, ...options } = o;
  const lines: DataLayerLine[] = [];
  const given: { code: string; command: string }[] = [];
  const logged: string[] = [];
  const hooked: Hooked = { session: THREAD, source: "codex", cwd: "C:/w/shop", since: 1, messages: true, endsTurns: false, experts: false, rejections: false, multiplayer: false, root: "C:/plugins/isoplan", version: "0.30.0", env: {}, closed: new Promise(() => {}), send: (line) => void lines.push(line) };
  const codex: TakeDelivery = { can: () => can, give: async (_hooked, take) => (given.push(take), said) };
  const take = createTakeInSession({ hooked: () => hooked, dir: path.join(tempRoot(), "takes"), isWaiting: () => true, hasTurns: async () => false, uncommitted: async () => null, log: (text) => void logged.push(text), deliveries: { codex }, ...options });
  return { take: () => take(THREAD, CODE), lines, given, logged };
}

test("a Codex session is given the take in Codex's own way, never as a line meant for Claude Code's hooks module", async () => {
  const s = codexSession();
  expect(await s.take()).toEqual({ taken: true });
  expect([s.given, s.lines]).toEqual([[{ code: CODE, command: `$isoplan:take ${CODE}` }], []]);
});

test("a Codex session that can't be given a take, or didn't let it in, is told what to type in Codex", async () => {
  const cant = { problem: `This session's Codex can't take a turn from Isoplan: type $isoplan:take ${CODE} in it.` };
  expect(await codexSession({ can: false }).take()).toEqual(cant);
  // With no way of its own to be given one.
  const none = codexSession({ deliveries: {} });
  expect(await none.take()).toEqual(cant);
  expect(none.lines).toEqual([]);
  const dropped = codexSession({ said: { taken: false, reason: "dropped", why: "busy" } });
  expect(await dropped.take()).toEqual({ problem: `Codex didn't let the take into the session: type $isoplan:take ${CODE} in it.` });
  expect(dropped.logged).toEqual([`handover ${CODE} wasn't taken in session ${THREAD}: dropped (Codex said: busy)`]);
  expect(await codexSession({ said: null }).take()).toEqual({ problem: "The session didn't say whether it took the handover: check it before trying again." });
});

test("every check comes before a Codex session is given anything", async () => {
  for (const [options, problem] of [
    [{ isWaiting: () => false }, "This handover isn't waiting for you any more."],
    [{ hasTurns: async () => true }, HAD_TURNS],
    [{ uncommitted: async () => "C:/w/shop has uncommitted changes." }, "C:/w/shop has uncommitted changes."],
  ] as const) {
    const s = codexSession(options);
    expect(await s.take()).toEqual({ problem });
    expect(s.given).toEqual([]);
  }
});
