// The files a Codex patch changes, from the lines that name them. A patch is text of Codex's own form:
//
//   *** Begin Patch
//   *** Update File: src/cart.ts
//   *** Move to: src/basket.ts
//   @@
//   -old
//   +new
//   *** End Patch
//
// It is the input of the `apply_patch` tool, and may also be typed into the shell as a command of the
// same name, which Codex runs as that tool: the shell's own reader must not see it (withoutPatches).

const FILE_LINE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+?)\s*$/gm;

/** The paths `patch` names, as it writes them, in order: added, updated, deleted, and what one is moved to. */
export const patchedFiles = (patch: string): string[] => [...new Set([...patch.matchAll(FILE_LINE)].map((m) => m[1]!))];

/** A shell command without the patches in it: a changed line can read as a command. */
export const withoutPatches = (command: string): string => command.replace(/^\*\*\* Begin Patch[\s\S]*?(?:^\*\*\* End Patch[^\S\n]*$|(?![\s\S]))/gm, "");
