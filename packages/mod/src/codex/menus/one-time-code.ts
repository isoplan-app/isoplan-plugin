// The code that confirms a settings change where Codex shows Isoplan's menus as numbered lists: the
// numbers could be an agent's, which can send its own session a prompt. The code is only on the person's
// screen, in the footer or in a message Codex keeps from the model, and is worth nothing afterwards: Codex
// keeps what is typed in a history file. So each is for one session and one change, and good once.

import { randomInt } from "node:crypto";

// Letters nobody takes for a number, or for each other, and with no vowel among them, so no word comes out.
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const LENGTH = 4;

export const oneTimeCode = (): string => Array.from({ length: LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join("");

/** Whether `typed` can only have been meant as one. */
export const looksLikeCode = (typed: string): boolean => new RegExp(`^[${LETTERS}]{${LENGTH}}$`, "i").test(typed.trim());

/** Whether `typed` is `code`, in capitals or not. */
export const isCode = (typed: string, code: string): boolean => typed.trim().toUpperCase() === code;
