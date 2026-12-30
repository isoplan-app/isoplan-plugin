// What this computer keeps of an open conflict (isoplan-app#490): it is there after a restart, gone as soon as it
// isn't needed, and nowhere else.

import fs from "node:fs";
import path from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { createConflictKeys } from "./conflict-keys.js";
import { createKeptConflicts, type Unsent, type Whose } from "./kept-conflicts.js";

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const kims: Whose = { server: "https://a.example", session: "claude-code:kim", id: "cf-01" };
const exchange = (letter: string) => ({ name: `${letter.repeat(43)}=`, secret: letter.toLowerCase().repeat(64) });
const [A, B] = [exchange("A"), exchange("B")];
const unsent: Unsent = { message: { type: "conflict-outcome", v: 1, id: kims.id, key: "toolu_1", round: 1, outcome: "propose", holds: "c".repeat(32), sealed: "x".repeat(40), version: "d".repeat(32), exchange: A.name }, agent: "claude-code:kim:lead", path: "/shop/src/cart.ts", file: "src/cart.ts", with: { session: "claude-code:sam", person: "Sam" } };

let folder: string;
let clock: number;
let log: string[];
beforeEach(() => {
  folder = path.join(tempRoot(), "conflicts");
  clock = Date.parse("2026-12-30T09:00:00Z");
  log = [];
});
const files = () => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);
/** One computer's app, that has just started. */
async function app() {
  const kept = createKeptConflicts({ folder, log: (text) => void log.push(text), now: () => clock });
  await kept.load();
  return { kept, keys: createConflictKeys(kept, () => clock), written: () => kept.change({ ...kims, id: "cf-none" }, () => null) };
}

test("a comparison's secret is in memory alone until lines touch; then an app that starts again has it", async () => {
  const { keys } = await app();
  keys.made(kims, "asks", A);
  expect(keys.secret(kims, A.name)).toBe(A.secret);
  expect(files()).toEqual([]);
  expect((await app()).keys.secret(kims, A.name)).toBeNull();
  await keys.keep(kims, A.name, 4);
  expect(files()).toHaveLength(1);
  // Nothing of what it is about is in its name, and only its user may read it, where a file says so.
  expect(files()[0]).toMatch(/^[0-9a-f]{32}\.json$/);
  if (process.platform !== "win32") expect(fs.statSync(path.join(folder, files()[0]!)).mode & 0o777).toBe(0o600);
  expect((await app()).keys.secret(kims, A.name)).toBe(A.secret);
});

test("every exchange of an open conflict is kept, since either side may still go by an earlier one; the end of it takes them all", async () => {
  const { keys, written } = await app();
  for (const one of [A, B]) {
    keys.made(kims, "asks", one);
    await keys.keep(kims, one.name, 4);
  }
  const again = await app();
  expect([A, B].map(({ name }) => again.keys.secret(kims, name))).toEqual([A.secret, B.secret]);
  keys.forget(kims);
  expect(keys.secret(kims, A.name)).toBeNull();
  await written();
  expect(files()).toEqual([]);
});

test("a conflict of one session is none of another's, of another office's, or of another conflict's, though the exchange has the same name", async () => {
  const { keys } = await app();
  keys.made(kims, "asks", A);
  // One person's two sessions on this computer are the two sides of one exchange.
  const sams = { ...kims, session: "claude-code:sam" };
  keys.made(sams, "asks", A);
  await keys.keep(kims, A.name, 4);
  for (const other of [{ ...kims, server: "https://b.example" }, { ...kims, id: "cf-02" }, { ...kims, session: "claude-code:lee" }]) expect(keys.secret(other, A.name)).toBeNull();
  keys.forget(kims);
  expect([keys.secret(kims, A.name), keys.secret(sams, A.name)]).toEqual([null, A.secret]);
});

test("a check that comes twice has the exchange it began; once a comparison can't be going on any more, it is let go", async () => {
  const { keys } = await app();
  keys.made(kims, "asks-1", A);
  expect(keys.begunBy(kims, "asks-1")).toMatchObject(A);
  expect(keys.begunBy(kims, "asks-2")).toBeNull();
  clock += 10 * MINUTE;
  expect([keys.begunBy(kims, "asks-1"), keys.secret(kims, A.name)]).toEqual([null, null]);
});

test("kept no longer than the office waits, from when it last said something; the file goes too, also while no app was running", async () => {
  const { keys, written } = await app();
  keys.made(kims, "asks", A);
  await keys.keep(kims, A.name, 4);
  clock += 3 * HOUR;
  keys.heard(kims);
  await written();
  clock += 4 * HOUR;
  // The office leaves it to the people about now, and what was said is still to be read then.
  expect(keys.secret(kims, A.name)).toBe(A.secret);
  expect((await app()).keys.secret(kims, A.name)).toBe(A.secret);
  clock += 10 * MINUTE;
  expect(keys.secret(kims, A.name)).toBeNull();
  await app();
  expect(files()).toEqual([]);
});

test("whatever an office says it waits, a secret isn't kept for good", async () => {
  const { keys } = await app();
  keys.made(kims, "asks", A);
  await keys.keep(kims, A.name, 1e9);
  clock += 31 * 24 * HOUR;
  expect(keys.secret(kims, A.name)).toBeNull();
});

test("what an agent said and no office could be told outlasts the secrets, sealed, for a week at most", async () => {
  const { kept, keys } = await app();
  keys.made(kims, "asks", A);
  await keys.keep(kims, A.name, 4);
  await kept.change(kims, (one) => ({ ...one!, unsent }));
  expect((await app()).kept.of(kims.session)).toEqual([{ ...kims, waitHours: 4, until: clock + 4 * HOUR + 10 * MINUTE, exchanges: [A], unsent }]);
  clock += 5 * HOUR;
  const later = await app();
  expect(later.kept.of(kims.session)).toMatchObject([{ exchanges: [], unsent }]);
  expect(fs.readFileSync(path.join(folder, files()[0]!), "utf8")).not.toContain(A.secret);
  clock += 7 * 24 * HOUR;
  expect((await app()).kept.of(kims.session)).toEqual([]);
  expect(files()).toEqual([]);
});

test("a damaged file, one that isn't what its name says, and one left half written are cleared out; none of what is in them is logged", async () => {
  clock = Date.now();
  const { keys } = await app();
  keys.made(kims, "asks", A);
  await keys.keep(kims, A.name, 4);
  const [name] = files() as [string];
  const text = fs.readFileSync(path.join(folder, name), "utf8");
  fs.writeFileSync(path.join(folder, `${"0".repeat(32)}.json`), text);
  fs.writeFileSync(path.join(folder, `${"1".repeat(32)}.json`), text.slice(0, -40));
  fs.writeFileSync(path.join(folder, `${name}.123.abcd`), text.slice(0, 50));
  await app();
  // Another app may be writing this one now.
  expect(files().sort()).toEqual([name, `${name}.123.abcd`]);
  clock += 11 * MINUTE;
  expect((await app()).keys.secret(kims, A.name)).toBe(A.secret);
  expect(files()).toEqual([name]);
  expect(log.join()).not.toContain("a".repeat(8));
});

test("one left half written by an app that was killed goes while the next one runs, which most often starts at once", async () => {
  vi.useFakeTimers({ toFake: ["setInterval"] });
  try {
    clock = Date.now();
    const { keys } = await app();
    keys.made(kims, "asks", A);
    await keys.keep(kims, A.name, 4);
    const [name] = files() as [string];
    fs.copyFileSync(path.join(folder, name), path.join(folder, `${name}.123.abcd`));
    const { kept } = await app();
    expect(files()).toHaveLength(2);
    clock += 11 * MINUTE;
    vi.advanceTimersByTime(10 * MINUTE);
    await vi.waitFor(() => expect(files()).toEqual([name]));
    expect(kept.of(kims.session)).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

test("a disk that can't be written costs nothing while the app runs: it is said once, by its code alone", async () => {
  fs.writeFileSync(folder, "a file where the folder should be");
  const { keys } = await app();
  keys.made(kims, "asks", A);
  await keys.keep(kims, A.name, 4);
  await keys.keep(kims, A.name, 4);
  expect(keys.secret(kims, A.name)).toBe(A.secret);
  expect(log.length).toBeGreaterThan(0);
  expect(log.filter((line) => line.includes("write"))).toHaveLength(1);
  expect(log.join()).not.toMatch(new RegExp(`${A.secret}|${A.name}|kim`));
});
