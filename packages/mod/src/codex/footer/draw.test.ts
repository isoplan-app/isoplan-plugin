// What a session's footer says in each state: what the person must see or do first, and never a number
// or a code that would do nothing.

import { expect, test, vi } from "vitest";
import type { WaitingHandover } from "../../band/handover-rows.js";
import type { Shown, ShownList } from "../thread/shown.js";
import type { SessionVersions } from "../../update/version-text.js";
import { nothingShown, personHasRead, rejectionsRead } from "../thread/shown.js";
import { draw, isoplansWords, marksOf, OFFICE, session, wordsOf } from "./footer-fixture.js";
import { drawFooter } from "./draw.js";
import { offeredHandover } from "./offered-handover.js";
import { whyNotSendable } from "./sendable.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

vi.stubEnv("CLAUDE_CONFIG_DIR", "");

const handover = (more: Partial<WaitingHandover> = {}): WaitingHandover => ({ id: "h1", title: "Cart rounding", from: "Sam", code: "K4P9-2QXA", repo: "app", here: true, link: "https://acme.example/handover?id=h1", rejectable: true, server: OFFICE, ...more });
const waiting = (...all: WaitingHandover[]): Partial<Shown> => ({ waiting: new Map([[OFFICE, all]]), remindChoices: [{ label: "1 hour" } as never] });
const runs = (more: Partial<SessionVersions> = {}): SessionVersions => ({ active: "1.2.0", installed: null, available: null, isOutdated: false, ...more });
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
    [{ versions: runs() }, "Acme ✓  v1.2.0"],
    [{ versions: runs({ installed: "1.2.0", available: "1.3.0" }) }, "Acme ✓  v1.2.0 (v1.3.0 available)"],
    [{ versions: runs({ installed: "1.3.0" }) }, "Acme ✓  v1.2.0 (v1.3.0 installed, close Codex and open it again to enable it)"],
    // The one to open Codex again for goes before one still to be fetched.
    [{ versions: runs({ installed: "1.3.0", available: "1.4.0" }) }, "Acme ✓  v1.2.0 (v1.3.0 installed, close Codex and open it again to enable it)"],
    // Isoplan's app says that there is a newer one, and not which.
    [{ versions: runs({ isOutdated: true }) }, "Acme ✓  v1.2.0 (newer version installed, close Codex and open it again to enable it)"],
    [{ versions: runs(), offices: new Map() }, "ready  v1.2.0"],
    // What to do is said already.
    [{ versions: runs({ installed: "1.3.0" }), app: "too-old" }, "this session isn't reaching the office: Isoplan on this computer needs updating; close Codex and open it again  v1.2.0"],
    [{ isFirst: true }, "Acme ✓ · hand work over with $isoplan:handover; an admin changes repos and people with $isoplan:settings"],
    [{ offices: new Map([[OFFICE, status("source-not-taken")]]) }, "Acme needs updating before it takes this session"],
    [{ offices: new Map([[OFFICE, status("disconnected", { retryInMs: 4000 })]]) }, "Acme can't be reached; retrying in 4s"],
    [{ offices: new Map([[OFFICE, status("disconnected")]]) }, "Acme can't be reached; trying again"],
    // What to try next waits until the office can be reached.
    [{ isFirst: true, offices: new Map([[OFFICE, status("disconnected")]]) }, "Acme can't be reached; trying again"],
    // An update is to be seen to, and there isn't room for both.
    [{ isFirst: true, versions: runs({ installed: "1.3.0" }) }, "Acme ✓  v1.2.0 (v1.3.0 installed, close Codex and open it again to enable it)"],
  ];
  for (const [shown, said] of says) expect(isoplansWords(session(shown)), JSON.stringify(shown)).toBe(`Isoplan  ${said}`);
});

test("how the session stands with Isoplan is in Isoplan's blue, and what came in from a person isn't", () => {
  const blue = (shown: Partial<Shown>) => marksOf(draw(session(shown))).colours.filter(([, colour]) => colour === "#7aa7f5").map(([words]) => words);
  expect(blue({ versions: runs() })).toEqual(["Isoplan", "Acme ✓", "v1.2.0"]);
  expect(blue({ app: "down" })).toEqual(["Isoplan", "this session isn't reaching the office until the Isoplan app is back; starting it"]);
  expect(blue(waiting(handover()))).toEqual(["Isoplan"]);
  expect(blue({ said: "Done." })).toEqual(["Isoplan"]);
});

test("outside every office the version isn't said either, and it gives way to what the person has to act on", () => {
  const versions = runs({ installed: "1.3.0" });
  expect(isoplansWords(session({ versions, offices: new Map([[OFFICE, status("not-approved")]]) }))).toBe("");
  const words = isoplansWords(session({ ...waiting(handover()), versions }));
  expect(words).toMatch(/^Isoplan  Handover from Sam/);
  expect(words.startsWith(isoplansWords(session(waiting(handover()))))).toBe(true);
});

test("an office that waits for this computer to be paired comes first, with an address that can be opened or copied", () => {
  const url = "https://acme.example/pair?code=ABCD-1234&nonce=0123456789abcdef0123456789";
  const drawn = draw(session({ ...waiting(handover()), offices: new Map([[OFFICE, status("pairing")]]), pairings: new Map([[OFFICE, { type: "pair", server: OFFICE, label: "Acme", url } as never]]) }));
  expect(wordsOf(drawn)).toMatch(/^Isoplan  Acme: Pair this machine: https:\/\/acme\.example\/pair\?code=ABCD-1234&nonce=\w+  Handover from Sam/);
  expect(marksOf(drawn).links[0]).toEqual([url, url]);
});

test("a handover in an office that waits for this computer to be paired says that this comes first, and offers no number", () => {
  const pairings = new Map([[OFFICE, { type: "pair", server: OFFICE, label: "Acme", url: "https://acme.example/pair/k1" } as never]]);
  const thread = session({ ...waiting(handover()), offices: new Map([[OFFICE, status("pairing", { ended: true })]]), pairings });
  expect(offeredHandover(thread)).toBeNull();
  expect(isoplansWords(thread)).toBe("Isoplan  Acme: this computer's pairing has ended. Pair it again: https://acme.example/pair/k1  Handover from Sam: to take it, pair this computer first");
  // The link comes a moment after the office's word.
  pairings.clear();
  expect(isoplansWords(thread)).toBe("Isoplan  Handover from Sam: to take it, pair this computer first  Acme waiting for this machine to be paired");
  // No new session could take it either, so none is sent to one.
  thread.isPrompted = true;
  expect(isoplansWords(thread)).toMatch(/^Isoplan  Handover from Sam: to take it, pair this computer first  Acme/);
  thread.shown.waiting = new Map([[OFFICE, [handover({ here: false, repo: "shop" }), handover({ id: "h2" })]]]);
  expect(isoplansWords(thread)).toMatch(/^Isoplan  2 handovers waiting: to take one, pair this computer first  Acme/);
  // Another office's can be taken all the same.
  const other = "wss://other.example/data-layer";
  thread.shown.waiting.set(other, [handover({ id: "h3", from: "Kim", server: other })]);
  expect(isoplansWords(thread)).toMatch(/^Isoplan  2 handovers waiting: to take one, pair this computer first  Handover from Kim waiting: start a new session in app to take it/);
});

test("a waiting handover is offered with a number for each thing that can be done with it", () => {
  const offered = session(waiting(handover()));
  expect(wordsOf(draw(offered))).toBe("Isoplan  Handover from Sam  1 Take it  2 Remind me later  3 Reject  then Enter  See summary  Cart rounding · app  GPT-6 Sol medium · /work/app");
  expect(isoplansWords(session(waiting(handover({ title: undefined, link: undefined, id: undefined }))))).toBe("Isoplan  Handover from Sam  1 Take it  then Enter  app");
  // An office from before rejecting: 3 is left out, and 2 stays 2.
  expect(isoplansWords(session(waiting(handover({ rejectable: undefined }), handover({ id: "h2", from: "Kim" }))))).toContain("Handover from Sam · 1 of 2  1 Take it  2 Remind me later  then Enter  See summary  Cart rounding · app");
});

test("the page that takes a handover in this session has its link beside the numbers, and the longest name and title an office allows are whole", () => {
  const link = "https://acme.example/handover?id=h1&key=k";
  for (const [from, title] of [["Sam", "Cart rounding"], ["Sam", "Round every line of the cart to pennies."], ["Bartholomew Montgomery Featherstone", "Round every line of the cart to pennies."]] as const) {
    const thread = session(waiting(handover({ from, title, link }), handover({ id: "h2" })));
    expect(marksOf(draw(thread)).links, title).toEqual([["See summary", link]]);
    expect(isoplansWords(thread)).toMatch(new RegExp(`^Isoplan  Handover from ${from} · 1 of 2  1 Take it  2 Remind me later  3 Reject  (?:then Enter  )?See summary  ${title}`));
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
    ["the session was used", session(could, { usage: { context: {}, total: { total_input_tokens: 1 } } }), /^Isoplan  Handover from Sam waiting: Cart rounding · start a new session in app to take it, or type \$isoplan:menu for its summary$/],
    ["it is for another repo", session(waiting(handover({ here: false, repo: "shop" }))), /^Isoplan  Handover from Sam waiting: Cart rounding · start a new session in shop to take it, or type \$isoplan:menu for its summary$/],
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

test("a handover that must be taken elsewhere says how to read about it, once, where that can be typed", () => {
  const elsewhere = (...all: WaitingHandover[]) => waiting(...all.map((one) => ({ ...one, here: false })));
  expect(isoplansWords(session({ ...elsewhere(handover({ title: undefined })), hooks: "unknown" }))).toBe("Isoplan  Handover from Sam waiting: start a new session in app to take it");
  expect(isoplansWords(session(elsewhere(handover(), handover({ id: "h2" }))))).toBe("Isoplan  2 handovers from Sam waiting: start a new session in app to take one, or type $isoplan:menu for their summaries");
  const several = isoplansWords(session(elsewhere(handover(), handover({ id: "h2", from: "Kim" }))));
  expect(several.match(/\$isoplan:menu/g)).toHaveLength(1);
});

test("what the person has to act on keeps its place before a notice does: who it is from and what to do, however narrow the window", () => {
  const conflict = { title: "Cart rounding", severity: "medium", summary: "Kept both roundings.", with: "Kim", file: "cart.ts" } as const;
  const rejection = (reason: string) => [{ id: "h9", by: "Alexandra", repo: "shop", reason }];
  const atWork = { usage: { context: {}, total: { total_input_tokens: 1 } } };
  expect(isoplansWords(session({ ...waiting(handover({ title: "Round every line of the cart to pennies" })), conflict, rejected: rejection("Not mine") }, atWork))).toBe(
    "Isoplan  Handover from Sam waiting: Round every line of the cart to pennies · start a new session in app to take it, or type $isoplan:menu for its summary  Conflict resolved · Cart rounding ▮▮▯ medium",
  );
  // A rejection is cut in its reason and never in who and what: with no room for those it waits, unseen.
  const said = (columns: number) => {
    const thread = session({ conflict, rejected: rejection("I am away this week, so ask Sam to take it instead, who wrote most of it") }, atWork);
    return { words: wordsOf(drawFooter({ size: { rows: 1, columns }, folderInGit: () => null })({ ...thread, snapshot: { ...thread.snapshot!, items: ["none"] } })), isSeen: thread.shown.rejected[0]!.isSeen };
  };
  expect(said(110)).toEqual({ words: expect.stringMatching(/^Isoplan  Alexandra rejected your handover in shop: "I am aw[^…]*…  Conflict resolved · Cart rounding/), isSeen: true });
  expect(said(98)).toEqual({ words: expect.stringMatching(/^Isoplan  Alexandra rejected your handover in shop:…  Conflict resolved · Cart rounding/), isSeen: true });
  expect(said(94)).toEqual({ words: expect.stringMatching(/^Isoplan  Conflict resolved with Kim's agent · Cart rounding ▮▮▯ medium/), isSeen: undefined });
  // Beside one this session can take, those elsewhere are named only where there is room for whose they are.
  const both = isoplansWords(session(waiting(handover({ title: "T".repeat(40) }), handover({ id: "h2", from: "Bo", repo: "shop", here: false }))));
  expect(both).toMatch(/^Isoplan  Handover from Sam  1 Take it  2 Remind me later  3 Reject/);
  expect(both).not.toMatch(/Handover from Bo?…/);
});

const listed = (labels: string[], more: Partial<ShownList["screen"]> = {}, rest: Partial<ShownList> = {}): Partial<Shown> => ({
  list: { screen: { title: "Add a repo to Acme", said: null, detail: [], link: null, field: null, items: labels.map((label) => ({ label, settingChange: null })), ...more }, page: 0, confirm: null, ...rest },
});

test("an open list has the footer to itself, its way out as 0, and the code to confirm a change is first on it", () => {
  const list = listed(["This repo (team/app)", "Type a repo…", "Back"]);
  const all = { ...waiting(handover()), said: "Added." };
  expect(isoplansWords(session({ ...all, ...list }))).toBe("Isoplan  Add a repo to Acme  0. Back  1. This repo (team/app)  2. Type a repo…");
  // What is typed goes to it, so it stays there whatever else is wrong.
  expect(isoplansWords(session({ ...list, app: "down", hooks: "turned-off" }))).toBe(isoplansWords(session(list)));
  const confirm = { question: "Add team/app to Acme?", code: "KTRV" };
  expect(isoplansWords(session({ list: { ...list.list!, confirm } }))).toBe("Isoplan  Type KTRV to confirm, or 0 to go back:  Add team/app to Acme?");
  expect(isoplansWords(session({ list: { ...list.list!, confirm }, hooks: "not-approved" }))).not.toContain("KTRV");
  // Where something is typed, that is there as long as the choices are.
  const howTo = "Type their email in the prompt, then Enter. You confirm it, then get a link to send them.";
  expect(isoplansWords(session(listed(["Back"], { title: "Invite by email", field: { typed: "", text: howTo } })))).toBe(`Isoplan  Invite by email  ${howTo}  0. Back`);
});

test("a long list is shown a page at a time: six people in two pages, each saying which it is and what shows the other", () => {
  const people = ["Invite someone", "ana@team.example · member · new", "bo@team.example · member · new", "Kim · member · joined", "lee@team.example · member · invited", "Sam · admin · joined", "Back"];
  const at = (page: number) => isoplansWords(session(listed(people, { title: "People" }, { page })));
  expect(at(0)).toBe("Isoplan  People  0. Back  page 1 of 2  7. Next\n1. Invite someone  2. ana@team.example · member · new\n3. bo@team.example · member · new  4. Kim · member · joined");
  expect(at(1)).toBe("Isoplan  People  0. Back  page 2 of 2  7. First\n5. lee@team.example · member · invited  6. Sam · admin · joined");
  // Counting on past the last page, it is the first again.
  expect(at(2)).toBe(at(0));
  // Codex's own items are beside its title.
  expect(wordsOf(draw(session(listed(people, { title: "People" }))))).toMatch(/page 1 of 2 {2}7\. Next {2}GPT-6 Sol medium · \/work\/app\n1\. Invite someone/);
});

test("a list's title is cut only where there is no room for it and the choices, and then in its end", () => {
  const actions = ["Take it", "Remind me later", "Reject", "Open summary", "Settings", "Close"];
  const shown = (title: string) => isoplansWords(session(listed(actions, { title })));
  expect(shown("Handover from Kim: Refund button · app")).toBe("Isoplan  Handover from Kim: Refund button · app  0. Close  1. Take it  2. Remind me later  3. Reject  4. Open summary  5. Settings");
  expect(shown(`Handover from Kim: ${"Refund ".repeat(20)}· app`)).toMatch(/^Isoplan {2}Handover from Kim: Refund[^…]*… {2}0\. Close {2}1\. Take it .*5\. Settings$/);
});

test("an address in a list is a link, or isn't there at all", () => {
  const invited = (link: string) => draw(session(listed(["Back"], { title: "Invite link", said: { text: "Send it to them:", link } })));
  const long = invited(`https://acme.example/invite/${"x".repeat(150)}`);
  expect(marksOf(long).links).toEqual([]);
  expect(wordsOf(long)).not.toContain("https:");
  expect(marksOf(invited("https://acme.example/i/1")).links).toEqual([["https://acme.example/i/1", "https://acme.example/i/1"]]);
});

test("a conflict says whose work, on what and how much, in words as well as in the severity's colour", () => {
  const conflict = { title: "Cart rounding", severity: "medium", summary: "Kept both roundings.", with: "Sam", file: "cart.ts" } as const;
  const thread = session({ conflict });
  expect(isoplansWords(thread)).toBe("Isoplan  Conflict resolved with Sam's agent · Cart rounding ▮▮▯ medium  Kept both roundings.");
  expect(marksOf(draw(thread)).colours).toContainEqual(["▮▮▯ medium", "#d97706"]);
  // The longest sentence there can be is whole: it may be what the person has to do.
  const summary = "Sam rounds each line and I round the sum. I kept both of them: please agree with Sam which one of the two you will keep.";
  expect(summary).toHaveLength(120);
  expect(isoplansWords(session({ conflict: { ...conflict, summary } }))).toBe(`Isoplan  Conflict resolved with Sam's agent · Cart rounding ▮▮▯ medium  ${summary}`);
  personHasRead(thread.shown);
  expect(isoplansWords(thread)).toBe("Isoplan  Acme ✓");
});

test("a rejection goes with the person's next prompt, but not before it was on the screen", () => {
  const thread = session({ rejected: [{ id: "h1", by: "Kim", repo: "app", reason: "Not mine" }] });
  rejectionsRead(thread.shown);
  expect(isoplansWords(thread)).toBe('Isoplan  Kim rejected your handover in app: "Not mine"');
  rejectionsRead(thread.shown);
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
    if (!shown.said) expect(isoplansWords(session(shown)).length).toBeLessThan(500);
  }
});

test("every state of a session, whatever else it is in, is a drawing Codex takes", () => {
  const some: Partial<Shown>[] = [{}, waiting(handover()), { said: "Done." }, { isFirst: true, versions: runs({ installed: "1.3.0" }) }, { rejected: [{ id: "h", by: "Kim", repo: "app" }] }];
  for (const a of some) for (const b of some) for (const app of ["connecting", "up", "down", "held-off", "not-installed", "too-old", "too-old-in-claude-code", "elsewhere"] as const) for (const hooks of ["unknown", "missing", "not-approved", "partly-approved", "turned-off", "approved"] as const) expect(whyNotSendable(draw(session({ ...a, ...b, app, hooks })))).toBeNull();
  const thread = session();
  thread.shown = nothingShown();
  expect(whyNotSendable(draw(thread))).toBeNull();
});
