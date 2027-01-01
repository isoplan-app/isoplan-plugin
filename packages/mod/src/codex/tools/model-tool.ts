// What a tool for the model is made from: the same for every one (mcp/tools.ts has what Codex is told of
// them). Each is a file of its own beside this, with its name, words and schema.

import type { Tool } from "../mcp/tools.js";
import type { CodexParts } from "../parts.js";

export type ModelTool = (parts: CodexParts) => Tool;
