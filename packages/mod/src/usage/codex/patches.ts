// The files a Codex patch changes, from the lines that name them (`*** Update File: src/cart.ts`). A patch is the input
// of the `apply_patch` tool, and may also be typed into the shell as a command of the same name.

const FILE_LINE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+?)\s*$/gm;

/** The paths `patch` names, as it writes them. */
export const patchedFiles = (patch: string): string[] => [...patch.matchAll(FILE_LINE)].map((m) => m[1]!);

/** A shell command without the patches in it: a changed line can read as a command. */
export const withoutPatches = (command: string): string => command.replace(/^.*\*\*\* Begin Patch[\s\S]*?(?:^\*\*\* End Patch[^\S\n]*$|(?![\s\S]))/gm, "");
