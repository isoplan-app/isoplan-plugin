import { expect, test } from "vitest";
import { untilAnOffice, type WithoutOffice } from "./without-office.js";

const never = new Promise<void>(() => {});
const run = (over: Partial<WithoutOffice> & { connected?: boolean; idle?: () => boolean }) =>
  untilAnOffice({ job: { connected: async () => over.connected ?? false, idle: over.idle ?? (() => true) }, hasOffice: async () => false, startAtLogin: async () => true, lit: async () => false, inUse: async () => false, gone: never, checkMs: 1, stayMs: 20, ...over });
/** Whether it is still up after a while. */
const staysUp = async (over: Parameters<typeof run>[0]) => {
  let end = () => {};
  const until = run({ ...over, gone: new Promise<void>((r) => (end = r)) });
  const first = await Promise.race([until, new Promise((r) => setTimeout(() => r("up"), 150))]);
  end();
  expect(await until).toBe(first === "up" ? "done" : first);
  return first === "up";
};

test("an office added later is picked up, whatever else holds", async () => {
  let asked = 0;
  expect(await run({ inUse: async () => true, hasOffice: async () => ++asked > 3 })).toBe("office");
  expect(await run({ connected: true, hasOffice: async () => ++asked > 6 })).toBe("office");
});

test("with no profile it stays while a session is in use, and no longer", async () => {
  expect(await staysUp({ inUse: async () => true })).toBe(true);
  expect(await staysUp({ inUse: async () => false })).toBe(false);
});

test("with a profile it stays for good while it starts at login, else while a session is lit", async () => {
  expect(await staysUp({ connected: true })).toBe(true);
  expect(await staysUp({ connected: true, startAtLogin: async () => false, lit: async () => true })).toBe(true);
  expect(await staysUp({ connected: true, startAtLogin: async () => false })).toBe(false);
});

test("it never ends while a count is running, and ends at once when its supervisor has gone", async () => {
  expect(await staysUp({ idle: () => false })).toBe(true);
  expect(await run({ connected: true, gone: Promise.resolve() })).toBe("done");
});
