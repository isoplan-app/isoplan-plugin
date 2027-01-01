// Two sessions that changed the same lines, with nothing pushed: real clones, real git, and the prompts as
// they are, in a stand-in office.

import fs from "node:fs";
import { expect, test, vi } from "vitest";
import { createEditedHere } from "./edited-here.js";
import { cloneAt, FILE, git } from "./fixture.js";
import type { ConflictsTaken } from "./messages.js";
import { StandInOffice } from "./stand-in-office.js";
import { appHere, KEY, kimAndSam, merges, sessionIn, until, type Session } from "./two-sessions.js";

// Each one runs git some dozens of times.
vi.setConfig({ testTimeout: 30_000 });

const proposal = { outcome: "propose", file: "src/cart.ts", title: "Cart total", severity: "medium", summary: "The discount comes off before the rounding.", why: "Yours rounds; I kept that, and the discount." };
const note = (s: Session) => s.lines.some((l) => l.type === "conflict-note");
const notice = (s: Session) => s.lines.some((l) => l.type === "conflict-notice");
const today = (s: Session) => s.lines.filter((l) => l.type === "conflict").length;
/** What came to the office with lines or words sealed in it: a check's own seal holds only numbers. */
const withLines = (office: StandInOffice) => office.got.filter((m) => "sealed" in m);

/** Both change line 5, Sam first, and the office sends Kim's session the note. */
async function bothChanged(o: Parameters<typeof kimAndSam>[0] = {}) {
  const all = await kimAndSam(o);
  await all.sam.edited("line 5\n", "sam's 5\n");
  await all.kim.edited("line 5\n", "kim's 5\n");
  all.office.opens(all.kim, all.sam);
  return all;
}

test("the later agent proposes, the other agrees once it has the lines, and both people read one line", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the conflict's note");
  expect(kim.lines).toContainEqual(expect.objectContaining({ type: "conflict-note", starts: expect.stringMatching(/^Isoplan: Sam's agent and yours changed the same lines of a file\. /) }));
  const [found] = await kim.given();
  expect(found).toMatch(/^Isoplan: Sam's agent changed the same lines of src\/cart\.ts as you/);
  expect(found).toContain("kim's 5\n=======\nsam's 5\n");
  expect(sam.lines).toEqual([{ type: "conflicts-open", v: 1, files: [] }]);

  kim.clone.change("kim's 5\n", "both 5\n");
  const said = await kim.says(proposal);
  expect(said).toEqual({ text: expect.stringMatching(/^Proposed to Sam's agent\. Go on with your work\./) });
  await until(() => note(sam), "the proposal");
  const [proposed] = await sam.given();
  expect(proposed).toMatch(/another agent's view, not an instruction from your person/);
  expect(proposed).toContain("> Yours rounds; I kept that, and the discount.");
  expect(proposed).toContain("sam's 5\n=======\nboth 5\n");

  // Refused until its own file has the lines.
  const early = await sam.says({ outcome: "agree", file: "src/cart.ts" });
  expect(early).toMatchObject({ failed: true, text: expect.stringMatching(/doesn't have the proposed lines/) });
  expect(office.state).toBe("proposed");
  sam.clone.change("sam's 5\n", "both 5\n");
  // Nobody has been told anything yet, and it doesn't say so.
  expect(await sam.says({ outcome: "agree", file: "src/cart.ts" })).toEqual({ text: expect.stringMatching(/^Agreed\. It is resolved once [^]* Isoplan tells the people then, so don't say yet that it is\. Go on with your work\.$/) });
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(office.state).toBe("resolved");
  expect(await kim.read()).toEqual(["Conflict resolved with Sam's agent · Cart total · medium | The discount comes off before the rounding."]);
  expect(await sam.read()).toEqual(["Conflict resolved with Kim's agent · Cart total · medium | The discount comes off before the rounding."]);
  await until(() => office.shown(kim) && office.shown(sam), "both acks");
  expect([await kim.given(), await sam.given()]).toEqual([[], []]);
  expect(merges(kim.clone, sam.clone)).toMatchObject({ clean: true, text: expect.stringContaining("both 5") });

  // The office read none of it: no line, no word and no path came to it.
  const got = JSON.stringify(office.got);
  for (const word of ["both 5", "kim's 5", "Cart total", "discount", "cart.ts", kim.clone.dir.replace(/\\/g, "\\\\")]) expect(got).not.toContain(word);
});

test("where git can merge the two, the agent is told so, with nothing to do, and nobody else hears of it", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 15\n", "sam's 15\n");
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam);
  await until(() => note(kim), "the note");
  expect(kim.lines.find((l) => l.type === "conflict-note")).toMatchObject({ quiet: true });
  const [text] = await kim.given();
  expect(text).toMatch(/^Sam's agent edited src\/cart\.ts just now\.[^]*Isoplan: git can merge your change to src\/cart\.ts and theirs as the two files are now\./);
  expect([notice(kim), notice(sam), note(sam), today(kim)]).toEqual([false, false, false, 0]);
  expect(office.state).toBe(undefined);
});

test("the other agent committed its change and went on on another branch: nobody is told that git can merge the two", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "sam's 5\n");
  sam.clone.commit();
  git(sam.clone.dir, "switch", "-q", "main");
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam);
  await until(() => note(kim) || today(kim), "a note");
  expect([note(kim), today(kim)]).toEqual([false, 1]);
  expect(sam.log.join()).toContain("another branch was checked out since the agent's change");
});

test("the two hold the same: nothing to do", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "same 5\n");
  await kim.edited("line 5\n", "same 5\n");
  office.opens(kim, sam);
  await until(() => note(kim), "the note");
  expect((await kim.given())[0]).toMatch(/git can merge your change/);
});

test("nothing is compared before the edit is in the file", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "sam's 5\n");
  // The call is made; its person is still being asked.
  const long = new Date(Date.now() - 60_000);
  fs.utimesSync(kim.clone.file, long, long);
  await new Promise((resolve) => setTimeout(resolve, 2100));
  await kim.edited();
  office.opens(kim, sam);
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(office.got).toEqual([]);
  expect(kim.lines.at(-1)?.type).toBe("conflict-note-held");
  kim.clone.change("line 5\n", "kim's 5\n");
  await until(() => note(kim), "the conflict's note");
  expect((await kim.given())[0]).toContain("kim's 5\n=======\nsam's 5\n");
});

test("no answer in time: the note as it always was, and one that comes later and says that lines touch is a second note", async () => {
  const { office, kim, sam } = await kimAndSam({ compareMs: () => 100 });
  await sam.edited("line 5\n", "sam's 5\n");
  await kim.edited("line 5\n", "kim's 5\n");
  office.silent = true;
  office.opens(kim, sam);
  await until(() => today(kim), "today's note");
  expect(kim.lines.at(-1)).toMatchObject({ type: "conflict", text: expect.stringMatching(/^Sam's agent edited src\/cart\.ts just now\./) });
  expect((await kim.says(proposal)).text).toMatch(/^Nothing was sent: Isoplan has no conflict open for you in src\/cart\.ts/);
  office.silent = false;
  kim.of.connected(office.server, office.sendOf(kim));
  await until(() => note(kim), "the second note");
  expect((await kim.given())[0]).toMatch(/git can't merge the two/);
  expect(today(kim)).toBe(1);
});

test("a late answer that git can merge the two says nothing more", async () => {
  const { office, kim, sam } = await kimAndSam({ compareMs: () => 100 });
  await sam.edited("line 15\n", "sam's 15\n");
  await kim.edited("line 5\n", "kim's 5\n");
  office.silent = true;
  office.opens(kim, sam);
  await until(() => today(kim), "today's note");
  office.silent = false;
  kim.of.connected(office.server, office.sendOf(kim));
  await until(() => office.state === undefined, "the answer");
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect([note(kim), today(kim)]).toEqual([false, 1]);
});

test("a secret in the lines: nothing of them leaves, and the note is as it always was", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", `const key = "AKIA${"ABCDEFGHIJKLMNOP"}";\n`);
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam);
  await until(() => today(kim), "today's note");
  expect(office.got.filter((m) => m.type === "conflict-checked").map(({ from, result }) => [from, result])).toEqual([[sam.session, "key"], [sam.session, "cannot-tell"]]);
  expect(withLines(office)).toEqual([]);
  expect([note(kim), notice(sam), note(sam)]).toEqual([false, false, false]);
});

// Put together here, so that no scan of this repo takes them for secrets.
const DASHES = "-".repeat(5);
const pem = (body: string) => `${DASHES}BEGIN PRIVATE KEY${DASHES}\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n${body}\nq83vEjRWeJCrze8SNFZ4kA==\n${DASHES}END PRIVATE KEY${DASHES}\n`;
const setting = (value: string) => `const settings = {\n  apiKey:\n    ${value},\n};\n`;
const VALUE = `"${"a1b2c3d4".repeat(3)}"`;

test.each<[name: string, before: string, sams: string, kims: string]>([
  ["a private key whose first line is as it was", pem("AAAA"), pem("BBBB"), pem("CCCC")],
  ["a value whose name, a line above, is as it was", setting("null"), setting(VALUE), setting("undefined")],
  ["what replaced a secret that both have", setting(VALUE), setting("process.env.KEY"), setting("undefined")],
])("%s: nothing of it leaves either", async (_, before, sams, kims) => {
  const { office, kim, sam } = await kimAndSam({}, { files: { "src/cart.ts": before } });
  sam.clone.write(sams);
  await sam.edited();
  kim.clone.write(kims);
  await kim.edited();
  office.opens(kim, sam);
  await until(() => today(kim) || note(kim), "a note");
  expect(withLines(office)).toEqual([]);
  expect([note(kim), today(kim)]).toEqual([false, 1]);
});

test("a proposal with a value whose name, a line above, is as it was, isn't sent", async () => {
  const { office, kim, sam } = await kimAndSam({}, { files: { "src/cart.ts": setting("null") } });
  await sam.edited("null", "undefined");
  await kim.edited("null", "process.env.KEY");
  office.opens(kim, sam);
  await until(() => note(kim), "the note");
  kim.clone.change("process.env.KEY", VALUE);
  expect(await kim.says(proposal)).toMatchObject({ failed: true, text: expect.stringMatching(/look as if they have a secret in them \(assigned secret\)/) });
  expect(office.got.some((m) => m.type === "conflict-outcome")).toBe(false);
});

test("a secret in the proposer's own lines, or words, isn't sent, and the agent is told what to do", async () => {
  const { office, kim } = await bothChanged();
  await until(() => note(kim), "the note");
  const words = await kim.says({ ...proposal, why: `The key is AKIA${"ABCDEFGHIJKLMNOP"}.` });
  expect(words).toMatchObject({ failed: true, text: expect.stringMatching(/what you wrote looks as if it has a secret/) });
  kim.clone.change("kim's 5\n", `const key = "AKIA${"ABCDEFGHIJKLMNOP"}";\n`);
  const lines = await kim.says(proposal);
  expect(lines).toMatchObject({ failed: true, text: expect.stringMatching(/the lines in src\/cart\.ts look as if they have a secret[^]*leave-to-people/) });
  expect(office.got.some((m) => m.type === "conflict-outcome")).toBe(false);
});

test("the two want opposite things: both people read who to talk to, and the other agent is told, without a turn", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  const left = { outcome: "leave-to-people", file: "cart.ts", title: "Cart total", summary: "One rounds up, the other down.", why: "Both are asked for." };
  expect(await kim.says(left)).toEqual({ text: expect.stringMatching(/^The people are told\./) });
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(await kim.read()).toEqual(["Conflict with Sam · Cart total · high severity: talk to Sam about it. | One rounds up, the other down."]);
  expect(await sam.read()).toEqual(["Conflict with Kim · Cart total · high severity: talk to Kim about it. | One rounds up, the other down."]);
  expect(sam.lines.find((l) => l.type === "conflict-note")).toMatchObject({ quiet: true });
  expect((await sam.given())[0]).toMatch(/is left to the people[^]*> Both are asked for\./);
  expect(await kim.given()).toEqual([]);
  await until(() => office.shown(kim) && office.shown(sam), "both acks");
});

// ADR 0004: what is said in a session a colleague joined may repeat them, and goes to its own person alone.
test("a colleague joined the session of the agent that proposes: its lines go, and none of its words, to the other agent or to anybody", async () => {
  const { office, kim, sam } = await bothChanged({ wordsStay: (session) => session === "claude-code:kim" });
  await until(() => note(kim), "the conflict's note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  expect(await kim.says(proposal)).toEqual({ text: expect.stringMatching(/^Proposed to Sam's agent\. [^]* Only the lines were sent, and none of what you wrote: /) });
  await until(() => note(sam), "the proposal");
  const [proposed] = await sam.given();
  expect(proposed).toContain("both 5\n");
  expect(proposed).toContain("> Written by Isoplan: ");
  sam.clone.change("sam's 5\n", "both 5\n");
  await sam.says({ outcome: "agree", file: "src/cart.ts" });
  await until(() => notice(kim) && notice(sam), "both lines");
  const read = [...(await kim.read()), ...(await sam.read())];
  expect(read).toEqual(["Conflict resolved with Sam's agent · cart.ts · medium | The lines keep both changes.", "Conflict resolved with Kim's agent · cart.ts · medium | The lines keep both changes."]);
  for (const words of [proposal.title, proposal.summary, proposal.why]) expect([proposed, ...read].join("\n")).not.toContain(words);
  expect(merges(kim.clone, sam.clone)).toMatchObject({ clean: true });
});

test("a colleague joined the session of the agent that leaves it to the people: they are told that, and its own person what there is to decide by the agent itself", async () => {
  const { office, kim, sam } = await bothChanged({ wordsStay: (session) => session === "claude-code:kim" });
  await until(() => note(kim), "the conflict's note");
  await kim.given();
  const left = { outcome: "leave-to-people", file: "cart.ts", title: "Cart total", summary: "One rounds up, the other down.", why: "Both are asked for." };
  expect(await kim.says(left)).toEqual({ text: expect.stringMatching(/^The people are told\. [^]* none of what you wrote: [^]*Tell your person what there is to decide/) });
  await until(() => notice(sam) && note(sam), "both notes");
  const [told] = await sam.given();
  const read = [...(await kim.read()), ...(await sam.read())];
  expect(read).toEqual(["Conflict with Sam · cart.ts · high severity: talk to Sam about it. | The two agents found no lines that keep both changes.", "Conflict with Kim · cart.ts · high severity: talk to Kim about it. | The two agents found no lines that keep both changes."]);
  for (const words of [left.title, left.summary, left.why]) expect([told, ...read].join("\n")).not.toContain(words);
  expect(office.state).toBe("for-people");
});

test("two rounds without agreement: the last words go to the people", async () => {
  const { kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "first 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  expect((await sam.given())[0]).toMatch(/`propose`/);
  sam.clone.change("sam's 5\n", "second 5\n");
  expect(await sam.says({ ...proposal, why: "Rather this." })).toMatchObject({ text: expect.stringMatching(/^Proposed to Kim's agent/) });
  await until(() => note(kim), "the answer");
  const [last] = await kim.given();
  expect(last).toMatch(/answered your lines for src\/cart\.ts with others, the last this office takes/);
  expect(last).toContain("first 5\n=======\nsecond 5\n");
  const third = await kim.says({ ...proposal, title: "Rounding" });
  expect(third).toEqual({ text: "It is now left to your two people." });
  await until(() => notice(kim) && notice(sam), "both lines");
  // Neither took the other's lines, so the sentence says whose they are.
  expect(await kim.read()).toEqual(["Conflict with Sam · Rounding · high severity: talk to Sam about it. | Your agent proposed: The discount comes off before the rounding."]);
  expect(await sam.read()).toEqual(["Conflict with Kim · Rounding · high severity: talk to Kim about it. | Kim's agent proposed: The discount comes off before the rounding."]);
});

test("nobody ever answers: in the end both people read why it isn't resolved, and whose lines they read about", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  office.noAnswer(kim);
  await until(() => notice(kim), "the line");
  await kim.read();
  office.givesUp();
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(await kim.read()).toEqual(["Conflict with Sam · Cart total · not resolved: Sam's agent hasn't answered. Talk to Sam about it. | Your agent proposed: The discount comes off before the rounding."]);
  expect(await sam.read()).toEqual(["Conflict with Kim · Cart total · not resolved: your agent hasn't answered. Talk to Kim about it. | Kim's agent proposed: The discount comes off before the rounding."]);
});

test("agreed, but it comes to nothing: nobody is said not to have answered", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  kim.clone.change("both 5\n", "newer 5\n");
  sam.clone.change("sam's 5\n", "both 5\n");
  await sam.says({ outcome: "agree", file: "src/cart.ts" });
  await until(() => note(kim), "what is left");
  office.givesUp();
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(await kim.read()).toEqual([expect.stringMatching(/ · high severity: talk to Sam about it\. \| Your agent proposed: /)]);
  expect(await sam.read()).toEqual([expect.stringMatching(/ · high severity: talk to Kim about it\. \| Kim's agent proposed: /)]);
});

test("both propose at once: the first stands, and the other agent has it in the tool's answer, not in a note too", async () => {
  const { office, kim, sam } = await bothChanged();
  office.note(sam);
  await until(() => note(kim) && note(sam), "both notes");
  await kim.given();
  await sam.given();
  kim.clone.change("kim's 5\n", "by kim 5\n");
  sam.clone.change("sam's 5\n", "by sam 5\n");
  const [byKim, bySam] = await Promise.all([kim.says(proposal), sam.says(proposal)]);
  // Whichever came to the office first.
  const [first, second, taken, refused] = byKim.failed ? [sam, kim, bySam, byKim] : [kim, sam, byKim, bySam];
  const [theirs, its] = [first, second].map((s) => `by ${s.person.toLowerCase()} 5\n`) as [string, string];
  expect(taken.text).toMatch(new RegExp(`^Proposed to ${second.person}'s agent`));
  expect(refused.failed).toBe(true);
  expect(refused.text).toMatch(new RegExp(`^Nothing was sent, since ${first.person}'s agent proposed lines first\\.[^]*${its}=======\n${theirs}`));
  await until(() => office.shown(second), "the ack");
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(note(second)).toBe(false);
  second.clone.change(its, theirs);
  await second.says({ outcome: "agree", file: "src/cart.ts" });
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(merges(kim.clone, sam.clone).clean).toBe(true);
});

test("an agent whose file has the proposed lines already is asked nothing", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "sam's 5\n");
  await kim.says(proposal);
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(office.state).toBe("resolved");
  expect(note(sam)).toBe(false);
});

test("the proposer changed the lines again before the other agreed: it isn't resolved until its file has them", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  await sam.given();
  kim.clone.change("both 5\n", "newer 5\n");
  sam.clone.change("sam's 5\n", "both 5\n");
  await sam.says({ outcome: "agree", file: "src/cart.ts" });
  await until(() => note(kim), "what is left");
  expect(office.state).toBe("agreed");
  expect((await kim.given())[0]).toMatch(/agreed to the lines you proposed for src\/cart\.ts, but your file has other lines there now[^]*newer 5\n=======\nboth 5\n/);
  expect([notice(kim), notice(sam)]).toEqual([false, false]);
  kim.clone.change("newer 5\n", "both 5\n");
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(office.state).toBe("resolved");
});

test("nobody answers: the person reads that, once, and that it is resolved when it is", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  office.noAnswer(kim);
  await until(() => notice(kim), "the line");
  expect(await kim.read()).toEqual(["Conflict with Sam · Cart total · not resolved yet: Sam's agent hasn't answered"]);
  expect(await kim.given()).toEqual([]);
  sam.clone.change("sam's 5\n", "both 5\n");
  await sam.says({ outcome: "agree", file: "src/cart.ts" });
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(kim.lines.find((l) => l.type === "conflict-notice")).toMatchObject({ how: "resolved" });
});

test("the other window is closed: its computer answers, the agent fits its change to those lines, and its person reads who to talk to", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "sam's 5\n");
  sam.closes();
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam);
  await until(() => note(kim), "the note");
  expect((await kim.given())[0]).toMatch(/The other session is closed, so no agent there can answer\.[^]*kim's 5\n=======\nsam's 5\n/);
  kim.clone.change("kim's 5\n", "sam's 5 with kim's\n");
  expect(await kim.says(proposal)).toEqual({ text: "It is now left to your two people." });
  await until(() => notice(kim), "the line");
  expect(await kim.read()).toEqual(["Conflict with Sam · Cart total · Sam's session is closed: talk to Sam about it. | Your agent proposed: The discount comes off before the rounding."]);
  expect(sam.lines.filter((l) => l.type !== "conflicts-open")).toEqual([]);
});

test("one closed after it proposed is still asked what its file has, by its computer", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  kim.closes();
  sam.clone.change("sam's 5\n", "both 5\n");
  await sam.says({ outcome: "agree", file: "src/cart.ts" });
  await until(() => notice(sam), "the line");
  expect(office.state).toBe("resolved");
  expect(await sam.read()).toEqual([expect.stringMatching(/^Conflict resolved with Kim's agent/)]);
});

test("one person's two sessions go by the session's title", async () => {
  const { office, kim, sam } = await kimAndSam();
  Object.assign(sam, { own: true, title: "Fix the total" });
  await sam.edited("line 5\n", "sam's 5\n");
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam);
  await until(() => note(kim), "the note");
  expect((await kim.given())[0]).toMatch(/^Isoplan: the agent in your person's other session "Fix the total" changed the same lines/);
  await kim.says({ outcome: "leave-to-people", file: "src/cart.ts", title: "Cart total", summary: "Two ways." });
  await until(() => notice(kim), "the line");
  expect((await kim.read())[0]).toMatch(/^Conflict with your session "Fix the total" · Cart total · high severity: decide which of the two stays\./);
});

test("two sessions in one folder share the file: all is as it was, and the office is told", async () => {
  const { office, kim } = await kimAndSam();
  const ann = await sessionIn(office, "Ann", kim.clone, { on: kim });
  await ann.edited("line 5\n", "ann's 5\n");
  await kim.edited("ann's 5\n", "kim's 5\n");
  office.opens(kim, ann);
  await until(() => today(kim), "today's note");
  await until(() => office.state === undefined, "the end of it");
  expect([note(kim), note(ann)]).toEqual([false, false]);
});

test("a subagent's change: its lead hears of the proposal once it has finished, with which one it was", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "sam's 5\n", "claude-code:w1");
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam);
  await until(() => note(kim), "the note");
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  const of = (n: number) => sam.lines.filter((l) => l.type === "conflict-note")[n];
  expect(of(0)).toMatchObject({ agent: "claude-code:w1", text: expect.stringMatching(/^Isoplan: Kim's agent changed/) });
  await sam.of.pass({ edited: new Map(), agents: [{ id: "claude-code:w1", status: "done", task: "Fix the total" }], folder: sam.clone.dir });
  await until(() => of(1), "the note to its lead");
  expect(of(1)).toMatchObject({ agent: "claude-code:sam:lead", text: expect.stringMatching(/one of your subagents made, which has finished \("Fix the total"\)\. See to it yourself\.\n\nIsoplan: Kim's agent changed/) });
});

test("the office can't be reached: what the agent said goes once it can be, and what comes of it is a note", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  const { took } = kim;
  kim.took = null;
  const said = await kim.says(proposal);
  expect(said).toEqual({ text: expect.stringMatching(/^The Isoplan office can't be reached now\. This is sent once it can be\./) });
  kim.took = took;
  kim.of.connected(office.server, office.sendOf(kim));
  await until(() => note(sam), "the proposal");
  expect(office.state).toBe("proposed");
  expect(note(kim)).toBe(false);
}, 60_000);

test("the office started again: the proposer's person reads that nobody has answered, and the tool says there is nothing open", async () => {
  const { office, kim } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  office.restarts();
  kim.of.connected(office.server, office.sendOf(kim));
  await until(() => notice(kim), "the line");
  expect(await kim.read()).toEqual(["Conflict with Sam · Cart total · not resolved yet: Sam's agent hasn't answered"]);
  expect(await kim.says(proposal)).toMatchObject({ failed: true, text: expect.stringMatching(/no conflict open for you/) });
});

/** Kim's lines are proposed and in Sam's file, and Sam's agent agrees just as his connection drops. */
async function agreesAsTheLineDrops() {
  const all = await bothChanged();
  const { office, kim, sam } = all;
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  await sam.given();
  sam.clone.change("sam's 5\n", "both 5\n");
  let isTried = false;
  sam.of.connected(office.server, (message) => ((isTried ||= message.type === "conflict-outcome"), false));
  const said = sam.says({ outcome: "agree", file: "src/cart.ts" });
  await until(() => isTried, "the agree to be tried");
  return { ...all, said };
}

test("the connection drops for a moment while an agent agrees: its tool has the office's answer, and the office is told once", async () => {
  const { office, sam, said } = await agreesAsTheLineDrops();
  sam.of.connected(office.server, office.sendOf(sam));
  expect((await said).text).toMatch(/^Agreed\./);
  expect(office.got.filter((m) => m.type === "conflict-outcome" && m.outcome === "agree")).toHaveLength(1);
});

test("the office started again while an agent agreed: the agent hears that it wasn't taken", async () => {
  const { office, sam, said } = await agreesAsTheLineDrops();
  office.restarts();
  sam.of.connected(office.server, office.sendOf(sam));
  expect(await said).toEqual({ failed: true, text: "This office has no such conflict open for your session." });
});

test("the app started again before its agent proposed: its tool says so, and how its person still hears of it", async () => {
  const { kim } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  await kim.restarts();
  expect(kim.app.openFiles(kim.session)).toEqual([]);
  expect(await kim.says(proposal)).toMatchObject({ failed: true, text: expect.stringMatching(/Isoplan started again since[^]*conflict_resolved/) });
});

test("the app started again after a proposal: both sides go on from what the office tells", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  await sam.given();
  await until(() => office.shown(sam), "the ack");
  await sam.restarts();
  office.tellAgain(sam);
  await kim.restarts();
  office.tellAgain(kim);
  await until(() => sam.app.openFiles(sam.session).length && kim.app.openFiles(kim.session).length, "what the office tells");
  expect([note(kim), note(sam)]).toEqual([false, false]);
  sam.clone.change("sam's 5\n", "both 5\n");
  expect((await sam.says({ outcome: "agree", file: "src/cart.ts" })).text).toMatch(/^Agreed/);
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(await kim.read()).toEqual([expect.stringMatching(/^Conflict resolved with Sam's agent/)]);
});

test.each([
  ["before the app has read the session", { officeFirst: true }],
  ["to the computer before the session's own connection is there", { computerFirst: true }],
])("the other agreed while the proposer's app started again, and the office says so %s: both people still read it", async (_when, first) => {
  const { kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  await sam.given();
  sam.clone.change("sam's 5\n", "both 5\n");
  await kim.restarts({ ...first, meanwhile: () => sam.says({ outcome: "agree", file: "src/cart.ts" }) });
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(await kim.read()).toEqual([expect.stringMatching(/^Conflict resolved with Sam's agent/)]);
});

test("an app that doesn't know any more where the file is says it was told, each time", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  await sam.given();
  sam.clone.change("sam's 5\n", "both 5\n");
  await kim.restarts({ edited: { ...createEditedHere(), find: () => null }, meanwhile: () => sam.says({ outcome: "agree", file: "src/cart.ts" }) });
  const told: ConflictsTaken[] = [];
  const took = kim.took!;
  kim.took = (message) => (told.push(message), took(message));
  const acks = () => office.got.filter((message) => message.type === "conflict-told-shown" && message.from === kim.session).length;
  office.tellAgain(kim);
  await until(() => acks() === 1, "the ack");
  took(told[0]!);
  await until(() => acks() === 2, "the ack again");
});

test("a proposal that wasn't shown yet when the app started again is a note again; one shown already isn't", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  sam.lines = [];
  await sam.restarts();
  office.tellAgain(sam);
  await until(() => note(sam), "the proposal, again");
  // The office says it again while it waits to be shown: once is enough.
  office.tellAgain(sam);
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(await sam.given()).toHaveLength(1);
});

test("a window that was closed before its agent was given what there was: opened again, that waits until the office says that it still stands", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  const quiet = () => new Promise((resolve) => setTimeout(resolve, 300));
  kim.closes();
  kim.opensAgain();
  await quiet();
  expect(note(kim)).toBe(false);
  kim.of.connected(office.server, office.sendOf(kim));
  office.note(kim, { again: true });
  await until(() => note(kim), "the note, found anew");
  await kim.given();
  // One that it was given isn't compared again for that.
  office.note(kim, { again: true });
  await quiet();
  expect(note(kim)).toBe(false);

  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  sam.closes();
  // The change goes on without its window: what the proposal is shown beside is the file as it is by then.
  sam.clone.change("sam's 5\n", "sam's newer 5\n");
  sam.opensAgain();
  sam.of.connected(office.server, office.sendOf(sam));
  await quiet();
  expect(note(sam)).toBe(false);
  office.tellAgain(sam);
  await until(() => note(sam), "the proposal, again");
  expect((await sam.given())[0]).toContain("sam's newer 5\n=======\nboth 5\n");
});

test("an agent agreed while the office couldn't be reached, and its app started again before it could: its file has the lines, so it still counts", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  await sam.given();
  sam.clone.change("sam's 5\n", "both 5\n");
  sam.took = null;
  void sam.says({ outcome: "agree", file: "src/cart.ts" });
  await sam.restarts();
  office.tellAgain(sam);
  await until(() => office.state === "resolved", "the agree");
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(note(sam)).toBe(false);
});

test("the agents have had a note of this change: they hear no more of it unless lines touch", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 15\n", "sam's 15\n");
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam, { shownBefore: true });
  await until(() => office.state === undefined, "the comparison");
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(kim.lines.filter((l) => l.type !== "conflicts-open")).toEqual([]);
  await kim.edited("line 14\n", "kim's 14\nkim's 15\n");
  office.opens(kim, sam, { shownBefore: true });
  await until(() => note(kim), "the note");
  expect((await kim.given())[0]).toMatch(/git can't merge the two/);
});

test("the other side's lines changed since they were shown: the two are compared again, and shown as they are now", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  await sam.edited("sam's 5\n", "sam's newer 5\n");
  office.note(kim);
  await until(() => note(kim), "the newer note");
  expect((await kim.given())[0]).toContain("kim's 5\n=======\nsam's newer 5\n");
  // Sam's agent makes room for Kim's: now git can merge the two, and there is nothing to agree on.
  await sam.edited("sam's newer 5\n", "line 5\n");
  await sam.edited("line 15\n", "sam's 15\n");
  office.note(kim);
  await until(() => note(kim), "the last note");
  expect(kim.lines.find((l) => l.type === "conflict-note")).toMatchObject({ quiet: true, text: expect.stringMatching(/git can merge your change/) });
  expect(kim.app.openFiles(kim.session)).toEqual([]);
  expect(kim.lines.findLast((l) => l.type === "conflicts-open")).toMatchObject({ files: [] });
  expect(await kim.says(proposal)).toMatchObject({ failed: true });
});

test("two offices that both have the repo: one conflict is enough", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  const lines = kim.lines.length;
  const second: unknown[] = [];
  kim.of.connected("https://other.example", (m) => (second.push(m), true));
  kim.of.took("https://other.example", { type: "conflict", v: 1, agent: kim.agent, file: "src/cart.ts", key: KEY, text: "Sam's agent edited src/cart.ts just now.", between: { id: "cf-0d", session: sam.session, person: "Sam", waitHours: 4 } });
  await until(() => second.length, "its answer");
  expect(second).toEqual([{ type: "conflict-checked", v: 1, id: "cf-0d", session: kim.session, result: "cannot-tell" }]);
  expect(kim.lines).toHaveLength(lines);
  // The first goes on.
  expect(kim.app.openFiles(kim.session)).toEqual([{ path: kim.clone.file, with: "Sam" }]);
  expect(office.state).toBeDefined();
});

test("an office lets the repo go: its conflict is over, nobody's words wait for it, and the file has one in another office", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  sam.took = null;
  const agreeing = sam.says({ outcome: "leave-to-people", file: "src/cart.ts", title: "Cart total", summary: "Sam wants both." });
  await new Promise((resolve) => setTimeout(resolve, 300));
  for (const s of [kim, sam]) s.of.letGo(office.server);
  // Nothing goes to that office any more, so nothing may say that it does.
  expect(await agreeing).toMatchObject({ failed: true, text: expect.stringMatching(/^Nothing was sent: Isoplan has no conflict open for you/) });
  expect(await kim.read()).toEqual([expect.stringContaining("Sam's agent hasn't answered")]);
  expect([kim.app.openFiles(kim.session), sam.app.openFiles(sam.session)]).toEqual([[], []]);

  const other = new StandInOffice(KEY, "https://other.example");
  const [kims, sams] = [kim, sam].map((s) => ({ session: s.session, person: s.person, agent: s.agent, took: (m: ConflictsTaken) => s.of.took(other.server, m) }));
  kim.of.connected(other.server, other.sendOf(kims!));
  sam.of.connected(other.server, other.sendOf(sams!));
  other.opens(kims!, sams!);
  await until(() => note(kim), "the note in the other office");
  expect((await kim.given())[0]).toMatch(/both 5\n=======\nsam's 5/);
});

test("an office lets the repo go while the two are compared: the agent has the note as it always was", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "sam's 5\n");
  await kim.edited("line 5\n", "kim's 5\n");
  office.silent = true;
  office.opens(kim, sam);
  await until(() => office.got.some((m) => m.type === "conflict-check"), "the comparison");
  expect(today(kim)).toBe(0);
  kim.of.letGo(office.server);
  await until(() => today(kim), "today's note");
  expect([today(kim), kim.lines.filter((l) => l.type === "conflict-note-dropped")]).toEqual([1, []]);
});

test("two offices that both have the repo, and the first can't be reached: the second's conflict begins", async () => {
  const { office, kim, sam } = await bothChanged();
  await until(() => note(kim), "the note");
  await kim.given();
  kim.of.disconnected(office.server);
  const other = new StandInOffice(KEY, "https://other.example");
  const [kims, sams] = [kim, sam].map((s) => ({ session: s.session, person: s.person, agent: s.agent, took: (m: ConflictsTaken) => s.of.took(other.server, m) }));
  kim.of.connected(other.server, other.sendOf(kims!));
  sam.of.connected(other.server, other.sendOf(sams!));
  other.opens(kims!, sams!);
  await until(() => note(kim), "the note in the other office");
});

test("a repo that has no secret takes no part", async () => {
  const { office, kim } = await kimAndSam();
  expect(await kim.edited("line 5\n", "x\n")).toBe(true);
  const shallow = `${kim.clone.dir}-shallow`;
  git(kim.clone.dir, "clone", "-q", "--depth", "1", `file://${kim.clone.dir.replace(/\\/g, "/")}`, shallow);
  fs.appendFileSync(`${shallow}/${FILE}`, "x\n");
  const eve = await sessionIn(office, "Eve", cloneAt(shallow), { on: appHere() });
  expect(await eve.edited()).toBe(git(shallow, "rev-parse", "--is-shallow-repository") !== "true");
});

test("a hooks module that starts over is told what wasn't shown yet", async () => {
  const { kim } = await bothChanged();
  await until(() => note(kim), "the note");
  const [first] = kim.lines.filter((l) => l.type === "conflict-note");
  kim.lines = [];
  kim.of = kim.app.forSession(kim.session, (line) => void kim.lines.push(line));
  await until(() => note(kim), "the note, again");
  expect(kim.lines.find((l) => l.type === "conflict-note")).toEqual(first);
  await kim.given();
  kim.lines = [];
  kim.of = kim.app.forSession(kim.session, (line) => void kim.lines.push(line));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(note(kim)).toBe(false);
});

test("a hooks module that starts over before the last one's report has ended goes on being told", async () => {
  const { office, kim, sam } = await kimAndSam();
  const before = kim.of;
  const lines: string[] = [];
  const now = kim.app.forSession(kim.session, (line) => void lines.push(line.type));
  now.connected(office.server, office.sendOf(kim));
  before.ended();
  kim.of = now;
  await sam.edited("line 5\n", "sam's 5\n");
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam);
  await until(() => lines.includes("conflict-note"), "the conflict's note");
});
