// An Isoplan app that starts again in the middle of a conflict (isoplan-app#490): what it kept on its own computer
// is enough to go on, for as long as the conflict is open; what the agent said still goes; and without what
// was kept, the agent has the note that two changes to a file always gave.

import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import type { KeptConflict } from "./kept-conflicts.js";
import { kimAndSam, until, type Session } from "./two-sessions.js";

vi.setConfig({ testTimeout: 60_000 });

const proposal = { outcome: "propose", file: "src/cart.ts", title: "Cart total", severity: "medium", summary: "The discount comes off before the rounding.", why: "Yours rounds; I kept that, and the discount." };
const agree = { outcome: "agree", file: "src/cart.ts" };
const note = (s: Session) => s.lines.some((l) => l.type === "conflict-note");
const notice = (s: Session) => s.lines.some((l) => l.type === "conflict-notice");
const today = (s: Session) => s.lines.filter((l) => l.type === "conflict");
const quiet = () => new Promise((resolve) => setTimeout(resolve, 300));

/** The files a session's computer keeps of its conflicts, by their text. */
const keptBy = ({ keptIn }: Session) => (fs.existsSync(keptIn) ? fs.readdirSync(keptIn).map((name) => fs.readFileSync(path.join(keptIn, name), "utf8")) : []);
const kept = (s: Session) => keptBy(s).map((text) => JSON.parse(text) as KeptConflict);
const losesWhatItKept = ({ keptIn }: Session) => fs.rmSync(keptIn, { recursive: true });

/** Kim's agent has been given the lines that clash with Sam's, and put its own in their place. */
async function touching() {
  const all = await kimAndSam();
  await all.sam.edited("line 5\n", "sam's 5\n");
  await all.kim.edited("line 5\n", "kim's 5\n");
  const id = all.office.opens(all.kim, all.sam);
  await until(() => note(all.kim), "the conflict's note");
  await all.kim.given();
  all.kim.clone.change("kim's 5\n", "both 5\n");
  return { ...all, id };
}

test("both computers keep the key while the conflict is open, and nothing that was said; neither has it once both people have read how it ended", async () => {
  const { office, kim, sam, id } = await touching();
  const exchange = kept(kim)[0]!.exchanges;
  expect(exchange).toHaveLength(1);
  expect([kept(kim), kept(sam)].map((all) => all.map((one) => [one.id, one.session, one.waitHours, one.exchanges]))).toEqual([[[id, kim.session, 4, exchange]], [[id, sam.session, 4, exchange]]]);
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  sam.clone.change("sam's 5\n", "both 5\n");
  await sam.says(agree);
  await until(() => notice(kim) && notice(sam), "both lines");
  // Not shown yet: the app that starts again now has to be able to open the words.
  expect([kept(kim).length, kept(sam).length]).toEqual([1, 1]);
  for (const text of [...keptBy(kim), ...keptBy(sam)]) for (const word of ["5\\n", "Cart total", "discount", "cart.ts"]) expect(text).not.toContain(word);
  for (const s of [kim, sam]) await s.read();
  await until(() => kept(kim).length + kept(sam).length === 0, "the keys to go");
  // The office never had it, and no log has either.
  const { name, secret } = exchange[0]!;
  expect(JSON.stringify([office.got, office.sent])).toContain(name);
  expect(JSON.stringify([office.got, office.sent, kim.log, sam.log])).not.toContain(secret);
});

test("git merges the two after all: nothing is kept", async () => {
  const { office, kim, sam } = await touching();
  expect(kept(kim)).toHaveLength(1);
  await sam.edited("sam's 5\n", "line 5\n");
  await sam.edited("line 15\n", "sam's 15\n");
  office.note(kim);
  await until(() => note(kim), "the last note");
  await until(() => !kept(kim).length, "the key to go");
});

test("the side that answered starts again before anything is proposed: it opens the proposal", async () => {
  const { office, kim, sam } = await touching();
  await sam.restarts();
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  expect((await sam.given())[0]).toContain("sam's 5\n=======\nboth 5\n");
  sam.clone.change("sam's 5\n", "both 5\n");
  expect((await sam.says(agree)).text).toMatch(/^Agreed/);
  await until(() => office.state === "resolved", "the end of it");
});

test("both start again after each step, and it is resolved all the same", async () => {
  const { office, kim, sam } = await touching();
  const bothRestart = async () => {
    for (const s of [kim, sam]) {
      await s.restarts();
      if (office.state !== "touches" && office.state !== "comparing") office.tellAgain(s);
    }
    await quiet();
  };
  await sam.restarts();
  await kim.says({ ...proposal, summary: "First." });
  await until(() => note(sam), "the proposal");
  await sam.given();
  await bothRestart();
  sam.clone.change("sam's 5\n", "second 5\n");
  expect((await sam.says({ ...proposal, why: "Rather this." })).text).toMatch(/^Proposed to Kim's agent/);
  await until(() => note(kim), "the answer");
  expect((await kim.given())[0]).toContain("both 5\n=======\nsecond 5\n");
  await bothRestart();
  kim.clone.change("both 5\n", "second 5\n");
  expect((await kim.says(agree)).text).toMatch(/^Agreed/);
  await until(() => notice(kim) && notice(sam), "both lines");
  await bothRestart();
  expect(office.state).toBe("resolved");
  expect((await kim.read())[0]).toMatch(/^Conflict resolved with Sam's agent · Cart total/);
});

test("the side that answers starts again between its key and its answer: the other begins once more, with another", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "sam's 5\n");
  await kim.edited("line 5\n", "kim's 5\n");
  let restarted: Promise<void> | undefined;
  office.changes = ({ to, ...message }) => {
    // Kim's numbers come to an app that has forgotten its half.
    if (to === sam.session && message.type === "conflict-check" && message.numbers && !restarted) {
      restarted = sam.restarts().then(() => sam.took!(message));
    }
    return message;
  };
  office.opens(kim, sam);
  await until(() => note(kim), "the note");
  await restarted;
  expect((await kim.given())[0]).toContain("kim's 5\n=======\nsam's 5\n");
  const keys = office.got.flatMap((m) => (m.type === "conflict-checked" && m.result === "key" ? [m.publicKey] : []));
  expect(new Set(keys).size).toBe(3);
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
});

test.each([
  ["a proposal", proposal, "proposed"],
  ["a 'leave it to the people'", { outcome: "leave-to-people", file: "src/cart.ts", title: "Cart total", summary: "One rounds up, the other down.", why: "Both are asked for." }, "for-people"],
])("%s, said while the office couldn't be reached, is sent though the app has started again since", async (_what, said, state) => {
  const { office, kim, sam } = await touching();
  kim.took = null;
  void kim.says(said);
  await until(() => kept(kim)[0]?.unsent, "what waits to be sent");
  // As it is sent: sealed.
  for (const word of ["Cart total", "both 5", "rounds"]) expect(keptBy(kim).join()).not.toContain(word);
  await kim.restarts();
  await until(() => office.state === state, "it to arrive");
  await until(() => note(sam), "the other side to hear of it");
  await until(() => !kept(kim)[0]?.unsent, "it to be let go of");
  expect(office.got.filter((m) => m.type === "conflict-outcome")).toHaveLength(1);
  if (state === "for-people") {
    await until(() => notice(kim) && notice(sam), "both lines");
    expect(await kim.read()).toEqual(["Conflict with Sam · Cart total · high severity: talk to Sam about it. | One rounds up, the other down."]);
    return;
  }
  // And its app goes on from there.
  expect((await sam.given())[0]).toContain("sam's 5\n=======\nboth 5\n");
  sam.clone.change("sam's 5\n", "both 5\n");
  await sam.says(agree);
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(await kim.read()).toEqual([expect.stringMatching(/^Conflict resolved with Sam's agent/)]);
});

test("one that waits for an office that stays away through several restarts: the agent is told so when it says more, and it goes once", async () => {
  const { office, kim, sam } = await touching();
  const away = office.sendOf(kim);
  kim.took = null;
  void kim.says(proposal);
  await until(() => kept(kim)[0]?.unsent, "what waits to be sent");
  let isAway = true;
  const { sendOf } = office;
  office.sendOf = (side) => (side === kim ? (message) => !isAway && away(message) : sendOf.call(office, side));
  for (let n = 0; n < 2; n++) await kim.restarts();
  expect(kim.app.openFiles(kim.session)).toEqual([{ path: kim.clone.file, with: "Sam" }]);
  expect(await kim.says(proposal)).toMatchObject({ failed: true, text: expect.stringMatching(/^Nothing was sent: what you said about src\/cart\.ts before is still to be sent/) });
  isAway = false;
  kim.of.connected(office.server, office.sendOf(kim));
  await until(() => note(sam), "the proposal");
  expect(new Set(office.got.flatMap((m) => (m.type === "conflict-outcome" ? [m.key] : []))).size).toBe(1);
  expect(office.state).toBe("proposed");
});

test("a window closed before what its agent said could be sent, and opened again: it goes then", async () => {
  const { office, kim, sam } = await touching();
  kim.took = null;
  void kim.says(proposal);
  await until(() => kept(kim)[0]?.unsent, "what waits to be sent");
  kim.closes();
  kim.opensAgain();
  kim.of.connected(office.server, office.sendOf(kim));
  await until(() => note(sam), "the proposal");
  expect(office.state).toBe("proposed");
});

test("the office has forgotten the conflict by the time it hears what was said: the agent is told, and nothing is kept", async () => {
  const { office, kim } = await touching();
  kim.took = null;
  void kim.says(proposal);
  await until(() => kept(kim)[0]?.unsent, "what waits to be sent");
  office.restarts();
  await kim.restarts();
  await until(() => note(kim), "a note of it");
  expect((await kim.given())[0]).toMatch(/^Isoplan: what you said about the conflict in src\/cart\.ts wasn't taken\. /);
  expect(kim.app.openFiles(kim.session)).toEqual([]);
  await until(() => !kept(kim).length, "all of it to go");
});

test("without the key a proposal can't be opened: the agent has the note it always had, once, and settles it by itself", async () => {
  const { office, kim, sam } = await touching();
  losesWhatItKept(sam);
  await sam.restarts();
  await kim.says(proposal);
  await until(() => today(sam).length, "today's note");
  expect(today(sam)).toEqual([expect.objectContaining({ agent: sam.agent, text: expect.stringMatching(/^Possible conflict: src\/cart\.ts was also changed by Kim's agent, [^]*\nCheck that your change and theirs fit together before going on\.$/) })]);
  await until(() => office.shown(sam), "the ack");
  office.tellAgain(sam);
  await quiet();
  expect([today(sam).length, note(sam), notice(sam)]).toEqual([1, false, false]);
  // The agent reports it as it always did.
  expect(sam.app.openFiles(sam.session)).toEqual([]);
  expect(await sam.says(agree)).toMatchObject({ failed: true, text: expect.stringMatching(/conflict_resolved/) });
  // In the end the people read of it, though not what was said.
  office.givesUp();
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(await sam.read()).toEqual([expect.stringMatching(/^Conflict with Kim · src\/cart\.ts · /)]);
});

test("the same for the side whose lines were agreed to while its app was gone", async () => {
  const { kim, sam } = await touching();
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  sam.clone.change("sam's 5\n", "both 5\n");
  losesWhatItKept(kim);
  await kim.restarts({ officeFirst: true, meanwhile: () => sam.says(agree) });
  await until(() => today(kim).length, "today's note");
  expect(kim.app.openFiles(kim.session)).toEqual([]);
  expect(kim.log.join()).toContain("what was said can't be opened here");
});
