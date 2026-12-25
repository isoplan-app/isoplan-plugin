// The handovers a session's person has already answered a menu about that opened by itself, so none does
// twice for the same one: the first prompt of a window whose menu they closed goes straight on.

import type { WaitingHandover } from "../../band/handover-rows.js";
import type { Thread } from "../thread/thread.js";

const asked = new WeakMap<Thread, Set<string>>();

export const nowAsked = (thread: Thread, handovers: WaitingHandover[]): void => void asked.set(thread, new Set([...(asked.get(thread) ?? []), ...handovers.map(({ code }) => code)]));

export const notAsked = (thread: Thread, handovers: WaitingHandover[]): WaitingHandover[] => handovers.filter(({ code }) => !asked.get(thread)?.has(code));
