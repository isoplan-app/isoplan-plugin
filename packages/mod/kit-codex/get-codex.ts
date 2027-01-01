// The Codex the kit runs, and what drives and reads its screen: a pseudo-terminal (node-pty) and a
// terminal emulator (@xterm/headless). They are in no package.json, being 300 MB that nothing else needs: the
// first run fetches the versions tested-with.json names from npm into a cache folder of the kit's own,
// outside the repo, and later runs find them there. The folder gets its name once all is in it, so runs
// at the same time never use half of it.
//
// CODEX_BIN names another Codex to run instead. The person's own on PATH is never used.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import versions from "./tested-with.json" with { type: "json" };

const cache = (): string => {
  const { ISOPLAN_KIT_CACHE: named, LOCALAPPDATA: local, XDG_CACHE_HOME: xdg } = process.env;
  if (named) return named;
  if (process.platform === "win32") return path.join(local ?? path.join(os.homedir(), "AppData", "Local"), "isoplan-codex-kit");
  return process.platform === "darwin" ? path.join(os.homedir(), "Library", "Caches", "isoplan-codex-kit") : path.join(xdg ?? path.join(os.homedir(), ".cache"), "isoplan-codex-kit");
};

/** Where the packages are, fetched if they aren't. No package's own scripts are run, but for node-pty's on Linux, which has to be built there. */
function packages(): string {
  const folder = path.join(cache(), Object.values(versions).join("_"));
  const isThere = () => fs.existsSync(path.join(folder, "fetched"));
  if (isThere()) return folder;
  const making = `${folder}.${process.pid}`;
  const npm = (command: string) => {
    const { status, stderr } = spawnSync(`npm ${command}`, { cwd: making, shell: true, windowsHide: true, encoding: "utf8" });
    if (status !== 0) throw new Error(`npm couldn't fetch Codex: ${stderr}`);
  };
  fs.rmSync(making, { recursive: true, force: true });
  fs.mkdirSync(making, { recursive: true });
  fs.writeFileSync(path.join(making, "package.json"), JSON.stringify({ private: true, dependencies: { "@openai/codex": versions.codex, "node-pty": versions["node-pty"], "@xterm/headless": versions["@xterm/headless"] } }));
  console.log(`Fetching Codex ${versions.codex} into ${folder}, once…`);
  npm("install --ignore-scripts --no-audit --no-fund --no-package-lock");
  if (process.platform === "linux") npm("rebuild node-pty");
  if (process.platform === "darwin") for (const file of fs.globSync("node_modules/node-pty/prebuilds/*/spawn-helper", { cwd: making })) fs.chmodSync(path.join(making, file), 0o755);
  fs.writeFileSync(path.join(making, "fetched"), "");
  // Another run may have fetched it meanwhile; without its mark, it is what one that was stopped left.
  if (!isThere()) fs.rmSync(folder, { recursive: true, force: true });
  try {
    fs.renameSync(making, folder);
  } catch (err) {
    if (!isThere()) throw err;
    fs.rmSync(making, { recursive: true, force: true });
  }
  return folder;
}

function binary(folder: string): string {
  if (process.env.CODEX_BIN) return process.env.CODEX_BIN;
  const [found] = fs.globSync(`node_modules/@openai/codex-*/vendor/*/bin/codex${process.platform === "win32" ? ".exe" : ""}`, { cwd: folder });
  if (!found) throw new Error(`there is no Codex for ${process.platform} ${process.arch} in ${folder}`);
  return path.join(folder, found);
}

/** The parts of node-pty and @xterm/headless the kit uses. */
export interface Pty {
  spawn(file: string, args: string[], options: { cols: number; rows: number; cwd: string; env: Record<string, string> }): PtyProcess;
}
export interface PtyProcess {
  readonly pid: number;
  onData(take: (data: string) => void): void;
  onExit(take: () => void): void;
  write(text: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}
export interface Cell {
  getChars(): string;
  isBold(): number;
  isFgRGB(): boolean;
  isFgPalette(): boolean;
  getFgColor(): number;
}
export interface Terminal {
  readonly cols: number;
  readonly rows: number;
  buffer: { active: { baseY: number; length: number; getLine(y: number): { translateToString(trim: boolean, from?: number, to?: number): string; getCell(x: number): Cell | undefined } | undefined } };
  write(data: string, done?: () => void): void;
  onData(take: (data: string) => void): void;
  resize(cols: number, rows: number): void;
}

export interface CodexTools {
  codex: string;
  pty: Pty;
  Terminal: new (options: { cols: number; rows: number; allowProposedApi: boolean; scrollback: number }) => Terminal;
}

let tools: CodexTools | null = null;
export function getCodex(): CodexTools {
  if (tools) return tools;
  const folder = packages();
  const require = createRequire(path.join(folder, "package.json"));
  return (tools = { codex: binary(folder), pty: require("node-pty") as Pty, Terminal: (require("@xterm/headless") as { Terminal: CodexTools["Terminal"] }).Terminal });
}

/** Vitest's global setup: fetched once, before any test's own time runs. */
export default function setup(): void {
  getCodex();
}
