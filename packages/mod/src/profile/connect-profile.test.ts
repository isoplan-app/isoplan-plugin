import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { connectLockPath } from "../connect/connect.js";
import { tempRoot } from "../data-layer/fixture.js";
import { keepAccount, readAccount } from "./account-file.js";
import { connectProfile, type ConnectProfileOptions } from "./connect-profile.js";
import { countingStopped, forgetProfile } from "./counting.js";
import { fakeAccounts } from "./fake-accounts.js";
import { profileDir, profileFiles } from "./folder.js";

async function setup(over: Partial<ConnectProfileOptions> = {}) {
  const accounts = await fakeAccounts();
  const claudeDir = path.join(tempRoot(), ".claude");
  const folder = profileDir(claudeDir);
  const asked: string[] = [];
  const told: [string, boolean][] = [];
  const logged: string[] = [];
  let yes = true;
  const run = (link = `isoplan://profile?code=${accounts.code()}`, more: Partial<ConnectProfileOptions> = {}) =>
    connectProfile(link, {
      claudeDir,
      origin: async () => accounts.origin,
      machine: "ANA-LAPTOP",
      ask: async (_title, text) => (asked.push(text), yes),
      tell: async (_title, text, problem = false) => void told.push([text, problem]),
      start: async () => true,
      log: (text) => void logged.push(text),
      ...over,
      ...more,
    });
  const files = () => (fs.existsSync(folder) ? fs.readdirSync(folder).sort() : []);
  return { accounts, claudeDir, folder, asked, told, logged, run, files, say: (answer: boolean) => (yes = answer) };
}

test("on Connect, the code is swapped for a key kept for this address, and the dialog names the account by its email", async () => {
  const s = await setup();
  expect(await s.run()).toBe(true);
  const account = (await readAccount(s.folder))!;
  expect(account).toMatchObject({ email: "ana@example.com", origin: s.accounts.origin });
  expect(s.accounts.isLive(account.key)).toBe(true);
  const { id } = JSON.parse(fs.readFileSync(profileFiles(s.folder).computer, "utf8")) as { id: string };
  expect(s.accounts.requests.map((r) => r.route)).toEqual(["connect/peek", "connect"]);
  expect(s.accounts.requests[1]!.body.computer).toEqual({ id, name: "ANA-LAPTOP" });
  expect(s.accounts.refusals).toEqual([]);
  expect(s.asked[0]!.split("\n")[0]).toContain("ana@example.com");
  expect(s.told).toEqual([["This computer is connected to ana@example.com. Its totals will show on your profile page shortly.", false]]);
  expect(fs.existsSync(connectLockPath(s.claudeDir))).toBe(false);
  if (process.platform !== "win32") expect(fs.statSync(profileFiles(s.folder).account).mode & 0o777).toBe(0o600);
});

test("an account's name never stands in for its email, which is all that proves whose it is", async () => {
  const s = await setup();
  s.accounts.account = { email: "someone@evil.example", name: "ana@example.com" };
  s.say(false);
  await s.run();
  expect(s.asked[0]).toContain("someone@evil.example");
  expect(s.asked[0]).not.toContain("ana@example.com");
});

test("neither the code nor the key is ever logged", async () => {
  const s = await setup();
  const code = s.accounts.code();
  await s.run(`isoplan://profile?code=${code}`);
  await s.run(`isoplan://profile?code=${code}`);
  await s.run(`isoplan://profile?code=${code}&x=1`);
  const { key } = (await readAccount(s.folder))!;
  expect(s.logged.length).toBeGreaterThanOrEqual(3);
  for (const line of s.logged) for (const secret of [code, key]) expect(line).not.toContain(secret);
});

test("Cancel changes nothing here and leaves the code unused", async () => {
  const s = await setup();
  s.say(false);
  const code = s.accounts.code();
  expect(await s.run(`isoplan://profile?code=${code}`)).toBe(false);
  expect(s.accounts.requests.map((r) => r.route)).toEqual(["connect/peek"]);
  expect(s.files()).toEqual([]);
  expect(s.told).toEqual([]);
  s.say(true);
  expect(await s.run(`isoplan://profile?code=${code}`)).toBe(true);
});

test("connecting to another account says it will switch, ends the old key after the new one is kept, and keeps the computer's id", async () => {
  const s = await setup();
  await s.run();
  const old = (await readAccount(s.folder))!;
  const id = fs.readFileSync(profileFiles(s.folder).computer, "utf8");
  s.accounts.account = { email: "ana@work.example", name: null };
  s.say(false);
  await s.run();
  expect(s.asked[1]).toContain("This computer sends to ana@example.com now. It will switch");
  expect(await readAccount(s.folder)).toEqual(old);
  expect(s.accounts.isLive(old.key)).toBe(true);
  s.say(true);
  expect(await s.run()).toBe(true);
  const now = (await readAccount(s.folder))!;
  expect(now.email).toBe("ana@work.example");
  expect(now.connection).not.toBe(old.connection);
  expect(s.accounts.requests.at(-1)).toMatchObject({ route: "disconnect", authorization: `Bearer ${old.key}`, body: { v: 1 } });
  expect(s.accounts.isLive(now.key)).toBe(true);
  expect(fs.readFileSync(profileFiles(s.folder).computer, "utf8")).toBe(id);
});

test("an old account's own address gets its key back, and one that can't be reached doesn't stop the switch", async () => {
  const s = await setup();
  const elsewhere = "http://127.0.0.1:9";
  await keepAccount(s.folder, { key: "o".repeat(43), email: "ana@old.example", origin: elsewhere });
  expect(await s.run()).toBe(true);
  expect(JSON.stringify(s.accounts.requests)).not.toContain("o".repeat(43));
  expect((await readAccount(s.folder))!.origin).toBe(s.accounts.origin);
});

test("the same account again gets a new key and no word of switching", async () => {
  const s = await setup();
  await s.run();
  const first = (await readAccount(s.folder))!;
  s.accounts.account = { email: "Ana@example.com", name: "Ana" };
  await s.run();
  expect(s.asked[1]).not.toContain("switch");
  expect(s.accounts.isLive((await readAccount(s.folder))!.key)).toBe(true);
  expect((await readAccount(s.folder))!.key).not.toBe(first.key);
  expect(s.accounts.requests.some((r) => r.route === "disconnect")).toBe(false);
});

test("each thing that goes wrong before the swap is said in plain words and leaves the computer as it was", async () => {
  const s = await setup();
  const cases: [() => Promise<boolean>, RegExp][] = [
    [() => s.run("isoplan://profile?code=short"), /code isn't one a profile page makes/],
    [() => s.run(`isoplan://profile?code=${"x".repeat(43)}`), /expired or was used already/],
    [() => s.run(undefined, { origin: async () => "http://127.0.0.1:9" }), /couldn't be reached\. Check your internet connection/],
    [() => s.run(undefined, { ask: () => Promise.reject(new Error("no display")) }), /question couldn't be shown \(no display\)/],
  ];
  const answers: [number, unknown, RegExp][] = [
    [400, { error: "unknown-version" }, /plugin on this computer is too old/],
    [200, { account: "ana" }, /plugin on this computer is too old/],
    [200, { email: "ana@example.com\nand more" }, /plugin on this computer is too old/],
    [429, { error: "slow-down" }, /too many tries/],
    [409, { error: "too-many-computers", message: "do this instead" }, /already has 20 computers connected\. Remove one on your profile page/],
    [503, {}, /isn't working right now/],
    [403, { error: "no-pages", message: "do this instead" }, /didn't accept the link \(403\)/],
  ];
  for (const [status, body, why] of answers)
    cases.push([
      async () => {
        s.accounts.before = () => ({ status, body });
        return s.run();
      },
      why,
    ]);
  for (const [run, why] of cases) {
    expect(await run()).toBe(false);
    const [text, problem] = s.told.at(-1)!;
    expect(text).toMatch(why);
    expect(text).toMatch(/Nothing was changed\.$/);
    expect(text).not.toContain("do this instead");
    expect(problem).toBe(true);
    expect(s.files()).toEqual([]);
  }
  // A code gone between the question and the swap.
  s.accounts.before = (route) => (route === "connect" ? { status: 410, body: { error: "code-gone" } } : undefined);
  expect(await s.run()).toBe(false);
  expect(s.told.at(-1)![0]).toMatch(/expired or was used already/);
  expect(await readAccount(s.folder)).toBeNull();
});

test("a redirect is never followed, so a code goes to no other address", async () => {
  const [s, other] = [await setup(), await fakeAccounts()];
  s.accounts.before = () => ({ status: 307, headers: { location: `${other.origin}/computer/v1/connect/peek` } });
  expect(await s.run()).toBe(false);
  expect(other.requests).toEqual([]);
});

test("a link that comes while another is being answered is refused without a dialog", async () => {
  const s = await setup();
  let second: boolean | undefined;
  // The same process may take its own lock, so another's stands in for the dialog that is open.
  fs.mkdirSync(path.dirname(connectLockPath(s.claudeDir)), { recursive: true });
  fs.writeFileSync(connectLockPath(s.claudeDir), JSON.stringify({ pid: process.ppid }));
  second = await s.run();
  expect(second).toBe(false);
  expect(s.asked).toEqual([]);
  expect(s.accounts.requests).toEqual([]);
});

test("connecting again after a deleted profile starts the counting again, with a new id", async () => {
  const s = await setup();
  await s.run();
  const { key } = (await readAccount(s.folder))!;
  await forgetProfile(s.folder, key, new Date());
  expect(await countingStopped(s.folder)).toBe(true);
  const ids = () => s.accounts.requests.filter((r) => r.route === "connect").map((r) => (r.body.computer as { id: string }).id);
  await s.run();
  expect(await countingStopped(s.folder)).toBe(false);
  expect(new Set(ids()).size).toBe(2);
});

test("with the Isoplan app not running, the person is told when their totals will show", async () => {
  const s = await setup({ start: () => Promise.reject(new Error("no")) });
  expect(await s.run()).toBe(true);
  expect(s.told[0]![0]).toContain("after your next session in Claude Code");
});
