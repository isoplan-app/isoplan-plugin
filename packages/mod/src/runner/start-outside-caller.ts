// Starting the machine's runner so that it outlives what started it, for an install that runs inside
// Codex. Codex ends everything its MCP servers started once a session ends: on Windows each server is
// in a job object that is closed with it, which a detached child can't leave, and on macOS its
// process group is killed (isoplan-app#489). Claude Code does neither, so its plugin starts the
// runner as a plain child (spawnHidden, src/install/machine-start.ts).
//
// On Windows this asks Windows itself to start it, through WMI (Win32_Process.Create), whose own
// service is then the parent, outside every job of the caller's. Probed on Windows 11 (26300): node
// started this way was in no job, in the person's own session, with no window; it had the folder and
// each environment variable it was given, 30,000 characters and "José 张" included; and it took about
// 0.3 s. DETACHED_PROCESS gives it no console, so nothing can show one; WMI refuses a start
// with environment variables and no creation flags (return value 21).
//
// The start goes to PowerShell on its stdin, never on a command line, which other programs can read
// and which has a length limit: the environment may hold a key. It is ASCII, as PowerShell reads its
// stdin in the console's code page.
//
// Where WMI can't be used (turned off, or a security tool refuses it), the runner is started as a
// plain hidden child: it then ends with its session, and the next session starts it again. A start
// that only took too long may still come, so two runners may start; the runner's lock lets one stay.
//
// Elsewhere a detached child, which leads a process group of its own, is enough.
//
// Kept free of zod and the protocol, as start.ts is.

import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { appCommand, type DesktopApp } from "./start.js";

/** How it was started: by Windows, outside the caller's job object; or as the caller's own child. */
export type StartedAs = "outside" | "child";

const DETACHED_PROCESS = 0x8;
// How long WMI is given: it answers within a second, and on a busy computer PowerShell itself takes several.
const WMI_MS = 20000;

const WMI_START = `$want = $input | ConvertFrom-Json
$startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0; CreateFlags = [uint32]${DETACHED_PROCESS}; EnvironmentVariables = [string[]]$want.env }
$made = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $want.command; CurrentDirectory = $want.cwd; ProcessStartupInformation = $startup }
"started $($made.ReturnValue)"`;

/** One argument of a Windows command line, quoted as Windows programs read it (CommandLineToArgvW): backslashes before a quote are doubled. */
export const windowsArgument = (arg: string) => (arg && !/[\s"]/.test(arg) ? arg : `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`);

const asciiJson = (value: unknown) => JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

type Env = Record<string, string | undefined>;

/** Has Windows start `file args`; false when it wouldn't, or didn't say in time. */
function startThroughWindows(file: string, args: string[], cwd: string, env: Env, powershell: string, waitMs: number): Promise<boolean> {
  const want = {
    command: [file, ...args].map(windowsArgument).join(" "),
    cwd,
    // Windows keeps hidden variables named "=C:" of its own, which no program sets.
    env: Object.entries(env).flatMap(([name, value]) => (value === undefined || name.startsWith("=") ? [] : [`${name}=${value}`])),
  };
  return new Promise((resolve) => {
    let said = "";
    const shell = spawn(powershell, ["-NoProfile", "-NonInteractive", "-Command", WMI_START], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: waitMs });
    shell.on("error", () => resolve(false)).on("close", () => resolve(said.trim() === "started 0"));
    shell.stdout.setEncoding("utf8").on("data", (piece: string) => (said += piece));
    shell.stdin.on("error", () => {}).end(asciiJson(want) + "\n");
  });
}

const startAsChild = (file: string, args: string[], cwd: string, env: Env) => spawn(file, args, { cwd, env, detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();

export interface OutsideOptions {
  platform?: NodeJS.Platform;
  /** Windows' PowerShell, by its full path, so no other program of that name is found first. */
  powershell?: string;
  waitMs?: number;
}

/** Starts `file args` in `cwd`, hidden, where the caller's end doesn't end it; settles once it has been started. */
export async function startProgramOutsideCaller(
  file: string,
  args: string[],
  cwd: string,
  env: Env,
  { platform = process.platform, powershell = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), waitMs = WMI_MS }: OutsideOptions = {},
): Promise<StartedAs> {
  if (platform === "win32" && (await startThroughWindows(file, args, cwd, env, powershell, waitMs))) return "outside";
  startAsChild(file, args, cwd, env);
  return "child";
}

/**
 * Starts `node <args>` in `cwd` with `env` (else this process's) where the caller's end doesn't end
 * it: `StartOptions.spawn` for what runs inside Codex. A caller that is about to exit waits for it.
 */
export const startOutsideCaller = (args: string[], cwd: string, env?: Record<string, string>, options?: OutsideOptions): Promise<StartedAs> => startProgramOutsideCaller(process.execPath, args, cwd, env ?? process.env, options);

/** Opens the desktop app the same way (`StartOptions.open`), since it is the runner where it is installed. */
export function openAppOutsideCaller(app: DesktopApp, claudeDir: string, options?: OutsideOptions): Promise<StartedAs> {
  const { file, args, env } = appCommand(app, claudeDir, process.platform, process.env, os.homedir());
  return startProgramOutsideCaller(file, args, claudeDir, env, options);
}
