// An MCP server that takes the place of Isoplan's in Codex and has nothing but its footer, drawn from the
// state a test names (footer-states.ts): what the footer looks like in a state that takes an office, a
// handover or a conflict to get into, on a terminal of any size. It keeps which menu the session on the
// screen would get, by what Codex says of it.

import fs from "node:fs";
import path from "node:path";
import { drawFooter } from "../src/codex/footer/draw.js";
import { footerResource, footerTool } from "../src/codex/footer/footer.js";
import { whichMenu } from "../src/codex/footer/which-menu.js";
import { createMcpServer } from "../src/codex/mcp/server.js";
import { openStdio } from "../src/codex/mcp/stdio.js";
import { nothingShown, type Shown } from "../src/codex/thread/shown.js";
import { createThreads, type Thread } from "../src/codex/thread/thread.js";

const log = () => {};
const { codexFooterRows: rows, codexFooterColumns: columns, footerFreshSeconds } = JSON.parse(fs.readFileSync(new URL("../config.json", import.meta.url), "utf8")) as Record<string, number>;
const draw = drawFooter({ size: { rows: rows!, columns: columns! }, folderInGit: () => null });
const file = (name: string) => path.join(process.env.CLAUDE_CONFIG_DIR!, name);
const seen = (thread: Thread) => fs.writeFileSync(file("footer-seen.json"), JSON.stringify({ menu: whichMenu(thread, footerFreshSeconds!), approvals: thread.snapshot?.approvals, reviewer: thread.snapshot?.reviewer }));
const state = (): Partial<Shown> => {
  const { offices, waiting, pairings, ...rest } = JSON.parse(fs.readFileSync(file("footer-state.json"), "utf8")) as Record<string, never>;
  return { ...rest, offices: new Map(offices ?? []), waiting: new Map(waiting ?? []), pairings: new Map(pairings ?? []) };
};
const footer = footerResource({ threads: createThreads(), draw: (thread) => draw({ ...thread, shown: { ...nothingShown(), ...state() } }), seen, log });
const send = openStdio({ onMessage: (message) => server.take(message), onEnd: () => process.exit(0), log });
const server = createMcpServer({ version: "1", tools: [footerTool], resources: [footer], answerMaxBytes: 1000, send, onSession: log, log });
