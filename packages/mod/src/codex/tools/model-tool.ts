// What a tool for the model is made from: the same for every one (mcp/tools.ts has what Codex is told of
// them). Each is a file of its own beside this, with its name, words and schema.

import type { Tool, ToolAnswer } from "../mcp/tools.js";
import type { CodexParts } from "../parts.js";

export type ModelTool = (parts: CodexParts) => Tool;

/** What one that isn't built yet answers. */
export const notYet = async (): Promise<ToolAnswer> => ({ text: "Isoplan can't do this from Codex yet.", failed: true });
