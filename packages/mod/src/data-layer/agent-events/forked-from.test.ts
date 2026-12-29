// A session that began as a copy of others, as its agent's hooks tell of it: whose conversations it holds
// is known from its start on, and said with its facts.

import { MAX_COPIED_FROM } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { by, madeUpRepo, storeIn, takeAll, type Store } from "./sessions-fixture.js";
import type { ForkedFrom } from "./event.js";
import { defaults } from "../fixture.js";

const repo = madeUpRepo("/repo");
const started = (session: string, forkedFrom?: ForkedFrom, source = "fork") => {
  const lead = by(session, "/repo");
  return [{ ...lead.start(source), ...(forkedFrom && { forkedFrom }) }, lead.prompt("Go on")];
};
const read = (store: Store, session: string, more: { now?: number; isOpen?: boolean } = {}) =>
  store.sessions.read({ sessionId: session, cwd: "/repo", now: store.sessions.state(session)!.lastAt + 1000, config: defaults, resolve: repo.resolve, projectOf: repo.projectOf, rootCommit: repo.rootCommit, ...more });

test("a fork's facts name the sessions it holds the conversation of, under their agent's name, also after the app starts again; another session's name none", async () => {
  const store = await storeIn(repo);
  await takeAll(store, [...started("c", { sessions: ["a", "b"], isAll: true }), ...started("s", undefined, "startup")]);
  for (const now of [store, await storeIn(repo, { claudeDir: store.claudeDir })]) {
    const fork = await read(now, "c");
    expect([fork.copiedFrom, fork.facts!.session.copiedFrom]).toEqual([["a", "b"], ["codex:a", "codex:b"]]);
    const other = await read(now, "s");
    expect([other.copiedFrom, other.facts!.session]).toEqual([undefined, expect.not.objectContaining({ copiedFrom: expect.anything() })]);
  }
});

test("a fork of which it isn't known what it was made from is said to be a copy, of none that is known", async () => {
  const store = await storeIn(repo);
  await takeAll(store, started("c", { sessions: [], isAll: false }));
  const fork = await read(store, "c");
  expect(fork.copiedFrom).toEqual([]);
  expect(fork.facts!.session).not.toHaveProperty("copiedFrom");
});

test("what was known in full isn't lost to a later start that could read less, and what is read later is kept", async () => {
  const store = await storeIn(repo);
  await takeAll(store, [...started("c", { sessions: ["a", "b"], isAll: true }), ...started("c", { sessions: ["b"], isAll: false }, "resume"), ...started("c", undefined, "compact")]);
  expect(store.sessions.state("c")!.forkedFrom).toEqual({ sessions: ["a", "b"], isAll: true });
  await takeAll(store, started("d", { sessions: ["b"], isAll: false }));
  await store.sessions.keepOrigin("d", { sessions: ["a", "b"], isAll: true });
  expect((await storeIn(repo, { claudeDir: store.claudeDir })).sessions.state("d")!.forkedFrom).toEqual({ sessions: ["a", "b"], isAll: true });
});

test("no more of them are sent than an office takes, the nearest", async () => {
  const store = await storeIn(repo);
  const sessions = Array.from({ length: MAX_COPIED_FROM + 5 }, (_, i) => `s${i}`);
  await takeAll(store, started("c", { sessions, isAll: true }));
  const { facts, copiedFrom } = await read(store, "c");
  expect(facts!.session.copiedFrom).toEqual(sessions.slice(5).map((id) => `codex:${id}`));
  expect(copiedFrom).toEqual(sessions);
});

test("a session in a live multiplayer session is reported however long it has been quiet", async () => {
  const store = await storeIn(repo);
  const lead = by("s", "/repo");
  await takeAll(store, [lead.start(), lead.prompt("Hello"), lead.model({ input: 100, output: 5 }), lead.stop()]);
  const now = lead.now() + 3 * 24 * 3600_000;
  expect((await read(store, "s", { now })).facts).toBeNull();
  expect((await read(store, "s", { now, isOpen: true })).facts!.session).toMatchObject({ id: "codex:s", lights: "off" });
  // Nor does one that was joined before its first answer go.
  const fresh = by("f", "/repo");
  await takeAll(store, [fresh.start(), fresh.prompt("Hello")]);
  expect((await read(store, "f", { now, isOpen: true })).facts!.session).toMatchObject({ id: "codex:f" });
});
