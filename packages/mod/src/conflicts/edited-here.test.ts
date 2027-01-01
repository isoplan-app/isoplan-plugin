// What this computer's app knows of its sessions' edits, and which agent hears about each.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { editedKey } from "../data-layer/edited-files.js";
import { tempRoot } from "../data-layer/fixture.js";
import { createEditedHere } from "./edited-here.js";

const [KIM, SAM] = ["claude-code:kim", "claude-code:sam"];
const agent = (id: string, status = "working", task: string | null = null) => ({ id, status, task });
const lead = (session: string) => `${session}:lead`;
function files() {
  const dir = tempRoot();
  for (const name of ["cart.ts", "total.ts"]) fs.writeFileSync(path.join(dir, name), "1\n");
  return { dir, cart: path.join(dir, "cart.ts"), total: path.join(dir, "total.ts") };
}

test("an agent's edit is found by its file's key, and stays known after it is too old for the facts", () => {
  const { dir, cart } = files();
  const here = createEditedHere();
  here.pass(KIM, { edited: new Map([[editedKey(lead(KIM), "k1"), { path: cart, at: 5 }]]), agents: [agent(lead(KIM))], folder: dir });
  here.pass(KIM, { edited: new Map(), agents: [agent(lead(KIM))], folder: dir });
  expect(here.find(KIM, lead(KIM), "k1")).toMatchObject({ path: cart, at: 5 });
  expect(here.find(KIM, lead(KIM), "k2")).toBe(null);
  expect(here.find(SAM, lead(SAM), "k1")).toBe(null);
});

test("what a file was when an edit of it was heard of stays with that edit, and a newer edit has its own", () => {
  const { dir, cart } = files();
  const here = createEditedHere();
  const pass = (at: number) => here.pass(KIM, { edited: new Map([[editedKey(lead(KIM), "k1"), { path: cart, at }]]), agents: [], folder: dir });
  const size = () => here.find(KIM, lead(KIM), "k1")!.asHeard!.size;
  pass(5);
  fs.writeFileSync(cart, "longer\n");
  pass(5);
  expect(size()).toBe(2);
  pass(6);
  expect(size()).toBe(7);
});

test("of an agent it doesn't know, it is the newest edit of the file in that session", () => {
  const { dir, cart } = files();
  const here = createEditedHere();
  here.pass(KIM, { edited: new Map([[editedKey("claude-code:w1", "k1"), { path: "/old/cart.ts", at: 5 }], [editedKey(lead(KIM), "k1"), { path: cart, at: 9 }]]), agents: [], folder: dir });
  expect(here.find(KIM, "claude-code:gone", "k1")?.path).toBe(cart);
});

test("two sessions share a file when it is the same one on this computer, by whatever name", () => {
  const { dir, cart, total } = files();
  const here = createEditedHere();
  const by = (session: string, at: string) => here.pass(session, { edited: new Map([[editedKey(lead(session), "k1"), { path: at, at: 1 }]]), agents: [], folder: dir });
  by(SAM, path.join(dir, "..", path.basename(dir), "cart.ts"));
  expect(here.shares(cart, "k1", SAM)).toBe(true);
  expect(here.shares(total, "k1", SAM)).toBe(false);
  expect(here.shares(cart, "k1", KIM)).toBe(false);
});

test("a file goes by its place in the session's folder, and by its whole path outside it", () => {
  const { dir, cart } = files();
  const here = createEditedHere();
  here.pass(KIM, { edited: new Map(), agents: [], folder: dir });
  expect(here.nameOf(KIM, cart)).toBe("cart.ts");
  expect(here.nameOf(KIM, path.join(dir, "..", "x", "a.ts"))).toBe(path.join(dir, "..", "x", "a.ts").replace(/\\/g, "/"));
});

test("what a subagent that has finished should hear, its lead hears; with what it was started for", () => {
  const here = createEditedHere();
  const w = "claude-code:w1";
  const pass = (status: string) => here.pass(KIM, { edited: new Map(), agents: [agent(lead(KIM)), agent(w, status, "Fix the total")], folder: "/r" });
  pass("working");
  expect(here.whoHears(KIM, w)).toEqual({ agent: w });
  pass("done");
  expect(here.whoHears(KIM, w)).toEqual({ agent: lead(KIM), subagent: "Fix the total" });
  expect(here.whoHears(KIM, lead(KIM))).toEqual({ agent: lead(KIM) });
  expect(here.whoHears(KIM, "claude-code:gone")).toEqual({ agent: lead(KIM), subagent: null });
});

test("a session that has been closed for long enough is forgotten, and one that is open isn't", () => {
  let now = 0;
  const here = createEditedHere({ now: () => now, keepMs: 100 });
  const edited = new Map([[editedKey(lead(KIM), "k1"), { path: "/r/a.ts", at: 5 }]]);
  here.pass(KIM, { edited, agents: [], folder: "/r" });
  now = 1000;
  here.pass(SAM, { edited: new Map(), agents: [], folder: "/r" });
  expect(here.find(KIM, lead(KIM), "k1")).not.toBe(null);
  here.closed(KIM);
  now = 1050;
  here.closed(SAM);
  expect(here.find(KIM, lead(KIM), "k1")).not.toBe(null);
  now = 1101;
  here.closed(SAM);
  expect(here.find(KIM, lead(KIM), "k1")).toBe(null);
});
