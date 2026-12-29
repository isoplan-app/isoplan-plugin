// An office ends this computer's pairing while Codex is open: an admin or its person revokes it, or the
// person leaves the office. Every session says so within seconds, with the link that pairs it again, one
// with a prompt, one without and one opened after; and is there again once the person has said yes.

import { expect, test } from "vitest";
import { handoverOffice, CODE, HANDOVER_BRANCH } from "./handover-office.js";
import { codexKit, sleep, type CodexKit } from "./kit.js";
import { pairPage } from "./office.js";
import type { Screen } from "./screen.js";

const SOON = { ms: 15_000 };
const ENDED = /Isoplan\s+Acme: this computer's pairing has ended\. Pair it again:/;

/** The footer in one line, as an address too long for the window is on more than one. */
const joined = (codex: Screen) => codex.footer().replace(/\s+/g, "");
/** `codex` has the `nth` link the office gave, and no earlier one. */
const hasLink = (codex: Screen, nth: number) => expect.poll(() => new RegExp(`${pairPage(nth)}(?!\\d)`).test(joined(codex)), { timeout: SOON.ms, message: codex.footer() }).toBe(true);

const messagesOf = (kit: CodexKit) => kit.office.sent.filter(({ type }) => type === "full" || type === "changes").length;

test("every open session, with a prompt or without, and a new one say that the pairing ended, with the link; once it is opened they are ready again and report", async () => {
  const kit = await codexKit({ background: true });
  const worked = await kit.open();
  await worked.type("hello");
  await worked.until(/Isoplan\s+Acme ✓/, { ms: 30_000 });
  const fresh = await kit.open();
  await fresh.until(/Isoplan\s+Acme ready/, { ms: 30_000 });

  kit.office.endPairing();
  for (const codex of [worked, fresh]) await codex.until(ENDED, SOON);
  const opened = await kit.open();
  await opened.until(ENDED, SOON);
  for (const codex of [worked, fresh, opened]) await hasLink(codex, 1);
  // One link for the computer, whichever session asked first.
  expect(kit.office.pairLinks()).toBe(1);
  const before = messagesOf(kit);
  await worked.type("still going");
  await worked.until(/still going[^]*Done\./);
  expect(messagesOf(kit)).toBe(before);

  await kit.office.openPairLink();
  await worked.until(/Isoplan\s+Acme ✓/, SOON);
  for (const codex of [fresh, opened]) await codex.until(/Isoplan\s+Acme ready/, SOON);
  await expect.poll(() => messagesOf(kit), { timeout: SOON.ms }).toBeGreaterThan(before);
});

test("a link that ran out gives way to a new one by itself, in a session with a prompt and in one without", async () => {
  const kit = await codexKit({ background: true });
  const [worked, fresh] = [await kit.open(), await kit.open()];
  await worked.type("hello");
  await worked.until(/Isoplan\s+Acme ✓/, { ms: 30_000 });
  await fresh.until(/Isoplan\s+Acme ready/, { ms: 30_000 });
  kit.office.endPairing({ linkLastsMs: 12_000 });
  for (const codex of [worked, fresh]) await hasLink(codex, 1);
  for (const codex of [worked, fresh]) await hasLink(codex, 2);
});

test("of two offices, the one that ended the pairing says so and the other goes on", async () => {
  const kit = await codexKit({ background: true, secondOffice: {} });
  const worked = await kit.open();
  await worked.type("hello");
  await worked.until(/Acme ✓/, { ms: 30_000 });
  await worked.until(/Office 2 ✓/, SOON);
  const fresh = await kit.open();
  await fresh.until(/Office 2 ready/, { ms: 30_000 });

  kit.office.endPairing();
  for (const codex of [worked, fresh]) {
    await codex.until(ENDED, SOON);
    await hasLink(codex, 1);
  }
  const before = kit.secondOffice!.sent.length;
  await worked.type("still going");
  await worked.until(/still going[^]*Done\./);
  await expect.poll(() => kit.secondOffice!.sent.length, { timeout: SOON.ms }).toBeGreaterThan(before);
  expect(kit.secondOffice!.pairLinks()).toBe(0);
});

test("an Isoplan app that started again after the pairing ended still says so", async () => {
  const kit = await codexKit({ background: true });
  const codex = await kit.open();
  await codex.type("hello");
  await codex.until(/Isoplan\s+Acme ✓/, { ms: 30_000 });
  kit.office.endPairing();
  await codex.until(ENDED, SOON);
  await kit.app.stop();
  await sleep(1000);
  await kit.app.start();
  await codex.until(ENDED, { ms: 30_000 });
  await hasLink(codex, 2);
});

test("a handover that waits there is offered again once this computer is paired, and until then what is typed for it says what to do first", async () => {
  const office = handoverOffice();
  const kit = await codexKit({ background: true, office: office.options });
  office.wait(kit.office, { title: "Refund button", brief: "Goal: the refund button.", repos: [{ path: ".", remote: "https://github.com/team/app.git", branch: HANDOVER_BRANCH, commit: kit.computer.git("rev-parse", "HEAD") }] });
  const worked = await kit.open();
  await worked.type("hello");
  await worked.until(/Handover from Kim waiting: [^]*start a new\s+session\s+in app/, { ms: 30_000 });
  const codex = await kit.open();
  await codex.until(/1 Take it/, { ms: 30_000 });
  kit.office.endPairing();
  for (const window of [codex, worked]) {
    await window.until(ENDED, SOON);
    await expect.poll(() => window.footer().replace(/\s+/g, " "), { timeout: SOON.ms }).toMatch(/Handover from Kim: to take it, pair this computer first/);
    expect(window.footer()).not.toMatch(/1 Take it|start a new\s+session/);
    await window.type("$isoplan:menu");
    await expect.poll(() => window.text().replace(/\s+/g, ""), { timeout: SOON.ms }).toMatch(new RegExp(`Totakeit,pairthiscomputerfirst:${pairPage(1)}(?!\\d)[^]*0\\.Close1\\.Opensummary2\\.Settings`));
    expect(window.text()).not.toMatch(/\d\. (?:Take it|Remind me later|Reject)/);
    await window.type("0");
    await window.until(/The handover still waits for you/, SOON);
    await window.type("$isoplan:connect");
    await expect.poll(() => window.text().replace(/\s+/g, ""), { timeout: SOON.ms }).toMatch(new RegExp(`Thiscomputer'spairingwithAcmehasended\\.Openthislinkandapproveitinthebrowsertopairitagain:${pairPage(1)}(?!\\d)`));
  }
  await codex.type(`$isoplan:take ${CODE}`);
  await codex.until(/This computer needs pairing with the office first/);
  await kit.office.openPairLink();
  await codex.until(/1 Take it/, SOON);
  await worked.until(/Handover from Kim waiting: [^]*start a new\s+session\s+in app/, SOON);
});
