import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { changeFile } from "./change-file.js";

const file = (text: string | Buffer | null) => {
  const at = path.join(tempRoot(), "config.toml");
  if (text !== null) fs.writeFileSync(at, text);
  return at;
};
const read = (at: string) => fs.readFileSync(at, "utf8");

test("what another program writes meanwhile is changed too, not written over", async () => {
  const at = file("a");
  let asked = 0;
  // Written between the read and the write, twice.
  const change = (text: string | null) => {
    if (++asked < 3) fs.writeFileSync(at, `${text}b`);
    return `${text}!`;
  };
  expect(await changeFile(at, change, `${at}.before`)).toBe(true);
  expect([read(at), read(`${at}.before`)]).toEqual(["abb!", "abb"]);
  await expect(changeFile(at, (text) => (fs.writeFileSync(at, `${text}b`), `${text}!`))).rejects.toThrow("another program keeps changing it");
});

test("nothing is written, and no copy is kept, when nothing has to change", async () => {
  const at = file("a");
  expect(await changeFile(at, (text) => text, `${at}.before`)).toBe(false);
  expect(fs.readdirSync(path.dirname(at))).toEqual(["config.toml"]);
  const none = file(null);
  expect(await changeFile(none, (text) => text, `${none}.before`)).toBe(false);
  expect(fs.readdirSync(path.dirname(none))).toEqual([]);
});

test("a file is made where there is none, with no copy of nothing, and taken away", async () => {
  const at = file(null);
  expect(await changeFile(at, (text) => (expect(text).toBeNull(), "new"), `${at}.before`)).toBe(true);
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
  await changeFile(link, (text) => `${text}!`, `${link}.before`);
  expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
  expect([read(at), read(`${link}.before`)]).toEqual(["a!", "a"]);
  if (process.platform !== "win32") for (const of of [at, `${link}.before`]) expect(fs.statSync(of).mode & 0o777).toBe(0o600);
});
