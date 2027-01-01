// A number typed while the footer changes what it offers: it is only ever carried out for what its person
// had in front of them.

import { expect, test } from "vitest";
import { waitingInvitationStep } from "../join/waiting-invitation.js";
import { handoverChoiceStep } from "../menus/handover-choices.js";
import { invitationChoiceStep } from "../menus/invitation-choices.js";
import { runSteps } from "../prompt/chain.js";
import { waitingHandoverStep } from "../take/waiting-handover.js";
import { codexSession } from "../tools/session-fixture.js";
import { NOTHING_DRAWN, offerChanged, offerDrawn, OFFER_CHANGED_TEXT } from "./drawn-offer.js";

/** A session that is offered Sam's handover, and Adam's invitation while it waits. */
async function offers() {
  const s = await codexSession();
  const { thread, parts, office } = s;
  thread.settingsKey = "key-1";
  thread.shown.remindChoices = [{ label: "1 hour", until: (now) => now + 3_600_000 }];
  const steps = [invitationChoiceStep(parts), handoverChoiceStep(parts), waitingInvitationStep(parts), waitingHandoverStep(parts)];
  return {
    ...s,
    invited: (is: boolean) => void thread.shown.invitations.set(office.server, is ? [{ id: "mp-1", from: "Adam", project: "p", repo: "clone", title: "Refund button", summary: "Adds one.", here: true, server: office.server }] : []),
    type: (text: string) =>
      runSteps(steps, s.prompt(text), (why) => {
        throw new Error(why);
      }),
  };
}
const CHANGED = { to: "person", say: OFFER_CHANGED_TEXT };

test("no number is carried out for an invitation that came while it was typed for a handover, nor the other way round", async () => {
  const s = await offers();
  s.told.length = 0;
  const all = async () => {
    for (const number of ["1", "2", "3"]) expect(await s.type(number), number).toEqual(CHANGED);
  };
  offerDrawn(s.thread);
  s.invited(true);
  await all(); // Codex shows the handover still.
  offerDrawn(s.thread);
  await all(); // It shows the invitation, since just now.
  offerDrawn(s.thread, Date.now() - 5000);
  s.invited(false);
  await all();
  offerDrawn(s.thread);
  await all();
  // Nor for one that the footer hasn't shown yet at all.
  s.thread.drawnOffer = { ...NOTHING_DRAWN };
  await all();
  expect([s.heard(), s.told, s.thread.shown.doing]).toEqual([[], [], null]);
}, 60000);

test("what was offered first counts at once, what took its place after two seconds, and what comes back the same as if it had stayed", async () => {
  const { thread, invited } = await offers();
  const later = (ms: number) => offerChanged(thread, ms) === null;
  offerDrawn(thread, 11_000);
  expect(later(11_000)).toBe(true);
  thread.shown.doing = "Rejecting…";
  offerDrawn(thread, 12_000);
  thread.shown.doing = null;
  expect(later(12_500)).toBe(true);
  offerDrawn(thread, 13_000);
  expect(later(13_000)).toBe(true);
  invited(true);
  offerDrawn(thread, 14_000);
  offerDrawn(thread, 15_000);
  expect([later(15_900), later(16_000)]).toEqual([false, true]);
}, 60000);

test("a handover whose take failed waits under a new code: it is the one its person read, and a number counts for it at once", async () => {
  const { thread, office } = await offers();
  const waits = thread.shown.waiting!.get(office.server)!;
  const under = (code: string) => void thread.shown.waiting!.set(office.server, waits.map((w) => ({ ...w, id: "h7k2", code })));
  under("K4P9-2QXA");
  offerDrawn(thread, 11_000);
  under("M3TR-7VWB");
  expect(offerChanged(thread, 11_500)).toBe(null);
  offerDrawn(thread, 12_000);
  expect(offerChanged(thread, 12_100)).toBe(null);
}, 60000);
