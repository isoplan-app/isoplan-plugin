// One invitation of a session's, from its person's command to the office that took it: what they typed after
// `$isoplan:multiplayer`, which lets their agent invite that person, once, and an invitation that waits on
// this computer until the office can be reached. In this process alone, as Claude Code's own is
// (hooks/multiplayer-tools.ts, hooks/multiplayer-invited.ts): the command is typed again after a restart.

import { invitationHeldLine, invitedLine } from "../../hooks/multiplayer-notes.js";
import type { Thread } from "../thread/thread.js";
import { ownersOpen, type InOffice } from "./open-here.js";
import { tellPerson } from "./tell-person.js";

export interface Permission {
  typed: string;
  /** Its invitation is on its way. */
  busy: boolean;
}

interface Invitation {
  permission: Permission | null;
  /** It waits here: what was typed, whom it is for, and the key it was asked for with. `isLost`: the app that held it is gone. */
  held: { typed: string; person: string; key: string; isLost?: true } | null;
}

const invitations = new WeakMap<Thread, Invitation>();
function of(thread: Thread): Invitation {
  let one = invitations.get(thread);
  if (!one) invitations.set(thread, (one = { permission: null, held: null }));
  return one;
}

/** Its person typed the command, with `typed` after it. */
export const allowInvitation = (thread: Thread, typed: string): void => void invitations.set(thread, { permission: { typed, busy: false }, held: null });
export const permission = (thread: Thread): Permission | null => of(thread).permission;

/** Whom the invitation is for that waits here, as its person typed them; null when none does. */
export function heldInvitation(thread: Thread): string | null {
  const { held } = of(thread);
  return held && !held.isLost ? held.person : null;
}

const invited = (thread: Thread): InOffice | undefined => ownersOpen(thread.shown).find(({ state }) => state !== "writing");

const LOOK_MS = 50;
const NAME_WAIT_MS = 1500;

/** The office took the invitation that `used` allowed: its person reads who was invited, by the name the office has for them. */
export async function invitationSent(thread: Thread, used: Permission, person: string): Promise<void> {
  const one = of(thread);
  if (one.permission === used) one.permission = null;
  for (const until = Date.now() + NAME_WAIT_MS; !invited(thread) && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  const fact = invited(thread);
  // Once they have joined, that is what its person is told (owner-news.ts).
  if (fact?.state !== "live") tellPerson(thread, invitedLine(fact?.other ?? person), fact?.id);
}

/** It waits on this computer until the office can be reached. */
export function invitationHeld(thread: Thread, used: Permission, person: string, key: string): void {
  const one = of(thread);
  if (one.permission === used) one.permission = null;
  one.held = { typed: used.typed, person, key };
  tellPerson(thread, invitationHeldLine(person));
}

/** The office refused the one that waited here: as with one refused at once, its person's agent may put it right and try again. */
export function heldInvitationRefused(thread: Thread, key: string | undefined): void {
  const { held } = of(thread);
  if (held && held.key === key) allowInvitation(thread, held.typed);
}

/** The app is gone, with what it held in its memory. One the office took just before still shows in its state. */
export function heldInvitationLost(thread: Thread): void {
  const { held } = of(thread);
  if (held) held.isLost = true;
}

/** An office's state came: once it has the invitation that waited here, its person reads that it went out. */
export function invitedStateCame(thread: Thread): void {
  const one = of(thread);
  const fact = one.held && invited(thread);
  if (!fact) return;
  one.held = null;
  if (fact.state !== "live") tellPerson(thread, invitedLine(fact.other), fact.id);
}
