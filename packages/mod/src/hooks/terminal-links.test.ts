import { expect, test } from "vitest";
import { terminalDrawsLinks } from "./terminal-links.js";

test("terminals known to take OSC 8 links draw them (isoplan-app#466)", () => {
  for (const env of [{ WT_SESSION: "x" }, { TERM_PROGRAM: "iTerm.app" }, { TERM_PROGRAM: "WezTerm" }, { TERM_PROGRAM: "vscode" }, { TERM_PROGRAM: "ghostty" }, { TERM: "xterm-kitty" }, { FORCE_HYPERLINK: "1" }]) expect(terminalDrawsLinks(env)).toBe(true);
});

test("any other terminal, a Mac's Terminal among them, draws none, and FORCE_HYPERLINK=0 turns them off (isoplan-app#466)", () => {
  for (const env of [{}, { TERM_PROGRAM: "Apple_Terminal" }, { TERM: "xterm-256color" }, { FORCE_HYPERLINK: "0", WT_SESSION: "x" }]) expect(terminalDrawsLinks(env)).toBe(false);
});
