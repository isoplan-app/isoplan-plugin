// The files a command of Codex's writes, through the reader the rest of the plugin uses for shell commands. Codex keeps
// a command as its argument list, `["…\\powershell.exe", "-Command", "…"]`, or in older versions as the model wrote it.

import { isAbsolute, isWindowsPath, join } from "../../data-layer/git.js";
import { shellFiles } from "../../data-layer/shell-writes.js";
import { localIo } from "../local-io.js";
import { patchedFiles, withoutPatches } from "./patches.js";

const SHELL = /(?:^|[\\/])(?:(powershell|pwsh)|(cmd)|(?:ba|z|da|k)?sh)(?:\.exe)?$/i;

const { isDirSync } = localIo();

/** The absolute paths `command` writes, run in `cwd`. */
export function writtenBy(command: unknown, cwd: string | null, home: string): string[] {
  const args = Array.isArray(command) ? command.filter((arg): arg is string => typeof arg === "string") : [];
  const shell = args.length > 1 ? SHELL.exec(args[0]!) : null;
  const line = typeof command === "string" ? command : shell ? args.at(-1)! : args.map(quoted).join(" ");
  if (!line) return [];
  const options = typeof command === "string" ? { powershell: cwd !== null && isWindowsPath(cwd) } : { powershell: Boolean(shell?.[1]), cmd: Boolean(shell?.[2]) };
  return [...placed(patchedFiles(line), cwd), ...shellFiles(withoutPatches(line), cwd, { ...options, home, isDir: isDirSync }).writes];
}

/** `paths` made absolute against `cwd`; one that can't be is left out. */
export const placed = (paths: string[], cwd: string | null): string[] => paths.flatMap((p) => (isAbsolute(p) ? [p] : cwd ? [join(cwd, p)] : []));

const quoted = (arg: string): string => (/^[\w./:=@%+-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);
