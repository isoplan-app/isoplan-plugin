import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { colleagueSessionsPath, createColleagueSessions, type ColleagueSession } from "./colleague-sessions.js";
import type { MultiplayerColleagueSessionLine } from "./lines.js";
import { createOfficeOfSession } from "./office-of-session.js";
import { createOwnerSessions, ownerSessionsPath } from "./owner-sessions.js";

const ONE: ColleagueSession = { session: "0b5c4d3e-0000-4000-8000-000000000001", server: "wss://office.example", owner: "Adam", at: "2026-12-25T10:00:00.000Z" };
const TWO: ColleagueSession = { ...ONE, session: "0b5c4d3e-0000-4000-8000-000000000002", owner: "Valentina" };

function setUp() {
  const file = colleagueSessionsPath(path.join(tempRoot(), "claude"));
  const logs: string[] = [];
  return { file, logs, open: () => createColleagueSessions({ file, log: (t) => void logs.push(t) }) };
}

test("a colleague's session is on disk once it is recorded, and a runner that starts again knows it, with those added at once and before", async () => {
  const t = setUp();
  const first = t.open();
  await first.load();
  await Promise.all([first.add(ONE), first.add(TWO)]);
  const again = t.open();
  await again.load();
  expect(again.get(ONE.session)).toEqual(ONE);
  expect(again.get(TWO.session)).toEqual(TWO);
  expect(again.get("0b5c4d3e-0000-4000-8000-000000000003")).toBe(null);
  // Added before anything was read, it keeps what is there.
  const unread = t.open();
  await unread.add({ ...ONE, owner: "Ada" });
  const last = t.open();
  await last.load();
  expect([last.get(ONE.session)?.owner, last.get(TWO.session)?.owner]).toEqual(["Ada", "Valentina"]);
});

test("a session that couldn't be written down isn't recorded, so the one opening it is told", async () => {
  const root = tempRoot();
  // A file where the folder should be.
  fs.writeFileSync(path.join(root, "isoplan"), "");
  const sessions = createColleagueSessions({ file: colleagueSessionsPath(root), log: () => {} });
  await sessions.load();
  await expect(sessions.add(ONE)).rejects.toThrow();
  expect(sessions.get(ONE.session)).toBe(null);
});

test("a hooks module is told whose work its session looks at, and an ordinary session's is told nothing", async () => {
  const t = setUp();
  const sessions = t.open();
  await sessions.add(ONE);
  const told: MultiplayerColleagueSessionLine[] = [];
  const hooks = { send: (line: MultiplayerColleagueSessionLine) => void told.push(line) };
  sessions.tell(TWO.session, hooks);
  sessions.tell(ONE.session, null);
  expect(told).toEqual([]);
  sessions.tell(ONE.session, hooks);
  expect(told).toEqual([{ type: "multiplayer-colleague-session", owner: "Adam" }]);
});

test("a damaged file is put aside under another name, as the log says, and new sessions are recorded in a new one; until the runner starts again the record says it may not know them all", async () => {
  const t = setUp();
  const dir = path.dirname(t.file);
  fs.mkdirSync(dir, { recursive: true });
  for (const damaged of ['{"sessions": [{"session": "0b5c', '{"version": 1}', "\0\0\0"]) {
    fs.writeFileSync(t.file, damaged);
    // The script beside the runner leaves the file to it.
    const script = createColleagueSessions({ file: t.file, onlyReads: true, log: () => {} });
    expect([script.get(ONE.session), script.any(), fs.readFileSync(t.file, "utf8")]).toEqual([null, false, damaged]);
    t.logs.length = 0;
    const sessions = t.open();
    await sessions.load();
    const aside = fs.readdirSync(dir).filter((name) => name.includes(".damaged-"));
    expect(aside.map((name) => fs.readFileSync(path.join(dir, name), "utf8"))).toEqual([damaged]);
    expect(t.logs).toEqual([expect.stringContaining(aside[0]!)]);
    await sessions.add(ONE);
    expect([sessions.get(ONE.session), sessions.isWhole()]).toEqual([ONE, false]);
    const again = t.open();
    expect([again.get(ONE.session), again.isWhole()]).toEqual([ONE, true]);
    for (const name of aside) fs.renameSync(path.join(dir, name), path.join(tempRoot(), name));
  }
});

test("a file that can't be read just now is read at the next use, said once in the log, and nothing is written over it meanwhile", async () => {
  const t = setUp();
  await t.open().add(ONE);
  const sessions = t.open();
  // Something that can't be read as a file stands in its place, as a lock would keep it.
  const away = `${t.file}.away`;
  fs.renameSync(t.file, away);
  fs.mkdirSync(t.file);
  await sessions.load();
  expect([sessions.get(ONE.session), sessions.isWhole()]).toEqual([null, false]);
  await expect(sessions.add(TWO)).rejects.toThrow();
  expect(t.logs).toHaveLength(1);
  fs.rmdirSync(t.file);
  fs.renameSync(away, t.file);
  expect([sessions.get(ONE.session), sessions.isWhole()]).toEqual([ONE, true]);
  await sessions.add(TWO);
  expect((JSON.parse(fs.readFileSync(t.file, "utf8")) as { sessions: object[] }).sessions).toEqual([ONE, TWO]);
});

test("while a record can't tell which sessions a colleague is in, a computer with two offices sends neither what a session says, and answers neither from it, but for one it knows; with one office nothing changes", async () => {
  const root = tempRoot();
  const log = () => {};
  const [a, b] = ["wss://a", "wss://b"];
  const colleagues = createColleagueSessions({ file: colleagueSessionsPath(root), log });
  const file = ownerSessionsPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(file);
  const owners = createOwnerSessions({ file, log });
  owners.live("joined", [a]);
  await colleagues.add({ ...ONE, session: "sams", server: a });
  const two = createOfficeOfSession({ colleagues, owners, offices: 2 });
  const asked = (o: typeof two) => ["joined", "sams", "mine"].map((session) => [o.mayAsk(session, a), o.mayAsk(session, b)]);
  expect(asked(two)).toEqual([["any time", "no"], ["while recent", "no"], ["no", "no"]]);
  expect(two.wordsOnlyFor("mine")).toEqual([]);
  // One it opened as a colleague's is still that office's, title and all.
  expect(two.wordsOnlyFor("sams")).toEqual([a]);
  expect(createOfficeOfSession({ colleagues, owners, offices: 1 }).mayAsk("mine", a)).toBe("while recent");
  // It can be read again: only what is on record is anyone's.
  fs.rmdirSync(file);
  expect(asked(two)).toEqual([["any time", "no"], ["while recent", "no"], ["while recent", "while recent"]]);
  expect(two.wordsOnlyFor("mine")).toBe(null);
  // Joined in both, each colleague's words would reach the other's office.
  owners.live("joined", [b]);
  expect([a, b].map((server) => two.mayAsk("joined", server))).toEqual(["no", "no"]);
});

test("one that an office says is a colleague's counts at once, whoever asks, and is on disk a moment later; what was written down of it before stands", async () => {
  const t = setUp();
  const sessions = t.open();
  sessions.officeSays(ONE);
  expect([sessions.get(ONE.session), sessions.any()]).toEqual([ONE, true]);
  await expect.poll(() => t.open().get(ONE.session)).toEqual(ONE);
  sessions.officeSays({ ...ONE, owner: "Valentina" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect([sessions.get(ONE.session), t.open().get(ONE.session)]).toEqual([ONE, ONE]);
});
