// Whether the band may draw a link on the terminal (isoplan-app#466). Claude Code draws a Link as an
// OSC 8 hyperlink where it thinks the terminal takes one, and elsewhere as its text followed by the
// whole address, which for a handover's summary carries its key and fills the band. The mod isn't told
// which it will be, so it draws a link only in terminals known to take OSC 8, from the variables they
// set, and nowhere else: a terminal left out shows no link, and the menu's Open summary opens it.

/** The variables read, each by name, since Claude Code reads only names written out. */
export type TerminalEnv = { FORCE_HYPERLINK?: string; WT_SESSION?: string; TERM_PROGRAM?: string; TERM?: string };

// iTerm2, WezTerm, VS Code's and Cursor's terminals, and Ghostty, by TERM_PROGRAM.
const PROGRAMS = new Set(["iTerm.app", "WezTerm", "vscode", "ghostty"]);

/** Whether the terminal with these variables draws OSC 8 links. */
export function terminalDrawsLinks(env: TerminalEnv): boolean {
  if (env.FORCE_HYPERLINK !== undefined) return env.FORCE_HYPERLINK !== "0";
  // Windows Terminal.
  if (env.WT_SESSION) return true;
  if (env.TERM_PROGRAM && PROGRAMS.has(env.TERM_PROGRAM)) return true;
  return env.TERM === "xterm-kitty" || env.TERM === "xterm-ghostty";
}
