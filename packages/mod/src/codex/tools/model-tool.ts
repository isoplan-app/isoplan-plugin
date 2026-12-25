// What a tool for the model is made from: the same for every one (mcp/tools.ts has what Codex is told of
// them). Each is a file of its own beside this, with its name, words and schema.

import type { Tool } from "../mcp/tools.js";
import type { Threads } from "../thread/thread.js";
import type { AskApp } from "../runner-link/ask-app.js";

/** What the tools work with. */
export interface ModelToolParts {
  claudeDir: string;
  /** The plugin's folder and version, as this process was started with: Codex may have removed the folder since. */
  plugin: { root: string; version: string };
  threads: Threads;
  askApp: AskApp;
  log(text: string): void;
}

export type ModelTool = (parts: ModelToolParts) => Tool;

/** What one that isn't built yet answers. */
export const notYet = async (): Promise<{ text: string; failed: true }> => ({ text: "Isoplan can't do this from Codex yet.", failed: true });
