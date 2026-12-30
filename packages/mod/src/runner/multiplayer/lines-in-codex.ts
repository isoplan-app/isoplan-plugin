// The lines a person sees in Codex as their agent is started for something in its multiplayer session:
// prompts/multiplayer-lines-in-codex.md, by heading.

import { filled, partOf } from "../../hooks/multiplayer-prompts.js";

export const LINES_PROMPT = "prompts/multiplayer-lines-in-codex.md";

export type LineFor = "brief" | "message" | "reminder" | "decided" | "to-decide" | "outcome" | "refused";

/** While the file can't be read. Every line of Isoplan's begins with its name (conversation-from-codex.ts). */
const NO_FILE = "Isoplan: there is news about this multiplayer session. Your agent is reading it now.";

export const lineFor = (file: string, what: LineFor, person = "your colleague"): string => filled(partOf(file, what), { person }) || NO_FILE;
