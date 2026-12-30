// An office passes on everything that two computers say of a conflict (isoplan-app#490). What it can make of that:
// one that keeps every message and later has a clone of the repo, one that puts its own public keys in place
// of theirs, one that passes on what is from another comparison, and whoever else has a clone.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { createComparisonKey, keyProof } from "./comparison-key.js";
import { CART, cloneAt, comparisons, git, type Clone } from "./fixture.js";
import { linesHash, secretInExchange, versionHash, versionSecret } from "./hashes.js";
import type { KeptConflict } from "./kept-conflicts.js";
import type { ConflictsTaken } from "./messages.js";
import { open, openNumbers } from "./seal.js";
import { appHere, kimAndSam, sessionIn, until, type Session } from "./two-sessions.js";
import type { StandInOffice } from "./stand-in-office.js";

vi.setConfig({ testTimeout: 60_000 });

const proposal = { outcome: "propose", file: "src/cart.ts", title: "Cart total", severity: "medium", summary: "The discount comes off before the rounding.", why: "Yours rounds; I kept that, and the discount." };
const agree = { outcome: "agree", file: "src/cart.ts" };
const note = (s: Session) => s.lines.some((l) => l.type === "conflict-note");
const notice = (s: Session) => s.lines.some((l) => l.type === "conflict-notice");
const today = (s: Session) => s.lines.filter((l) => l.type === "conflict").length;

/** Every sealed text that came through the office, and how it is opened. */
interface Sealed {
  what: "numbers" | "lines" | "propose" | "leave-to-people";
  openedWith(secret: string): unknown;
}
function sealedIn({ got }: StandInOffice): Sealed[] {
  return got.flatMap((m): Sealed[] => {
    const [id, by] = [m.id, "from" in m ? m.from : ""];
    if (m.type === "conflict-check" && m.numbers) return [{ what: "numbers", openedWith: (secret) => openNumbers(m.numbers!.sealed, { id, by }, secret) }];
    if (m.type === "conflict-checked" && m.sealed) return [{ what: "lines", openedWith: (secret) => open(m.sealed!, { id, by, round: 0, what: "lines" }, secret) }];
    if (m.type === "conflict-outcome" && m.sealed) return [{ what: m.outcome as Sealed["what"], openedWith: (secret) => open(m.sealed!, { id, by, round: m.round, what: m.outcome as "propose" | "leave-to-people" }, secret) }];
    return [];
  });
}

/** What somebody can make keys of who has every message, and a clone in which both changes were pushed since. */
async function secretsKnownTo({ got, sent }: StandInOffice, clone: Clone, andThese: string[] = []): Promise<string[]> {
  const repos = (await comparisons().secretOf(clone.file))!;
  const passedOn = [...JSON.stringify([got, sent]).matchAll(/"((?:[A-Za-z0-9+/]{43}=)|[0-9a-f]{64}|[0-9a-f]{32}|cf-[0-9a-f]+)"/g)].map(([, text]) => text!);
  const inPlaceOfOne = [...new Set(["", repos, ...passedOn, ...andThese])];
  const texts = git(clone.dir, "rev-list", "--objects", "--all", "--", "src/cart.ts").split("\n").filter((line) => line.endsWith("src/cart.ts")).map((line) => `${git(clone.dir, "cat-file", "blob", line.split(" ")[0]!)}\n`);
  const repoSecrets = [repos, ...inPlaceOfOne.map((exchange) => secretInExchange(exchange, repos))];
  return repoSecrets.flatMap((secret) => [secret, ...[...texts, CART].map((text) => versionSecret(secret, text))]);
}

/** Kim's and Sam's agents settle one conflict, from the first comparison to the last. */
async function settled(o: Parameters<typeof kimAndSam>[0] = {}) {
  const all = await kimAndSam(o);
  const { office, kim, sam } = all;
  await sam.edited("line 5\n", "sam's 5\n");
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam);
  await until(() => note(kim), "the conflict's note");
  await kim.given();
  kim.clone.change("kim's 5\n", "both 5\n");
  await kim.says(proposal);
  await until(() => note(sam), "the proposal");
  await sam.given();
  sam.clone.change("sam's 5\n", "both 5\n");
  await sam.says(agree);
  await until(() => notice(kim) && notice(sam), "both lines");
  return all;
}

test("one that keeps every message, and later has a clone with all of it pushed, opens nothing and can't try a line", async () => {
  const { office, kim, sam } = await settled();
  for (const s of [kim, sam]) s.clone.commit();
  git(sam.clone.dir, "fetch", "-q", kim.clone.dir, "+HEAD:refs/kims");
  const known = await secretsKnownTo(office, sam.clone);
  const sealed = sealedIn(office);
  expect(known.length).toBeGreaterThan(50);
  for (const one of sealed) for (const secret of known) expect(one.openedWith(secret)).toBeNull();
  // What Kim's computer keeps until Kim has read how it ended does open them; but not the last numbers, whose secret no disk ever had.
  const [name] = fs.readdirSync(kim.keptIn);
  const { exchanges } = JSON.parse(fs.readFileSync(path.join(kim.keptIn, name!), "utf8")) as KeptConflict;
  const kims = await secretsKnownTo(office, sam.clone, exchanges.map(({ secret }) => secret));
  expect(sealed.map((one) => [one.what, kims.some((secret) => one.openedWith(secret))])).toEqual([["numbers", true], ["lines", true], ["propose", true], ["numbers", false]]);

  // The lines are in its clone by now. No hash it was given is theirs, so none tells it who had which line, or when.
  const said = JSON.stringify([office.got, office.sent]);
  for (const secret of known) {
    const version = versionHash(secret, git(sam.clone.dir, "rev-list", "--objects", "--all", "--", "src/cart.ts").split("\n").findLast((line) => line.endsWith("src/cart.ts"))!.split(" ")[0]!);
    for (const lines of ["both 5\n", "kim's 5\n", "sam's 5\n"]) expect(said).not.toContain(linesHash(secret, { version, places: [{ from: 5, count: 1, lines }] }));
    expect(said).not.toContain(version);
  }
});

test("a third agent that edits the file afterwards has another conflict, with a key of its own, and can't open what the two said", async () => {
  const { office, kim, sam } = await settled();
  const [between] = office.got.flatMap((m) => (m.type === "conflict-outcome" && m.exchange ? [m] : []));
  const lees = await sessionIn(office, "Lee", sam.clone, { on: appHere() });
  await lees.edited("both 5\n", "lee's 5\n");
  office.opens(lees, kim);
  await until(() => note(lees) || today(lees), "Lee's note");
  // Another conflict, with a key of its own.
  const exchanges = office.got.flatMap((m) => (m.type === "conflict-checked" && m.result === "key" ? [m.publicKey] : []));
  expect(new Set(exchanges).size).toBe(exchanges.length);
  // An office that mixes the two up gives Lee's app what Kim's agent proposed to Sam's.
  const told = office.sent.find((m): m is Extract<ConflictsTaken, { type: "conflict-told" }> & { to: string } => m.type === "conflict-told" && m.conflict.state === "proposed")!;
  lees.lines = [];
  lees.took!({ type: "conflict-told", v: 1, conflict: { ...told.conflict, session: lees.session, agent: lees.agent } });
  await until(() => lees.log.some((line) => line.includes("can't be opened here")), "that it can't");
  expect(JSON.stringify(lees.lines)).not.toMatch(/both 5|discount/);
  expect(between!.exchange).toBe(told.conflict.said.exchange);
});

test("one that puts its own public keys in place of theirs, without the repo: nothing of either file leaves, and the note is as it always was", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "sam's 5\n");
  await kim.edited("line 5\n", "kim's 5\n");
  // All it can prove a key with is what it knows: here, the file's key and the first commit's SHA.
  const guess = createHash("sha256").update(git(kim.clone.dir, "rev-list", "--max-parents=0", "HEAD")).digest("hex");
  office.changes = ({ to: _, ...message }) => {
    const { publicKey } = createComparisonKey();
    if (message.type === "conflict-checked" && message.result === "key") return { ...message, publicKey, proof: keyProof(guess, { id: message.id, by: message.session, publicKey, answers: message.answers! }) };
    return message;
  };
  office.opens(kim, sam);
  await until(() => today(kim), "today's note");
  expect(sealedIn(office)).toEqual([]);
  expect(kim.log.join()).toContain("the other side's key doesn't come from a clone of this repo");

  // And the other way round, to the side that answers. With its proof left as it was, or made anew.
  for (const proved of [true, false]) {
    let kims = "";
    office.changes = ({ to: _, ...message }) => {
      // Kim's app is to take the answer as one to its own check.
      if (message.type === "conflict-checked") return { ...message, answers: kims };
      if (message.type !== "conflict-check") return message;
      kims = message.publicKey;
      const { publicKey } = createComparisonKey();
      return { ...message, publicKey, ...(proved && { proof: keyProof(guess, { id: message.id, by: message.by, publicKey, answers: null }) }) };
    };
    const before = today(kim);
    office.opens(kim, sam);
    await until(() => today(kim) > before, "today's note");
    expect(office.got.at(-1)).toMatchObject({ type: "conflict-checked", result: "cannot-tell" });
  }
  expect(sealedIn(office)).toEqual([]);
  expect([note(kim), note(sam)]).toEqual([false, false]);
});

test("one that passes on what is from an earlier comparison: a key, an answer, or a whole check", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "sam's 5\n");
  await kim.edited("line 5\n", "kim's 5\n");
  const id = office.opens(kim, sam);
  await until(() => note(kim), "the conflict's note");
  await kim.given();
  const earlier = office.sent.filter((m) => m.type === "conflict-checked");
  const [oldKey, oldLines] = earlier.map(({ to: _, ...message }) => message);
  expect([oldKey, oldLines].map((m) => m!.result)).toEqual(["key", "touches"]);

  // The earlier key, as it was: it answers another check. Made to look like the answer to this one, its proof is wrong.
  for (const answers of [false, true]) {
    let now = "";
    office.changes = ({ to: _, ...message }) => {
      if (message.type === "conflict-check") now = message.publicKey;
      return message.type === "conflict-checked" && message.result === "key" ? { ...oldKey!, ...(answers && { answers: now }) } : message;
    };
    const { log } = kim;
    const lines = log.length;
    office.note(kim, { shownBefore: true });
    await until(() => log.length > lines, "that it isn't taken");
    if (answers) expect(log.at(-1)).toContain("doesn't come from a clone of this repo");
    else expect(log.at(-1)).toContain("an answer nothing waits for");
    office.changes = ({ to: _, ...message }) => message;
    if (!answers) {
      // It still waits for its own, and an office that says so has it begin again.
      kim.of.connected(office.server, office.sendOf(kim));
      await until(() => note(kim), "the note");
      await kim.given();
    }
  }

  // The earlier answer, with Sam's lines as they were then, in place of the one to this check.
  await sam.edited("sam's 5\n", "sam's newer 5\n");
  office.opens(kim, sam, { shownBefore: true });
  office.changes = ({ to: _, ...message }) => (message.type === "conflict-checked" && message.result === "touches" ? { ...message, sealed: oldLines!.sealed!, version: oldLines!.version!, exchange: oldLines!.exchange! } : message);
  await until(() => kim.log.some((line) => line.includes("the other side's lines can't be opened here")), "that they aren't taken");
  expect(note(kim)).toBe(false);

  // The whole of an earlier check, once more: only Kim's computer could open the answer.
  office.changes = ({ to: _, ...message }) => message;
  const [, oldCheck] = office.sent.filter((m) => m.type === "conflict-check" && m.id === id);
  const before = office.got.length;
  const { to: _, ...check } = oldCheck!;
  sam.took!(check);
  await until(() => office.got.length > before, "Sam's answer");
  const [answer] = office.got.slice(before);
  expect(JSON.stringify(answer)).not.toContain("5\\n");
  for (const secret of await secretsKnownTo(office, sam.clone)) for (const one of sealedIn(office)) expect(one.openedWith(secret)).toBeNull();
});

test("both ask at once: two exchanges, and each side opens what the other says in either", async () => {
  const { office, kim, sam } = await kimAndSam();
  await sam.edited("line 5\n", "sam's 5\n");
  await kim.edited("line 5\n", "kim's 5\n");
  office.opens(kim, sam);
  office.note(sam);
  await until(() => note(kim) && note(sam), "both notes");
  await kim.given();
  await sam.given();
  const exchanges = office.got.flatMap((m) => (m.type === "conflict-checked" && m.result === "key" ? [m.publicKey] : []));
  expect(new Set(exchanges).size).toBe(2);
  // Sam's agent first, in the exchange that Sam's app began.
  sam.clone.change("sam's 5\n", "sam's lines 5\n");
  expect((await sam.says(proposal)).text).toMatch(/^Proposed to Kim's agent/);
  await until(() => note(kim), "Sam's proposal");
  expect((await kim.given())[0]).toContain("kim's 5\n=======\nsam's lines 5\n");
  kim.clone.change("kim's 5\n", "sam's lines 5\n");
  await kim.says(agree);
  await until(() => notice(kim) && notice(sam), "both lines");
  expect(office.state).toBe("resolved");
});

test("one person's two sessions on one computer agree through the same app, each with its own half", async () => {
  const on = appHere();
  const { office, kim } = await kimAndSam();
  const first = await sessionIn(office, "First", kim.clone, { on });
  git(kim.clone.dir, "worktree", "add", "-q", "-b", "second", `${kim.clone.dir}-second`);
  const second = await sessionIn(office, "Second", cloneAt(`${kim.clone.dir}-second`), { on });
  await second.edited("line 5\n", "second's 5\n");
  await first.edited("line 5\n", "first's 5\n");
  office.opens(first, second);
  await until(() => note(first), "the note");
  await first.given();
  first.clone.change("first's 5\n", "both 5\n");
  await first.says(proposal);
  await until(() => note(second), "the proposal");
  expect((await second.given())[0]).toContain("second's 5\n=======\nboth 5\n");
  second.clone.change("second's 5\n", "both 5\n");
  await second.says(agree);
  await until(() => notice(first) && notice(second), "both lines");
  expect(office.state).toBe("resolved");
});
