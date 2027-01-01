// The most Isoplan gives the agent with one hook's answer, in bytes of UTF-8. Codex keeps 2,500 tokens of
// it whole, and with a prompt as many as its entry asks for (hook-entries.ts), and counts four bytes as one.
// Of more it cuts out the middle, and writes the whole into the system's temp folder
// (hook_outputs/<thread>/), where nothing removes it: words from a multiplayer session may not stay there
// (ADR 0004). So these are a little less than that, and what is over goes with the next answers.

import { HOOK_ENTRIES } from "./hook-entries.js";

const BYTES_IN_TOKEN = 4;
const DEFAULT_TOKENS = 2500;
/** For what a later version of Codex may count differently. */
const MARGIN = 0.9;

const maxBytes = (event: "PostToolUse" | "UserPromptSubmit") => (HOOK_ENTRIES[event].additionalContextLimit ?? DEFAULT_TOKENS) * BYTES_IN_TOKEN * MARGIN;

/** With a tool's answer. */
export const TOOL_CONTEXT_MAX_BYTES = maxBytes("PostToolUse");
/** With a prompt's. */
export const PROMPT_CONTEXT_MAX_BYTES = maxBytes("UserPromptSubmit");
