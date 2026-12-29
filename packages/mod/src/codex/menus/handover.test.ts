// What the person does with a waiting handover beside taking it: `2` and `3`, and the menu that has them.

import { expect, test } from "vitest";
import { HANDOVER, numberOf, picking, testSession, type SessionOptions, type TestSession } from "./session-fixture.js";

/** `officeSays`: how long the office takes to say that a handover rejected no longer waits; without it, it never does. */
async function withHandover({ officeSays = 100, ...options }: SessionOptions & { officeSays?: number | null } = {}, handover = HANDOVER): Promise<TestSession> {
  const app: SessionOptions["app"] = ({ type }) => {
    if (type === "reject" && officeSays !== null) setTimeout(() => session.thread.shown.waiting!.set(handover.server, []), officeSays);
    return { text: "Done, for Claude Code." };
  };
  const session = await testSession({ app, ...options });
  session.thread.shown.waiting = new Map([[handover.server, [handover]]]);
  return session;
}

const toApp = ({ asked }: TestSession, type: string) => asked.filter((message) => message.type === type);

test("2 asks when, and hides the handover until then; 3 asks whether, and rejects it", async () => {
  const session = await withHandover();
  const at = Date.now();
  await session.type("2");
  const later = await session.type(numberOf(session.thread, "15 min"));
  expect(later).toEqual({ to: "person", say: expect.stringMatching(/^Isoplan will remind you (tomorrow )?at \d?\d[:.]\d\d(\s[AP]M)? of Sam's handover · Fix the login\.$/i) });
  expect(toApp(session, "remind-later")).toMatchObject([{ session: "lead", ids: ["h1"] }]);
  expect(Number(toApp(session, "remind-later")[0]!.until) - at).toBeGreaterThanOrEqual(15 * 60_000);

  await session.type("3");
  expect(toApp(session, "reject")).toEqual([]);
  const reject = session.thread.shown.list!.screen.items.find(({ label }) => /yes/i.test(label))!;
  const rejecting = session.type(numberOf(session.thread, reject.label));
  await expect.poll(() => session.thread.shown.doing).toBe("Rejecting…");
  expect(await rejecting).toEqual({ to: "person", say: "Rejected Sam's handover · Fix the login. Sam will be told." });
  expect(session.thread.shown.doing).toBeNull();
  expect(toApp(session, "reject")).toEqual([{ type: "reject", id: "h1", session: "lead" }]);
});

test("a handover is said to be rejected only once the office says so", async () => {
  const rejected = async (options: Parameters<typeof withHandover>[0]) => {
    const session = await withHandover(options);
    await session.type("3");
    return session.type(numberOf(session.thread, "Yes"));
  };
  expect(await rejected({ officeSays: null, config: { codexMenuWaitSeconds: 0.2 } })).toMatchObject({ say: "The office hasn't said yet that Sam's handover · Fix the login is rejected. It goes from Isoplan's footer once it is." });
  // As Isoplan's app says it, which has said why.
  expect(await rejected({ app: () => ({ text: "This handover isn't waiting for you any more.", failed: true }) })).toMatchObject({ say: "This handover isn't waiting for you any more." });
});

test("both work with the arrow keys too, in the one prompt, and Esc leaves the handover waiting", async () => {
  const later = await withHandover({ approvals: "on-request", arrows: picking("15 min") });
  expect(await later.type("2")).toMatchObject({ to: "person" });
  expect(toApp(later, "remind-later")).toHaveLength(1);

  const kept = await withHandover({ approvals: "on-request", arrows: picking(null) });
  expect(await kept.type("3")).toEqual({ to: "person", say: "The handover still waits for you." });
  expect(kept.asked).toEqual([]);
});

test("a number is the person's own prompt wherever the footer offered none", async () => {
  const goesOn = async (change: (session: TestSession) => void, options: SessionOptions = {}) => {
    const session = await withHandover(options);
    change(session);
    expect(await session.type("3")).toBeNull();
    expect(session.asked).toEqual([]);
  };
  // Something was asked of the session: 3 may be the answer to its agent.
  await goesOn(({ thread }) => (thread.isPrompted = true));
  await goesOn(({ thread }) => (thread.shown.waiting = new Map([[HANDOVER.server, [{ ...HANDOVER, here: false }]]])));
  await goesOn(({ thread }) => (thread.shown.app = "down"));
  // An office that knows no rejecting.
  await goesOn(({ thread }) => {
    const { rejectable, ...older } = HANDOVER;
    thread.shown.waiting = new Map([[HANDOVER.server, [older]]]);
  });
});

test("the menu command has the handover first and the settings with it; without one it is the settings", async () => {
  const session = await withHandover();
  // Later in a session too, where no number alone is Isoplan's.
  session.thread.isPrompted = true;
  await session.type("$isoplan:menu");
  const labels = session.thread.shown.list!.screen.items.map(({ label }) => label);
  expect(labels).toEqual(expect.arrayContaining(["Settings"]));
  await session.type(numberOf(session.thread, "Settings"));
  expect(session.thread.shown.list!.screen.items.map(({ label }) => label).join()).toContain("Acme");

  const without = await testSession();
  await without.type("$isoplan:menu");
  expect(without.thread.shown.list!.screen.title).toBe("Settings");
});

test("what the menu says beside its choices is above the prompt: the footer has room for the choices alone", async () => {
  const session = await withHandover();
  const used = await session.type("$isoplan:menu");
  const { screen } = session.thread.shown.list!;
  // Whose it is comes first, as in the footer's own line: that is never cut from a title the footer has no room for.
  expect(screen).toMatchObject({ title: "Handover from Sam: Fix the login · app", said: null, detail: [], link: null });
  expect(screen.items[0]!.label).toMatch(/^Take it/);
  expect(used).toMatchObject({ to: "person", say: expect.stringMatching(/^Take it to start its work[^]*\n[^]*Type a number, then Enter\.$/) });
  // Of several, which one it is; and with no title, whose alone.
  session.thread.shown.waiting = new Map([[HANDOVER.server, [{ ...HANDOVER, title: undefined }, { ...HANDOVER, id: "h2", code: "WXYZ-2345" }]]]);
  await session.type("$isoplan:menu");
  expect(session.thread.shown.list!.screen.title).toBe("Handover from Sam · app · 1/2");
});

test("with the pairing with its office ended, the menu says that pairing comes first and offers nothing that would fail", async () => {
  const labels = (session: TestSession) => session.thread.shown.list!.screen.items.map(({ label }) => label);
  for (const isPrompted of [false, true]) {
    const session = await withHandover();
    const { shown } = session.thread;
    session.thread.isPrompted = isPrompted;
    shown.offices.set(HANDOVER.server, { type: "status", server: HANDOVER.server, label: "Acme", state: "pairing", ended: true });
    shown.pairings.set(HANDOVER.server, { type: "pair", server: HANDOVER.server, label: "Acme", url: "https://acme.example/pair/k1", expires: "2027-01-01T00:00:00.000Z" });
    const used = await session.type("$isoplan:menu");
    expect(labels(session)).toEqual(["Open summary", "Settings", "Close"]);
    expect(used).toMatchObject({ to: "person", say: expect.stringMatching(/^To take it, pair this computer first:\nhttps:\/\/acme\.example\/pair\/k1\n/) });
    // Paired again while the menu is open.
    shown.offices.set(HANDOVER.server, { type: "status", server: HANDOVER.server, label: "Acme", state: "waiting" });
    shown.pairings.clear();
    await session.type("0");
    await session.type("$isoplan:menu");
    expect(labels(session)).toEqual([...(isPrompted ? [] : ["Take it"]), "Remind me later", "Reject", "Open summary", "Settings", "Close"]);
  }
});

test("0 leaves a question about the handover without doing anything, and closes the menu from its choices", async () => {
  const session = await withHandover();
  await session.type("$isoplan:menu");
  for (const asks of ["Reject", "Remind me later"]) {
    await session.type(numberOf(session.thread, asks));
    const question = session.thread.shown.list!.screen.title;
    expect(question).toContain("Fix the login");
    await session.type("0");
    expect(session.thread.shown.list!.screen.title).toBe("Handover from Sam: Fix the login · app");
  }
  expect(session.asked).toEqual([]);
  expect(await session.type("0")).toEqual({ to: "person", say: "The handover still waits for you." });
  expect(session.thread.shown.list).toBeNull();
});
