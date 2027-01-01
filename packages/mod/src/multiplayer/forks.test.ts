// Forks of a session whose agent tells of itself through hooks, against the real records on disk.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import type { ForkedFrom } from "../data-layer/agent-events/event.js";
import { by, madeUpRepo, storeIn } from "../data-layer/agent-events/sessions-fixture.js";
import { tempRoot } from "../data-layer/fixture.js";
import { colleagueSessionsPath, createColleagueSessions } from "./colleague-sessions.js";
import { MayBeACopy } from "./copies.js";
import { createForks } from "./forks.js";
import { createOfficeOfSession } from "./office-of-session.js";
import { createOwnerSessions, ownerSessionsPath } from "./owner-sessions.js";

const NOORS = { session: "noors", server: "wss://a", owner: "Adam", at: "2026-12-29T10:00:00.000Z" };

/** A computer with one office, where Noor's session `noors` is a colleague's unless `isPlain`; `later` is what Codex says when it is asked again. */
async function computer({ isPlain = false, later = async (): Promise<ForkedFrom | null> => null, damaged = false } = {}) {
  const root = tempRoot();
  const log: string[] = [];
  const say = (text: string) => void log.push(text);
  if (damaged) {
    fs.mkdirSync(path.dirname(colleagueSessionsPath(root)), { recursive: true });
    fs.writeFileSync(colleagueSessionsPath(root), "{ not json");
  }
  const colleagues = createColleagueSessions({ file: colleagueSessionsPath(root), log: say });
  const owners = createOwnerSessions({ file: ownerSessionsPath(root), log: say });
  await Promise.all([colleagues.load(), owners.load()]);
  if (!isPlain && !damaged) await colleagues.add(NOORS);
  const { sessions } = await storeIn(madeUpRepo("/repo"), { claudeDir: root });
  let asked = 0;
  const forks = createForks({ sessions, colleagues, owners, originOf: async () => (asked++, later()), retryMs: 50, log: say });
  const office = createOfficeOfSession({ colleagues, owners, offices: 1, mayBeACopy: forks.mayBeACopy });
  const begins = async (session: string, forkedFrom?: ForkedFrom) => {
    await sessions.take({ ...by(session, "/repo").start("fork"), ...(forkedFrom && { forkedFrom }) });
    await forks.began(session);
  };
  return { root, log, colleagues, owners, forks, office, begins, asked: () => asked };
}

test("a fork of a colleague's session is written down as one by the time its start is answered, also one made through others", async () => {
  const c = await computer();
  await c.begins("fork", { sessions: ["before", "noors", "between"], isAll: true });
  expect(fs.readFileSync(colleagueSessionsPath(c.root), "utf8")).toContain('"session": "fork"');
  expect(c.colleagues.get("fork")).toMatchObject({ server: "wss://a", owner: "Adam" });
  expect(await c.forks.copied("fork")).toMatchObject({ session: "fork", owner: "Adam" });
  expect(c.office.mayAsk("fork", "wss://b")).toBe("no");
  // Known by the nearest one, whatever came before that.
  await c.begins("part", { sessions: ["noors"], isAll: false });
  expect([c.forks.mayBeACopy("part"), c.colleagues.get("part")?.owner]).toEqual([false, "Adam"]);
});

test("a fork of an owner's session that a colleague joined goes to that one's office alone", async () => {
  const c = await computer({ isPlain: true });
  c.owners.live("adams", ["wss://a"]);
  await c.begins("fork", { sessions: ["adams"], isAll: true });
  expect(await c.forks.copied("fork")).toBeNull();
  expect([c.office.wordsOnlyFor("fork"), c.office.mayAsk("fork", "wss://b")]).toEqual([["wss://a"], "no"]);
});

test("a fork of an ordinary session is an ordinary one, and so is a session that is no fork, whatever is on the records", async () => {
  const c = await computer();
  await c.begins("fork", { sessions: ["ordinary"], isAll: true });
  await c.begins("new");
  for (const session of ["fork", "new", "never-heard-of"]) {
    expect(await c.forks.copied(session)).toBeNull();
    expect([c.forks.mayBeACopy(session), c.office.wordsOnlyFor(session), c.office.mayAsk(session, "wss://a")]).toEqual([false, null, "while recent"]);
  }
  expect(c.asked()).toBe(0);
});

test("a fork of which it can't be told what it was made from goes nowhere, on a computer with a session it may be a copy of", async () => {
  const c = await computer();
  await c.begins("fork", { sessions: ["unknown"], isAll: false });
  expect([c.forks.mayBeACopy("fork"), c.office.wordsOnlyFor("fork"), c.office.mayAsk("fork", "wss://a")]).toEqual([true, [], "no"]);
  await expect(c.forks.copied("fork")).rejects.toThrow(MayBeACopy);
  expect(c.log.join("\n")).toMatch(/fork[^]*nothing of it is sent/);
  // A damaged record may have held one.
  const damaged = await computer({ damaged: true });
  await damaged.begins("fork", { sessions: [], isAll: false });
  expect(damaged.forks.mayBeACopy("fork")).toBe(true);

  const plain = await computer({ isPlain: true });
  await plain.begins("fork", { sessions: [], isAll: false });
  expect(await plain.forks.copied("fork")).toBeNull();
  expect([plain.forks.mayBeACopy("fork"), plain.asked()]).toEqual([false, 0]);
  // One of this computer's sessions is joined afterwards: then the fork may be of that one.
  plain.owners.live("adams", ["wss://a"]);
  expect(plain.forks.mayBeACopy("fork")).toBe(true);
});

test("it is asked again after a while, and is what it turns out to be", async () => {
  let origin: ForkedFrom | null = null;
  const c = await computer({ later: async () => origin });
  await c.begins("fork", { sessions: [], isAll: false });
  await c.begins("other", { sessions: [], isAll: false });
  await expect(c.forks.copied("fork")).rejects.toThrow(MayBeACopy);
  await expect(c.forks.copied("fork")).rejects.toThrow(MayBeACopy);
  expect(c.asked()).toBe(1);
  origin = { sessions: ["noors"], isAll: true };
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(await c.forks.copied("fork")).toMatchObject({ session: "fork", owner: "Adam" });
  origin = { sessions: ["ordinary"], isAll: true };
  expect(await c.forks.copied("other")).toBeNull();
  expect([c.forks.mayBeACopy("other"), c.office.mayAsk("other", "wss://a")]).toEqual([false, "while recent"]);
});

test("a copy that can't be written down rejects, so nothing of it is sent, and its agent's hook is answered all the same", async () => {
  const c = await computer();
  c.colleagues.add = () => Promise.reject(new Error("disk full"));
  await c.begins("fork", { sessions: ["noors"], isAll: true });
  expect(c.log.join("\n")).toContain("disk full");
  await expect(c.forks.copied("fork")).rejects.toThrow("disk full");
  expect(c.office.mayAsk("fork", "wss://a")).toBe("no");
});
