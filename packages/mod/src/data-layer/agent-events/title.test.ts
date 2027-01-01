// A session's title is never what a person typed (ADR 0004).

import { expect, test } from "vitest";
import { by, madeUpRepo, storeIn, takeAll, type Store } from "./sessions-fixture.js";

const REPO = "C:/work/shop";
const PROMPT = "Please fix the cart total,\n  it is wrong when a voucher is used twice";
const at = Date.parse("2026-12-24T12:00:00Z");
const named = (store: Store, name: string | null) => store.sessions.footer("s1", { name, contextWindow: 258400, used: true, at });
const title = async (store: Store) => {
  const { title, titleFrom } = (await store.facts("s1"))!.session;
  return [title, titleFrom];
};

async function prompted(...before: (string | null)[]) {
  const store = await storeIn(madeUpRepo(REPO, "voucher-fix"));
  const s = by("s1", REPO);
  for (const name of before) await named(store, name);
  await takeAll(store, [s.start(), s.prompt(PROMPT)]);
  return { store, s };
}

test("the first prompt, whole or cut off, is never the title: the branch is, until there is a real one", async () => {
  const { store } = await prompted(null);
  for (const name of [PROMPT, PROMPT.replace(/\s+/g, " "), "Please fix the cart total, it is…", "Please fix the cart total, it is...", "please fix the", "P", " … "]) {
    await named(store, name);
    expect([name, ...(await title(store))]).toEqual([name, "voucher-fix", "branch"]);
    expect(JSON.stringify(await store.facts("s1"))).not.toMatch(/please fix/i);
  }
  await named(store, "Voucher cart total");
  expect(await title(store)).toEqual(["Voucher cart total", "source"]);
});

test.each([
  ["Fix `cart.ts` so **Acme Ltd** is not billed twice", "Fix cart.ts so Acme Ltd is not billed twice"],
  ["# Refund for Jane Doe", "Refund for Jane Doe"],
  ["use [the ticket](https://x.example/T-1) for the fix", "use the ticket for the fix"],
])("the prompt %j is never the title as Codex shows it, without its Markdown", async (prompt, name) => {
  const store = await storeIn(madeUpRepo(REPO, "voucher-fix"));
  const s = by("s1", REPO);
  await takeAll(store, [s.start(), s.prompt(prompt)]);
  await named(store, name);
  expect(await title(store)).toEqual(["voucher-fix", "branch"]);
  await named(store, "Voucher cart total");
  expect(await title(store)).toEqual(["Voucher cart total", "source"]);
});

test("a first prompt typed while Isoplan's app wasn't running isn't the title", async () => {
  const store = await storeIn(madeUpRepo(REPO, "voucher-fix"));
  const s = by("s1", REPO);
  await takeAll(store, [s.start()]);
  s.prompt("Refund Jane Doe");
  const again = await storeIn(madeUpRepo(REPO, "voucher-fix"), { claudeDir: store.claudeDir });
  await takeAll(again, [s.prompt("and the tests")]);
  await named(again, "Refund Jane Doe");
  expect(await title(again)).toEqual(["voucher-fix", "branch"]);
  await named(again, "Jane's refund");
  expect(await title(again)).toEqual(["Jane's refund", "source"]);
  // A title it has already stays one.
  const later = await storeIn(madeUpRepo(REPO, "voucher-fix"), { claudeDir: store.claudeDir });
  await takeAll(later, [s.prompt("and Acme's")]);
  await named(later, "Jane's refund");
  expect(await title(later)).toEqual(["Jane's refund", "source"]);
});

test("a name shown before its prompt has reached Isoplan isn't used either", async () => {
  const { store } = await prompted("Please fix the cart total");
  expect(await title(store)).toEqual(["voucher-fix", "branch"]);
  await named(store, "Voucher cart total");
  expect(await title(store)).toEqual(["Voucher cart total", "source"]);
});

test("a prompt longer than what is kept of it is still known as one", async () => {
  const store = await storeIn(madeUpRepo(REPO, "voucher-fix"));
  const s = by("s1", REPO);
  const long = `Fix ${"the cart and ".repeat(60)}then stop`;
  await takeAll(store, [s.start(), s.prompt(long)]);
  for (const name of [long, long.slice(0, 500), long.slice(0, 80)]) {
    await named(store, name);
    expect((await title(store))[1]).toBe("branch");
  }
});

test("a session resumed or forked from one Isoplan never saw may be named by a prompt nobody here knows, so its name waits until it changes", async () => {
  for (const source of ["resume", "fork"]) {
    const store = await storeIn(madeUpRepo(REPO, "voucher-fix"));
    const s = by("s1", REPO);
    await takeAll(store, [s.start(source), s.prompt("and now the tests")]);
    await named(store, "fix the cart total");
    expect(await title(store)).toEqual(["voucher-fix", "branch"]);
    await named(store, "Cart totals and tests");
    expect(await title(store)).toEqual(["Cart totals and tests", "source"]);
  }
});

test("what is known of the name outlives a new start of Isoplan's app", async () => {
  const { store } = await prompted(null);
  await named(store, "Please fix the cart total");
  const again = await storeIn(madeUpRepo(REPO, "voucher-fix"), { claudeDir: store.claudeDir });
  expect(await title(again)).toEqual(["voucher-fix", "branch"]);
  await named(again, "Please fix the cart");
  expect(await title(again)).toEqual(["voucher-fix", "branch"]);
});

test("with no branch and no name of its own, the session has no title", async () => {
  const store = await storeIn(madeUpRepo(REPO, null));
  const s = by("s1", REPO);
  await takeAll(store, [s.start(), s.prompt(PROMPT)]);
  await named(store, PROMPT);
  expect(await title(store)).toEqual([null, "branch"]);
});

test("a first prompt whose event was lost, with Isoplan's app running all along, isn't the title, in a next prompt's turn either", async () => {
  const store = await storeIn(madeUpRepo(REPO, "voucher-fix"));
  const s = by("s1", REPO);
  await takeAll(store, [s.start()]);
  const lost = s.prompt("Refund Jane Doe");
  await takeAll(store, [s.prompt("and the tests")]);
  await named(store, "Refund Jane Doe");
  expect(await title(store)).toEqual(["voucher-fix", "branch"]);
  expect(JSON.stringify(await store.facts("s1"))).not.toMatch(/Jane/);
  await named(store, "Customer refund");
  expect(await title(store)).toEqual(["Customer refund", "source"]);
  // Told after all: still a prompt, and what is a title stays one.
  await takeAll(store, [lost]);
  expect(await title(store)).toEqual(["Customer refund", "source"]);
});

test("a title Codex wrote before its footer was first read is used at once where the first prompt is known, and waits for a change where it isn't", async () => {
  const known = (await prompted()).store;
  await named(known, "Voucher cart total");
  expect(await title(known)).toEqual(["Voucher cart total", "source"]);

  const store = await storeIn(madeUpRepo(REPO, "voucher-fix"));
  const s = by("s1", REPO);
  // Its start was never told.
  await takeAll(store, [s.prompt("and the tests")]);
  await named(store, "Voucher cart total");
  expect(await title(store)).toEqual(["voucher-fix", "branch"]);
});

test("a fork named by its own first prompt, as Codex could write no title, isn't titled by it when that prompt never reached Isoplan", async () => {
  const store = await storeIn(madeUpRepo(REPO, "voucher-fix"));
  const s = by("s1", REPO);
  await named(store, "Voucher cart total");
  await takeAll(store, [s.start("fork")]);
  s.prompt("Refund Jane Doe");
  await takeAll(store, [s.prompt("and the tests")]);
  await named(store, "Refund Jane Doe");
  expect(await title(store)).toEqual(["voucher-fix", "branch"]);
});

test("a name that is cut off is a prompt, whatever came before it, and a session that is shown with no name for a moment keeps its title", async () => {
  const { store } = await prompted("Please fix the cart total");
  await named(store, "Refund Jane Doe for the order of the ninth of December, which…");
  expect(await title(store)).toEqual(["voucher-fix", "branch"]);
  await named(store, "Voucher cart total");
  await named(store, null);
  expect(await title(store)).toEqual(["Voucher cart total", "source"]);
});
