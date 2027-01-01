import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { changeFile, type KeptBeside } from "./change-file.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const file = (text: string | Buffer | null) => {
  const at = path.join(tempRoot(), "config.toml");
  if (text !== null) fs.writeFileSync(at, text);
  return at;
};
const read = (at: string) => fs.readFileSync(at, "utf8");
const kept = (at: string): KeptBeside => ({ file: `${at}.before`, hasOurs: (text) => text.includes("!") });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("what another program writes meanwhile is changed too, not written over", async () => {
  const at = file("a");
  let asked = 0;
  // Written between the read and the write, twice.
  const change = (text: string | null) => {
    if (++asked < 3) fs.writeFileSync(at, `${text}b`);
    return `${text}!`;
  };
  expect(await changeFile(at, change, kept(at))).toBe(true);
  expect([read(at), read(`${at}.before`)]).toEqual(["abb!", "abb"]);
  await expect(changeFile(at, (text) => (fs.writeFileSync(at, `${text}b`), `${text}!`))).rejects.toThrow("another program keeps changing it");
});

test("nothing is written, and no copy is kept, when nothing has to change", async () => {
  const at = file("a");
  expect(await changeFile(at, (text) => text, kept(at))).toBe(false);
  expect(fs.readdirSync(path.dirname(at))).toEqual(["config.toml"]);
  const none = file(null);
  expect(await changeFile(none, (text) => text, kept(none))).toBe(false);
  expect(fs.readdirSync(path.dirname(none))).toEqual([]);
});

test("a file is made where there is none, with no copy of nothing, and taken away", async () => {
  const at = file(null);
  expect(await changeFile(at, (text) => (expect(text).toBeNull(), "new"), kept(at))).toBe(true);
  expect(fs.readdirSync(path.dirname(at))).toEqual(["config.toml"]);
  expect(await changeFile(at, () => null)).toBe(true);
  expect(fs.existsSync(at)).toBe(false);
});

test("one that isn't UTF-8 is left alone", async () => {
  const bytes = Buffer.from("model = 'é'", "latin1");
  const at = file(bytes);
  await expect(changeFile(at, (text) => `${text}!`)).rejects.toThrow("UTF-8");
  expect(fs.readFileSync(at)).toEqual(bytes);
});

test("a link to the file stays a link, and the file's mode stays", async (t) => {
  const at = file("a");
  const link = path.join(tempRoot(), "link");
  try {
    fs.symlinkSync(at, link);
  } catch {
    return t.skip(); // Windows lets only some accounts make one.
  }
  if (process.platform !== "win32") fs.chmodSync(at, 0o600);
  await changeFile(link, (text) => `${text}!`, kept(link));
  expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
  expect([read(at), read(`${link}.before`)]).toEqual(["a!", "a"]);
  if (process.platform !== "win32") for (const of of [at, `${link}.before`]) expect(fs.statSync(of).mode & 0o777).toBe(0o600);
});

// Another program that saves the file as most do: it opens it, which empties it, and writes it some time after.
function saving(at: string, text: string, ms: number): Promise<void> {
  const open = fs.openSync(at, "w");
  return wait(ms).then(() => {
    fs.writeSync(open, text);
    fs.closeSync(open);
  });
}

test.each([5, 40, 400])("a file that another program is in the middle of saving, for %i ms, is never taken for an empty one", async (ms) => {
  const at = file("theirs");
  await wait(20);
  const saved = saving(at, "theirs, saved", ms);
  expect(await changeFile(at, (text) => `${text ?? ""}!`, kept(at))).toBe(true);
  await saved;
  expect([read(at), read(`${at}.before`)]).toEqual(["theirs, saved!", "theirs, saved"]);
});

test("one saved while Isoplan's text is on its way is asked about again, also where Windows won't have it replaced yet", async () => {
  const at = file("theirs");
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(at, old, old);
  let saved: Promise<void> | null = null;
  const rename = fsp.rename;
  vi.spyOn(fsp, "rename").mockImplementation(async (from, to) => {
    if (to !== at || saved) return rename(from, to);
    saved = saving(at, "theirs, saved", 20);
    throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
  });
  expect(await changeFile(at, (text) => `${text ?? ""}!`, kept(at))).toBe(true);
  vi.restoreAllMocks();
  expect([read(at), read(`${at}.before`)]).toEqual(["theirs, saved!", "theirs, saved"]);
  expect(fs.readdirSync(path.dirname(at)).sort()).toEqual(["config.toml", "config.toml.before"]);
});

test("the copy beside it stays the text from before Isoplan, whatever is changed later", async () => {
  const at = file("a");
  await changeFile(at, (text) => `${text}!`, kept(at));
  await changeFile(at, (text) => `${text}!`, kept(at));
  expect([read(at), read(`${at}.before`)]).toEqual(["a!!", "a"]);
  // Emptied by its person, and so for longer than any program takes to save it.
  fs.writeFileSync(at, "");
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(at, old, old);
  await changeFile(at, () => "!", kept(at));
  expect([read(at), read(`${at}.before`)]).toEqual(["!", "a"]);
});

test("a copy that a writer left as it was stopped goes; one that is being written now stays", async () => {
  const at = file("a");
  const [left, now, persons] = [`${at}.isoplan-4242`, `${at}.isoplan-4243`, `${at}.isoplan-mine`] as const;
  const old = new Date(Date.now() - 120_000);
  for (const copy of [left, now, persons]) fs.writeFileSync(copy, "a");
  for (const copy of [left, persons]) fs.utimesSync(copy, old, old);
  await changeFile(at, (text) => text);
  expect(fs.readdirSync(path.dirname(at)).sort()).toEqual(["config.toml", path.basename(now), path.basename(persons)].sort());
});

test("so does one left of the copy from before Isoplan", async () => {
  const at = file("a");
  const left = `${at}.before.isoplan-4242`;
  fs.writeFileSync(left, "a");
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(left, old, old);
  await changeFile(at, (text) => text, kept(at));
  expect(fs.readdirSync(path.dirname(at))).toEqual(["config.toml"]);
});

test("a read-only file is left, with no copy made of it, and changed once its person has made it writable", async (t) => {
  if (process.platform !== "win32") return t.skip(); // Elsewhere a read-only file is replaced all the same.
  const at = file("a");
  fs.chmodSync(at, 0o444);
  await expect(changeFile(at, (text) => `${text}!`, kept(at))).rejects.toThrow("it is read-only");
  expect(fs.readdirSync(path.dirname(at))).toEqual(["config.toml"]);
  fs.chmodSync(at, 0o666);
  expect(await changeFile(at, (text) => `${text}!`, kept(at))).toBe(true);
  expect([read(at), read(`${at}.before`)]).toEqual(["a!", "a"]);
});

test("a read-only file that is Isoplan's alone still goes", async () => {
  const at = file("a");
  fs.chmodSync(at, 0o444);
  expect(await changeFile(at, () => null)).toBe(true);
  expect(fs.existsSync(at)).toBe(false);
});

test("a link to a file that isn't there now is left, and never becomes a file of its own", async (t) => {
  const there = path.join(tempRoot(), "dotfiles", "config.toml");
  const link = path.join(tempRoot(), "config.toml");
  try {
    fs.symlinkSync(there, link);
  } catch {
    return t.skip(); // Windows lets only some accounts make one.
  }
  await expect(changeFile(link, () => "ours")).rejects.toThrow(`it is a link to ${there}, which isn't there now`);
  expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
  expect(await changeFile(link, (text) => text)).toBe(false);
});
