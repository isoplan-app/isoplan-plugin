// Which copies of a session this computer records, with the real records on disk.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { colleagueSessionsPath, createColleagueSessions } from "./colleague-sessions.js";
import { recordCopy } from "./copies.js";
import { createOwnerSessions, ownerSessionsPath } from "./owner-sessions.js";

const SAMS = { session: "sams", server: "wss://a", owner: "Adam", at: "2026-12-25T10:00:00.000Z" };

function setUp(root = tempRoot()) {
  const logs: string[] = [];
  const log = (t: string) => void logs.push(t);
  const open = async () => {
    const colleagues = createColleagueSessions({ file: colleagueSessionsPath(root), log });
    const owners = createOwnerSessions({ file: ownerSessionsPath(root), log });
    await Promise.all([colleagues.load(), owners.load()]);
    return { colleagues, owners };
  };
  return { root, logs, open };
}

const until = async (check: () => boolean) => {
  for (let i = 0; !check(); i++) {
    if (i > 300) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
};

test("a copy of a colleague's session, and a copy of that copy, is on the record as one, with the same office and owner, after a restart too; a copy of an ordinary session isn't", async () => {
  const t = setUp();
  const now = await t.open();
  await now.colleagues.add(SAMS);
  expect(await recordCopy("ordinary-copy", ["ordinary"], now)).toBe(null);
  expect(await recordCopy("copy", ["ordinary", "sams"], now)).toMatchObject({ session: "copy", server: "wss://a", owner: "Adam" });
  const later = await t.open();
  expect(await recordCopy("copy-of-copy", ["copy"], later)).toMatchObject({ session: "copy-of-copy", server: "wss://a", owner: "Adam" });
  expect(later.colleagues.get("ordinary-copy")).toBe(null);
  expect(later.colleagues.get("sams")).toEqual(SAMS);
});

test("a copy that couldn't be written down rejects, so nothing of it is sent", async () => {
  const root = tempRoot();
  const t = setUp(root);
  const now = await t.open();
  await now.colleagues.add(SAMS);
  const file = colleagueSessionsPath(root);
  const colleagues = { get: now.colleagues.get, add: () => Promise.reject(new Error("disk full")) };
  await expect(recordCopy("copy", ["sams"], { ...now, colleagues })).rejects.toThrow("disk full");
  expect(fs.readFileSync(file, "utf8")).not.toContain('"copy"');
});

test("an owner's session a colleague joined is known at once and after a restart, with each office that said so, and so is a copy of it", async () => {
  const t = setUp();
  const now = await t.open();
  expect(now.owners.servers("adams")).toBe(null);
  now.owners.live("adams", ["wss://a"]);
  expect(now.owners.servers("adams")).toEqual(["wss://a"]);
  expect(await recordCopy("copy", ["adams"], now)).toBe(null);
  expect(now.owners.servers("copy")).toEqual(["wss://a"]);
  now.owners.live("adams", ["wss://b"]);
  now.owners.live("adams", ["wss://a"]);
  const file = ownerSessionsPath(t.root);
  await until(() => fs.existsSync(file) && fs.readFileSync(file, "utf8").includes("wss://b"));
  const later = await t.open();
  expect(later.owners.servers("adams")).toEqual(["wss://a", "wss://b"]);
  expect(later.owners.servers("copy")).toEqual(["wss://a"]);
});

test("an owner's session that couldn't be written down still counts until the runner stops, and is said in the log", async () => {
  const root = tempRoot();
  // A file where the folder should be.
  fs.writeFileSync(path.join(root, "isoplan"), "");
  const t = setUp(root);
  const { owners } = await t.open();
  owners.live("adams", ["wss://a"]);
  await until(() => t.logs.some((l) => l.includes("adams")));
  expect(owners.servers("adams")).toEqual(["wss://a"]);
});
