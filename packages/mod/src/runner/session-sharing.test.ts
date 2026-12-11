import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import type { DataLayerLine } from "../lines.js";
import { openSessionSharing, sharingNow, writeSessionSharing } from "./session-sharing.js";
import { handoverPageLink } from "./take-in-session.js";

const OFFICE = "wss://office.test/data-layer";
const ADA = { id: "person:ada", name: "Ada" };
// A brand-new session's id, which gets a link to the handover's page.
const S1 = "0b9f3c1e-2d4a-4e8b-9c7d-5a6b7c8d9e0f";
const dirs: string[] = [];

afterEach(async () => {
  // A test may end while sharing.json is still being written.
  await new Promise((r) => setTimeout(r, 50));
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

async function folder() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "isoplan-sharing-"));
  dirs.push(dir);
  return dir;
}

// `office`: what went to an office, and whether its link takes it now; `hooked`: the sessions connected now, and when each started.
async function sharing(dir: string, sent: [string, DataLayerLine][] = [], chosen: boolean[] = [], logged: string[] = [], office: { sent: unknown[]; up: boolean } = { sent: [], up: true }, hooked: [string, number][] = [[S1, 0], ["s2", 0]]) {
  return openSessionSharing({
    file: path.join(dir, "runner", "sharing.json"),
    remindersFile: path.join(dir, "runner", "reminders.json"),
    // S1 is in the shop repo, s2 in another.
    hooked: () => hooked.map(([session, since]) => ({ session, cwd: `/work/${session}`, since, rejections: true, send: (line: DataLayerLine) => void sent.push([session, line]) })),
    send: (_server, message) => office.up && !!office.sent.push(message),
    projectsOf: async (cwd) => (cwd === `/work/${S1}` ? ["github.com/acme/shop"] : ["github.com/acme/other"]),
    choose: async (on) => void chosen.push(on),
    log: (text) => void logged.push(text),
    oldServerMs: 100,
  });
}

test("a session is shared when its office requires it, else as config.json says, else as the office's default; nothing goes before the office has said", async () => {
  const dir = await folder();
  const s = await sharing(dir);
  expect(s.shares(OFFICE, true)).toBeNull();
  s.linked(OFFICE);
  s.take(OFFICE, { type: "session-sharing", v: 1, default: false, required: false });
  expect([s.shares(OFFICE, null), s.shares(OFFICE, true), s.shares(OFFICE, false)]).toEqual([false, true, false]);
  s.take(OFFICE, { type: "session-sharing", v: 1, default: false, required: true });
  expect(s.shares(OFFICE, false)).toBe(true);
  // Kept for the next start, before the link is up.
  await expect.poll(async () => (await sharing(dir)).shares(OFFICE, false)).toBe(true);
});

test("an office requiring it for some of the server's offices shares the sessions in their repos alone, and says some may be (isoplan-app#466)", async () => {
  const s = await sharing(await folder());
  s.take(OFFICE, { type: "session-sharing", v: 1, default: false, required: false, requiredRepos: ["github.com/acme/shop"] });
  expect(s.shares(OFFICE, false, ["github.com/Acme/Shop"])).toBe(true);
  expect(s.shares(OFFICE, false, ["github.com/acme/other"])).toBe(false);
  expect(s.shares(OFFICE, false)).toBe(true);
});

test("a server is taken for one from before session sharing only once no session-sharing came in time after the hello, and then gets sessions as before unless config.json says off; a server not yet heard from gets none (isoplan-app#466)", async () => {
  const logged: string[] = [];
  const s = await sharing(await folder(), [], [], logged);
  s.linked(OFFICE);
  expect(s.shares(OFFICE, null)).toBeNull();
  await expect.poll(() => s.shares(OFFICE, null)).toBe(true);
  expect(s.shares(OFFICE, false)).toBe(false);
  expect(logged).toHaveLength(1);
  // A link that drops before the time is up leaves it unheard.
  const third = "wss://third.test/data-layer";
  s.linked(third);
  s.unlinked(third);
  await new Promise((r) => setTimeout(r, 200));
  expect(s.shares(third, null)).toBeNull();
});

test("a session-sharing the runner can't read doesn't make the server one from before: it is logged, and sessions stay held (isoplan-app#466)", async () => {
  const logged: string[] = [];
  const s = await sharing(await folder(), [], [], logged);
  s.linked(OFFICE);
  s.unreadable(OFFICE, "drive-policy");
  s.unreadable(OFFICE, "session-sharing");
  await new Promise((r) => setTimeout(r, 200));
  expect(s.shares(OFFICE, null)).toBeNull();
  expect(logged).toEqual([expect.stringContaining("sent a session-sharing this runner can't read")]);
});

test("a server whose word is kept, and that later says no session-sharing in time, is taken for one from before, and its kept word goes (isoplan-app#466)", async () => {
  const dir = await folder();
  const s = await sharing(dir);
  s.linked(OFFICE);
  s.take(OFFICE, { type: "session-sharing", v: 1, default: false, required: true });
  await expect.poll(async () => (await sharing(dir)).shares(OFFICE, false)).toBe(true);
  // Downgraded: the next link says nothing of it. Its last word holds until the time is up.
  s.linked(OFFICE);
  expect(s.shares(OFFICE, false)).toBe(true);
  await expect.poll(() => s.shares(OFFICE, false)).toBe(false);
  await expect.poll(async () => (await sharing(dir)).shares(OFFICE, false)).toBeNull();
});

test("a choice made on the floor is written to config.json", async () => {
  const chosen: boolean[] = [];
  const s = await sharing(await folder(), [], chosen);
  s.take(OFFICE, { type: "session-sharing", v: 1, default: true, required: false, set: false });
  await expect.poll(() => chosen).toEqual([false]);
});

test("handovers waiting go to every session's status line, with their titles, saying whether the session is in the handover's repo, a session that took one hears its ask rights, and one that handed over stays askable for the days after it is taken", async () => {
  const sent: [string, DataLayerLine][] = [];
  const s = await sharing(await folder(), sent);
  const takenAt = "2026-12-01T10:00:00.000Z";
  s.take(OFFICE, {
    type: "handovers",
    v: 1,
    waiting: [{ id: "h1", from: "Ada", code: "K4P9-2QXA", project: "github.com/Acme/shop", linkSecret: "secret-of-h1-0123456789", task: false, repos: [{ path: ".", remote: "https://example.test/acme/shop.git" }], title: "Refund button" }],
    given: [
      { id: "h2", session: `claude-code:${S1}`, open: true },
      { id: "h3", session: "claude-code:s3", open: false, takenAt },
    ],
    took: [{ id: "h4", session: "claude-code:s2", room: "room:claude-code:s9", owner: ADA, granted: true }],
  });
  await expect.poll(() => sent).toEqual([
    ["s2", { type: "ask-rights", v: 1, room: "room:claude-code:s9", owner: ADA, granted: true, server: OFFICE }],
    [S1, { type: "handovers-waiting", server: OFFICE, waiting: [{ id: "h1", title: "Refund button", from: "Ada", code: "K4P9-2QXA", repo: "shop", here: true, link: handoverPageLink(OFFICE, "h1", S1, "secret-of-h1-0123456789") }] }],
    ["s2", { type: "handovers-waiting", server: OFFICE, waiting: [{ id: "h1", title: "Refund button", from: "Ada", code: "K4P9-2QXA", repo: "shop", here: false }] }],
  ]);
  // A click's code is checked against them, however it is written.
  expect([s.isWaiting("k4p92qxa"), s.isWaiting("K4P9-2QXB")]).toEqual([true, false]);
  // And what a take of it checks for uncommitted changes.
  expect([s.reposOf("k4p92qxa"), s.reposOf("K4P9-2QXB")]).toEqual([[{ path: ".", remote: "https://example.test/acme/shop.git" }], null]);
  expect(s.askableUntil(S1, 7)).toBe(Infinity);
  expect(s.askableUntil("s3", 7)).toBe(Date.parse(takenAt) + 7 * 24 * 60 * 60 * 1000);
  expect(s.askableUntil("s2", 7)).toBeNull();
});

test("a session's notices are every office's handovers waiting, from what they last sent, whether or not its hooks module is connected yet; one that connects is sent them, with its ask rights (isoplan-app#469)", async () => {
  const sent: [string, DataLayerLine][] = [];
  const s = await sharing(await folder(), sent);
  expect(await s.notices(S1, `/work/${S1}`)).toEqual([]);
  s.take(OFFICE, {
    type: "handovers",
    v: 1,
    waiting: [{ id: "h1", from: "Ada", code: "K4P9-2QXA", project: "github.com/Acme/shop", linkSecret: "secret-of-h1-0123456789", task: false }],
    given: [],
    took: [{ id: "h4", session: "claude-code:s2", room: "room:claude-code:s9", owner: ADA, granted: true }],
  });
  const link = handoverPageLink(OFFICE, "h1", S1, "secret-of-h1-0123456789")!;
  expect(await s.notices(S1, `/work/${S1}`)).toEqual([{ kind: "handover-waiting", server: OFFICE, id: "h1", from: "Ada", code: "K4P9-2QXA", repo: "shop", here: true, link }]);
  expect(await s.notices("s5", "/work/s5")).toEqual([{ kind: "handover-waiting", server: OFFICE, id: "h1", from: "Ada", code: "K4P9-2QXA", repo: "shop", here: false }]);
  await expect.poll(() => sent.length).toBe(3);
  sent.length = 0;
  s.rehooked("s2");
  await expect.poll(() => sent).toEqual([
    ["s2", { type: "ask-rights", v: 1, room: "room:claude-code:s9", owner: ADA, granted: true, server: OFFICE }],
    ["s2", { type: "notices", notices: [{ kind: "handover-waiting", server: OFFICE, id: "h1", from: "Ada", code: "K4P9-2QXA", repo: "shop", here: false }] }],
  ]);
});

test("a handover to a new session of the person's own waits in every session but the one it was handed over from (isoplan-app#469)", async () => {
  const s = await sharing(await folder());
  s.take(OFFICE, {
    type: "handovers",
    v: 1,
    waiting: [{ id: "h1", from: "Ada", code: "K4P9-2QXA", project: "github.com/Acme/shop", linkSecret: "secret-of-h1-0123456789", task: false }],
    given: [{ id: "h1", session: "claude-code:s2", open: true }],
    took: [],
  });
  expect(await s.notices("s2", `/work/${S1}`)).toEqual([]);
  expect(await s.notices(S1, `/work/${S1}`)).toEqual([{ kind: "handover-waiting", server: OFFICE, id: "h1", from: "Ada", code: "K4P9-2QXA", repo: "shop", here: true, link: handoverPageLink(OFFICE, "h1", S1, "secret-of-h1-0123456789") }]);
});

test("the band's Reject goes to the office the handover waits in, which says it takes rejects; its rows say they can be rejected there (isoplan-app#469)", async () => {
  const sent: [string, DataLayerLine][] = [];
  const office = { sent: [] as unknown[], up: true };
  const s = await sharing(await folder(), sent, [], [], office);
  const waiting = [{ id: "h1", from: "Ada", code: "K4P9-2QXA", project: "github.com/Acme/shop", linkSecret: "secret-of-h1-0123456789", task: false }];
  s.take(OFFICE, { type: "handovers", v: 1, waiting, given: [], took: [] });
  expect(s.reject("h1")).toBe("not-waiting");
  s.take(OFFICE, { type: "handovers", v: 1, waiting, given: [], took: [], rejected: [] });
  await expect.poll(() => sent.at(-1)).toEqual(["s2", { type: "handovers-waiting", server: OFFICE, waiting: [{ id: "h1", from: "Ada", code: "K4P9-2QXA", repo: "shop", here: false, rejectable: true }] }]);
  expect([s.reject("h1"), s.reject("h9")]).toEqual(["sent", "not-waiting"]);
  office.up = false;
  expect(s.reject("h1")).toBe("unreachable");
  expect(office.sent).toEqual([{ type: "handover-reject", v: 1, id: "h1" }]);
});

test("the band's remind-me-later hides the handovers in every session and their notices until then, kept in reminders.json, and every session is sent them again once it comes (isoplan-app#469)", async () => {
  const dir = await folder();
  const sent: [string, DataLayerLine][] = [];
  const s = await sharing(dir, sent);
  const h1 = { id: "h1", from: "Ada", code: "K4P9-2QXA", project: "github.com/acme/site", linkSecret: "secret-of-h1-0123456789", task: false };
  const h2 = { id: "h2", from: "Grace", code: "M7RT-3HWB", project: "github.com/acme/site", linkSecret: "secret-of-h2-0123456789", task: false };
  s.take(OFFICE, { type: "handovers", v: 1, waiting: [h1, h2], given: [], took: [] });
  await expect.poll(() => sent.length).toBe(2);
  sent.length = 0;
  const shown = (...ids: string[]) => ({ type: "handovers-waiting", server: OFFICE, waiting: [h1, h2].filter((w) => ids.includes(w.id)).map((w) => ({ id: w.id, from: w.from, code: w.code, repo: "site", here: false })) });
  expect(s.remindLater(["h1", "h9"], Date.now() + 400)).toBe(1);
  expect(s.remindLater(["h9"], Date.now() + 400)).toBe(0);
  await expect.poll(() => sent).toEqual([[S1, shown("h2")], ["s2", shown("h2")]]);
  expect((await s.notices("s5", "/work/s5")).map((n) => n.id)).toEqual(["h2"]);
  await expect.poll(async () => Object.keys(JSON.parse(await fs.readFile(path.join(dir, "runner", "reminders.json"), "utf8")))).toEqual(["h1"]);
  sent.length = 0;
  await expect.poll(() => sent, { timeout: 2000 }).toEqual([[S1, shown("h1", "h2")], ["s2", shown("h1", "h2")]]);
  await expect.poll(async () => JSON.parse(await fs.readFile(path.join(dir, "runner", "reminders.json"), "utf8"))).toEqual({});
});

test("a handover hidden until later stays hidden after the runner restarts, a new one shows at once, and one that stops waiting in its office is forgotten (isoplan-app#469)", async () => {
  const dir = await folder();
  const h1 = { id: "h1", from: "Ada", code: "K4P9-2QXA", project: "github.com/acme/site", linkSecret: "secret-of-h1-0123456789", task: false };
  const h3 = { id: "h3", from: "Grace", code: "M7RT-3HWB", project: "github.com/acme/site", linkSecret: "secret-of-h3-0123456789", task: false };
  const first = await sharing(dir);
  first.take(OFFICE, { type: "handovers", v: 1, waiting: [h1], given: [], took: [] });
  expect(first.remindLater(["h1"], Date.now() + 60 * 60 * 1000)).toBe(1);
  const reminders = path.join(dir, "runner", "reminders.json");
  await expect.poll(async () => Object.keys(JSON.parse(await fs.readFile(reminders, "utf8").catch(() => "{}")))).toEqual(["h1"]);
  const s = await sharing(dir);
  s.take(OFFICE, { type: "handovers", v: 1, waiting: [h1, h3], given: [], took: [] });
  expect((await s.notices("s5", "/work/s5")).map((n) => n.id)).toEqual(["h3"]);
  // h1 was taken: its office no longer lists it, so a later h1 would show.
  s.take(OFFICE, { type: "handovers", v: 1, waiting: [h3], given: [], took: [] });
  await expect.poll(async () => JSON.parse(await fs.readFile(reminders, "utf8"))).toEqual({});
  s.take(OFFICE, { type: "handovers", v: 1, waiting: [h1, h3], given: [], took: [] });
  expect((await s.notices("s5", "/work/s5")).map((n) => n.id)).toEqual(["h1", "h3"]);
});

test("a rejection of a handover the person made goes to one session alone: the one it was handed over from while it is connected, else the first started after it; the office is told it was seen (isoplan-app#469)", async () => {
  const sent: [string, DataLayerLine][] = [];
  const office = { sent: [] as unknown[], up: true };
  const at = "2026-12-10T10:00:00.000Z";
  const later = Date.parse(at) + 1000;
  const hooked: [string, number][] = [[S1, 0], ["s2", later], ["s3", later]];
  const s = await sharing(await folder(), sent, [], [], office, hooked);
  const rejection = (id: string, session: string) => ({ id, by: "Sam", reason: "Not mine.", repo: "shop", session: `claude-code:${session}`, at });
  s.take(OFFICE, { type: "handovers", v: 1, waiting: [], given: [], took: [], rejected: [rejection("h1", S1), rejection("h2", "gone")] });
  const rejected = () => sent.filter(([, line]) => line.type === "handover-rejected");
  await expect.poll(rejected).toEqual([
    [S1, { type: "handover-rejected", server: OFFICE, id: "h1", by: "Sam", reason: "Not mine.", repo: "shop" }],
    ["s2", { type: "handover-rejected", server: OFFICE, id: "h2", by: "Sam", reason: "Not mine.", repo: "shop" }],
  ]);
  expect(office.sent).toEqual([{ type: "handover-rejection-seen", v: 1, id: "h1" }, { type: "handover-rejection-seen", v: 1, id: "h2" }]);
  // Listed again before the office heard: told again, shown nowhere else.
  s.rehooked("s3");
  await new Promise((r) => setTimeout(r, 20));
  expect(rejected()).toHaveLength(2);
  expect(office.sent).toHaveLength(4);
});

test("the tray's toggle writes config.json's sessionSharing whole, keeping the rest, from a file with a byte order mark too, and reads it back", async () => {
  const dir = await folder();
  await fs.writeFile(path.join(dir, "config.json"), `${String.fromCharCode(0xfeff)}${JSON.stringify({ server: "wss://office.test/data-layer" })}`);
  expect(await sharingNow(dir)).toEqual({ on: true, required: false, some: false });
  await writeSessionSharing(path.join(dir, "config.json"), false);
  expect(JSON.parse(await fs.readFile(path.join(dir, "config.json"), "utf8"))).toEqual({ server: "wss://office.test/data-layer", sessionSharing: false });
  expect(await fs.readdir(dir)).toEqual(["config.json"]);
  expect(await sharingNow(dir)).toEqual({ on: false, required: false, some: false });
});

test("the tray shows the person's own choice, and that some offices require it when they differ (isoplan-app#466)", async () => {
  const dir = await folder();
  await fs.mkdir(path.join(dir, "runner"));
  const kept = { [OFFICE]: { default: false, required: true }, "wss://other.test/data-layer": { default: false, required: false } };
  await fs.writeFile(path.join(dir, "runner", "sharing.json"), JSON.stringify(kept));
  await fs.writeFile(path.join(dir, "config.json"), JSON.stringify({ sessionSharing: false }));
  expect(await sharingNow(dir)).toEqual({ on: false, required: false, some: true });
  await fs.writeFile(path.join(dir, "runner", "sharing.json"), JSON.stringify({ [OFFICE]: { default: false, required: true } }));
  expect(await sharingNow(dir)).toEqual({ on: false, required: true, some: false });
});
