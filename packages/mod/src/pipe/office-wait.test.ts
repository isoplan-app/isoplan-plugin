import { expect, test } from "vitest";
import type { DataLayerLine } from "../lines.js";
import { waitForOffice } from "./office-wait.js";

test("with an office already set up it goes on at once, saying nothing (isoplan-app#466)", async () => {
  const out: DataLayerLine[] = [];
  expect(await waitForOffice({ hasOffice: async () => true, out: (l) => out.push(l), goOn: () => true, retryMs: async () => 2000 })).toBe(true);
  expect(out).toEqual([]);
});

test("with none it says so once, with no notices, reads config.json again each retry, and says so again once Connect Claude Code has added one (isoplan-app#466)", async () => {
  const out: DataLayerLine[] = [];
  const slept: number[] = [];
  let reads = 0;
  const hasOffice = async () => ++reads > 3;
  expect(await waitForOffice({ hasOffice, out: (l) => out.push(l), goOn: () => true, retryMs: async () => 2000, sleep: async (ms) => void slept.push(ms) })).toBe(true);
  expect(out).toEqual([{ type: "connection", connected: false }, { type: "notices", notices: [] }, { type: "connection", connected: true }]);
  expect(slept).toEqual([2000, 2000, 2000]);
});

test("it stops waiting once the session has gone (isoplan-app#466)", async () => {
  let going = 2;
  expect(await waitForOffice({ hasOffice: async () => false, out: () => {}, goOn: () => going-- > 0, retryMs: async () => 1, sleep: async () => {} })).toBe(false);
});
