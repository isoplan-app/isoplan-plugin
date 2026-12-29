// What a session's footer says in each state: what the person must see or do first, and never a number
// or a code that would do nothing.

import { expect, test, vi } from "vitest";
import type { WaitingHandover } from "../../band/handover-rows.js";
import type { Shown } from "../thread/shown.js";
import { nothingShown, personHasRead } from "../thread/shown.js";
import { draw, isoplansWords, marksOf, OFFICE, session, wordsOf } from "./footer-fixture.js";
import { drawFooter } from "./draw.js";
import { offeredHandover } from "./offered-handover.js";
import { whyNotSendable } from "./sendable.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

vi.stubEnv("CLAUDE_CONFIG_DIR", "");

const handover = (more: Partial<WaitingHandover> = {}): WaitingHandover => ({ id: "h1", title: "Cart rounding", from: "Sam", code: "K4P9-2QXA", repo: "app", here: true, link: "https://acme.example/handover?id=h1", rejectable: true, server: OFFICE, ...more });
const waiting = (...all: WaitingHandover[]): Partial<Shown> => ({ waiting: new Map([[OFFICE, all]]), remindChoices: [{ label: "1 hour" } as never] });
const status = (state: string, more: object = {}) => ({ type: "status", server: OFFICE, label: "Acme", state, ...more }) as never;
const APPROVE = 'close Codex, open it again and choose "Trust all and continue"';

test("what keeps Isoplan from a session is said with what to do about it, in Codex's words", () => {
  const says: [Partial<Shown>, string][] = [
    [{ app: "connecting" }, "starting…"],
    [{ offices: new Map() }, "ready"],
    [{ app: "down" }, "this session isn't reaching the office until the Isoplan app is back; starting it"],
    [{ app: "held-off" }, "this session isn't reaching the office: the Isoplan app is holding off for up to an hour (~/.claude/isoplan/logs/runner.log says why)"],
    [{ app: "not-installed" }, "this session isn't reaching the office: the Isoplan app isn't installed; close Codex and open it again"],
    [{ app: "too-old" }, "this session isn't reaching the office: Isoplan on this computer needs updating; close Codex and open it again"],
    [{ app: "too-old-in-claude-code" }, "this session isn't reaching the office: update Isoplan in Claude Code with /plugin, then type /reload-plugins in the sessions open there"],
    [{ app: "elsewhere" }, "this session is reported from its other window"],
    [{ isConnected: false }, "not connected · start an office at https://accounts.isoplan.app/start?plan=free, or open your team's office and press Connect Codex"],
    [{ codexTooOld: "0.170.0" }, "Codex 0.170.0 is too old for Isoplan: update Codex, then open it again"],
    [{ hooks: "not-approved" }, `almost ready: ${APPROVE}`],
    [{ hooks: "missing" }, `almost ready: ${APPROVE}`],
    [{ hooks: "partly-approved" }, `doesn't get all of this session, as some of its hooks aren't approved: ${APPROVE}`],
    [{ isAppSilent: true }, "this session isn't reaching the office: the Isoplan app on this computer doesn't answer; trying again"],
    [{ hooks: "turned-off" }, "doesn't get all of this session, as a hook of its own is off: turn it on in /hooks"],
    [{ hasNewerPlugin: true }, "Acme ✓  close Codex and open it again to update"],
    [{ isFirst: true }, "Acme ✓  hand work over with $isoplan:handover, and change repos and people with $isoplan:settings"],
    [{ offices: new Map([[OFFICE, status("source-not-taken")]]) }, "Acme needs updating before it takes this session"],
    [{ offices: new Map([[OFFICE, status("disconnected", { retryInMs: 4000 })]]) }, "Acme can't be reached; retrying in 4s"],
    [{ offices: new Map([[OFFICE, status("disconnected")]]) }, "Acme can't be reached; trying again"],
  ];
  for (const [shown, said] of says) expect(isoplansWords(session(shown)), JSON.stringify(shown)).toBe(`Isoplan  ${said}`);
});

test("an office that waits for this computer to be paired comes first, with an address that can be opened or copied", () => {
  const url = "https://acme.example/pair?code=ABCD-1234&nonce=0123456789abcdef0123456789";
  const drawn = draw(session({ ...waiting(handover()), offices: new Map([[OFFICE, status("pairing")]]), pairings: new Map([[OFFICE, { type: "pair", server: OFFICE, label: "Acme", url } as never]]) }));
  expect(wordsOf(drawn)).toMatch(/^Isoplan  Acme: Pair this machine: https:\/\/acme\.example\/pair\?code=ABCD-1234&nonce=\w+  Handover from Sam/);
  expect(marksOf(drawn).links[0]).toEqual([url, url]);
});

test("a waiting handover is offered with a number for each thing that can be done with it", () => {
  const offered = session(waiting(handover()));
  expect(wordsOf(draw(offered))).toBe("Isoplan  Handover from Sam  1 Take it  2 Remind me later  3 Reject  Cart rounding · app  See summary  GPT-6 Sol medium  /work/app");
  expect(isoplansWords(session(waiting(handover({ title: undefined, link: undefined, id: undefined }))))).toBe("Isoplan  Handover from Sam  1 Take it  app");
  // An office from before rejecting: 3 is left out, and 2 stays 2.
  expect(isoplansWords(session(waiting(handover({ rejectable: undefined }), handover({ id: "h2", from: "Kim" }))))).toContain("Handover from Sam · 1 of 2  1 Take it  2 Remind me later  Cart rounding · app");
});

test("the page that takes a handover in this session has its link beside the numbers, however long the title is: that is cut", () => {
  const link = "https://acme.example/handover?id=h1&key=k";
  for (const [from, title] of [["Sam", "Cart rounding"], ["Sam", "T".repeat(80)], ["V".repeat(30), "Cart rounding"]] as const) {
    const thread = session(waiting(handover({ from, title, link }), handover({ id: "h2" })));
    expect(marksOf(draw(thread)).links, title).toEqual([["See summary", link]]);
    expect(isoplansWords(thread)).toMatch(/1 Take it {2}2 Remind me later {2}3 Reject {2}.*See summary$/);
  }
});

test("no number is shown while typing one would do nothing, and none is offered that isn't shown", () => {
  const could = waiting(handover());
  const cases: [string, ReturnType<typeof session>, RegExp][] = [
    ["hooks not known yet", session({ ...could, hooks: "unknown" }), /Handover from Sam  Cart rounding · app/],
    ["hooks not approved", session({ ...could, hooks: "not-approved" }), new RegExp(`^Isoplan  Handover from Sam: to take it, ${APPROVE}$`)],
    ["only some hooks approved", session({ ...could, hooks: "partly-approved" }), new RegExp(`^Isoplan  Handover from Sam: to take it, ${APPROVE}$`)],
    ["the app isn't there", session({ ...could, app: "connecting" }), /Handover from Sam/],
    ["one is being taken", session({ ...could, doing: "Taking Sam's handover…" }), /^Isoplan  Taking Sam's handover…$/],
    ["the session was used", session(could, { usage: { context: {}, total: { total_input_tokens: 1 } } }), /^Isoplan  Handover from Sam waiting: Cart rounding · start a new session in app to take it  \$isoplan:menu opens it$/],
    ["it is for another repo", session(waiting(handover({ here: false, repo: "shop" }))), /^Isoplan  Handover from Sam waiting: Cart rounding · start a new session in shop to take it  \$isoplan:menu opens it$/],
    ["a subagent's thread", Object.assign(session(could), { session: "lead" }), /^$/],
  ];
  for (const [why, thread, said] of cases) {
    expect(offeredHandover(thread), why).toBeNull();
    expect(isoplansWords(thread), why).toMatch(said);
    expect(isoplansWords(thread), why).not.toMatch(/[123] (?:Take|Remind|Reject)/);
  }
});

test("a handover in an office from before Codex sessions says that the office comes first, and offers no number", () => {
  const thread = session({ ...waiting(handover()), offices: new Map([[OFFICE, status("source-not-taken")]]) });
  expect(offeredHandover(thread)).toBeNull();
  expect(isoplansWords(thread)).toBe("Isoplan  Handover from Sam: Acme needs updating before Codex can take it");
  // One of an office that takes them is offered all the same.
  const OTHER = "wss://bond.example/data-layer";
  thread.shown.waiting!.set(OTHER, [handover({ id: "h2", from: "Kim", server: OTHER })]);
  expect(isoplansWords(thread)).toMatch(/^Isoplan {2}Handover from Kim {2}1 Take it .*Handover from Sam: Acme needs updating before Codex can take it/);
});

test("a handover that must be taken elsewhere says what opens it, once, where that can be typed", () => {
  const elsewhere = (...all: WaitingHandover[]) => waiting(...all.map((one) => ({ ...one, here: false })));
  expect(isoplansWords(session({ ...elsewhere(handover({ title: undefined })), hooks: "unknown" }))).toBe("Isoplan  Handover from Sam waiting: start a new session in app to take it");
  expect(isoplansWords(session(elsewhere(handover(), handover({ id: "h2" }))))).toBe("Isoplan  2 handovers from Sam waiting: start a new session in app to take one  $isoplan:menu opens them");
  const several = isoplansWords(session(elsewhere(handover(), handover({ id: "h2", from: "Kim" }))));
  expect(several.match(/\$isoplan:menu/g)).toHaveLength(1);
});

test("what the person has to act on keeps its place before a notice does: who it is from and what to do, however narrow the window", () => {
  const conflict = { title: "Cart rounding", severity: "medium", summary: "Kept both roundings.", with: "Kim", file: "cart.ts" } as const;
  const rejection = () => [{ id: "h9", by: "Alexandra", repo: "shop", reason: "I am away this week, so ask Sam to take it instead" }];
  const atWork = { usage: { context: {}, total: { total_input_tokens: 1 } } };
  expect(isoplansWords(session({ ...waiting(handover()), conflict, rejected: rejection() }, atWork))).toBe(
    "Isoplan  Handover from Sam waiting: start a new session in app to take it  $isoplan:menu opens it  Conflict with Kim · Cart rounding ▮▮▯ medium",
  );
  // A rejection is cut in its reason and never in who and what: with no room for those it waits, unseen.
  const said = (columns: number) => {
    const thread = session({ conflict, rejected: rejection() }, atWork);
    return { words: wordsOf(drawFooter({ size: { rows: 1, columns }, folderInGit: () => null })({ ...thread, snapshot: { ...thread.snapshot!, items: ["none"] } })), isSeen: thread.shown.rejected[0]!.isSeen };
  };
  expect(said(60)).toEqual({ words: expect.stringMatching(/^Isoplan  Alexandra rejected your handover in shop: "I am aw…  Conflict with Kim/), isSeen: true });
  expect(said(50)).toEqual({ words: expect.stringMatching(/^Isoplan  Alexandra rejected your handover in shop…  Conflict with Kim/), isSeen: true });
  expect(said(49)).toEqual({ words: "Isoplan  Conflict with Kim · Cart rounding ▮▮▯ medium", isSeen: undefined });
  // Beside one this session can take, those elsewhere are named only where there is room for whose they are.
  const both = isoplansWords(session(waiting(handover({ title: "T".repeat(40) }), handover({ id: "h2", from: "Bo", repo: "shop", here: false }))));
  expect(both).toMatch(/^Isoplan  Handover from Sam  1 Take it  2 Remind me later  3 Reject/);
  expect(both).not.toMatch(/Handover from Bo?…/);
});

test("an open list has the footer to itself, a page at a time, and the code to confirm a change is first on it", () => {
  const items = ["This repo (team/app)", "Type a repo…", "team/shop", "team/site", "team/docs", "Back"].map((label) => ({ label, settingChange: null }));
  const screen = { title: "Add a repo to Acme", said: null, detail: [], link: null, field: null, items };
  const list = { screen, page: 0, confirm: null };
  const all = { ...waiting(handover()), said: "Added." };
  expect(isoplansWords(session({ ...all, list }))).toBe("Isoplan  Add a repo to Acme  1. This repo (team/app)  6. Back  0. More (1/3)");
  // What is typed goes to it, so it stays there whatever else is wrong.
  expect(isoplansWords(session({ list, app: "down", hooks: "turned-off" }))).toBe(isoplansWords(session({ list })));
  // Counting on past the last page, it is the first again.
  expect(isoplansWords(session({ list: { ...list, page: 3 } }))).toBe(isoplansWords(session({ list })));
  expect(isoplansWords(session({ list: { ...list, confirm: { question: "Add team/app to Acme?", code: "4831" } } }))).toBe("Isoplan  Type 4831 to confirm, or 0 to leave it:  Add team/app to Acme?");
  expect(isoplansWords(session({ list: { ...list, confirm: { question: "Add team/app to Acme?", code: "4831" } }, hooks: "not-approved" }))).not.toContain("4831");
});

test("an address in a list is a link only where all of it is on the page", () => {
  const link = `https://acme.example/invite/${"x".repeat(150)}`;
  const screen = { title: "Invite link", said: { text: "Send it to them:", link }, detail: [], link: null, field: null, items: [{ label: "Back", settingChange: null }] };
  const pages = [0, 1, 2, 3].map((page) => draw(session({ list: { screen, page, confirm: null } })));
  for (const page of pages) for (const [, href] of marksOf(page).links) expect(href).toBe(link);
  const short = draw(session({ list: { screen: { ...screen, said: { text: "Send it to them:", link: "https://acme.example/i/1" } }, page: 0, confirm: null } }));
  expect(marksOf(short).links).toEqual([["https://acme.example/i/1", "https://acme.example/i/1"]]);
});

test("a conflict says whose work, on what and how much, in words as well as in the severity's colour", () => {
  const conflict = { title: "Cart rounding", severity: "medium", summary: "Kept both roundings.", with: "Sam", file: "cart.ts" } as const;
  const thread = session({ conflict });
  expect(isoplansWords(thread)).toBe("Isoplan  Conflict with Sam · Cart rounding ▮▮▯ medium  Kept both roundings.");
  expect(marksOf(draw(thread)).colours).toContainEqual(["▮▮▯ medium", "#d97706"]);
  personHasRead(thread.shown);
  expect(isoplansWords(thread)).toBe("Isoplan  Acme ✓");
});

test("a rejection goes with the person's next prompt, but not before it was on the screen", () => {
  const thread = session({ rejected: [{ id: "h1", by: "Kim", repo: "app", reason: "Not mine" }] });
  personHasRead(thread.shown);
  expect(isoplansWords(thread)).toBe('Isoplan  Kim rejected your handover in app: "Not mine"');
  personHasRead(thread.shown);
  expect(isoplansWords(thread)).toBe("Isoplan  Acme ✓");
});

test("what other people wrote neither breaks the footer nor takes all of it", () => {
  const long = "\u202eevil\n\u001b[31m" + "word ".repeat(400);
  const states: Partial<Shown>[] = [
    waiting(handover({ from: long, title: long, repo: long }), handover({ from: long, title: long, repo: long, here: false })),
    { rejected: [{ id: "h", by: long, repo: long, reason: long }] },
    { conflict: { title: long, severity: "high", summary: long, with: long, file: long } },
    { offices: new Map([[OFFICE, status("connected", { label: long })]]), said: long, doing: null },
    { hooks: "not-approved", ...waiting(handover({ from: long })) },
  ];
  for (const shown of states) {
    const tree = draw(session(shown, { name: long, workspace: { cwd: `/${long}` } }));
    expect(whyNotSendable(tree)).toBeNull();
    expect(JSON.stringify(tree)).not.toMatch(/\u202e|\\u001b|\\n/);
    expect(wordsOf(tree)).toContain("GPT-6 Sol medium");
  }
  expect(isoplansWords(session(states[1])).length).toBeLessThan(110);
});

test("every state of a session, whatever else it is in, is a drawing Codex takes", () => {
  const some: Partial<Shown>[] = [{}, waiting(handover()), { said: "Done." }, { isFirst: true, hasNewerPlugin: true }, { rejected: [{ id: "h", by: "Kim", repo: "app" }] }];
  for (const a of some) for (const b of some) for (const app of ["connecting", "up", "down", "held-off", "not-installed", "too-old", "too-old-in-claude-code", "elsewhere"] as const) for (const hooks of ["unknown", "missing", "not-approved", "partly-approved", "turned-off", "approved"] as const) expect(whyNotSendable(draw(session({ ...a, ...b, app, hooks })))).toBeNull();
  const thread = session();
  thread.shown = nothingShown();
  expect(whyNotSendable(draw(thread))).toBeNull();
});
