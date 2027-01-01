// The handovers and invitations a session's person has already answered a menu about that opened by itself,
// so none does twice for the same one: the first prompt of a window whose menu they closed goes straight on.

import type { WaitingHandover } from "../../band/handover-rows.js";
import type { WaitingInvitation } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";

type Waiting = WaitingHandover | WaitingInvitation;

const asked = new WeakMap<Thread, Set<string>>();
const keyOf = (waiting: Waiting): string => ("code" in waiting ? waiting.code : waiting.id);

export const nowAsked = (thread: Thread, about: readonly Waiting[]): void => void asked.set(thread, new Set([...(asked.get(thread) ?? []), ...about.map(keyOf)]));

export const notAsked = <W extends Waiting>(thread: Thread, about: readonly W[]): W[] => about.filter((waiting) => !asked.get(thread)?.has(keyOf(waiting)));
