// The MCP servers in the person's Codex settings, kept from starting with a Codex that Isoplan runs for
// itself. Codex has no one switch for them, and an empty list on its command line changes nothing, so
// each is turned off by its name. The names are Codex's own answer, asked for in the folder the fork
// runs in, since a project's settings can name more.

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { killTree } from "./claude.js";

// It takes some 40 ms.
const TIMEOUT_MS = 20_000;

/** Codex's arguments that turn `servers` off. */
export function withoutMcpServers(servers: string[]): string[] {
  // A setting's name ends at a dot on the command line, so names with more than letters go in a table, before the rest: it would replace them.
  const plain = servers.filter((name) => /^[\w-]+$/.test(name));
  const others = servers.filter((name) => !plain.includes(name));
  const table = others.map((name) => `${JSON.stringify(name)}={enabled=false}`).join(",");
  return [...(others.length ? ["-c", `mcp_servers={${table}}`] : []), ...plain.flatMap((name) => ["-c", `mcp_servers.${name}.enabled=false`])];
}

/** Whether Codex's error is that a name on its command line is no server of the person's any more. */
export const isUnknownServer = (error: string): boolean => /invalid transport/.test(error) && /mcp_servers/.test(error);

/** The names of the person's servers; `start` runs Codex with arguments. Throws when Codex doesn't say, as one would start with the fork then. */
export function mcpServersOf(start: (args: string[]) => ChildProcessWithoutNullStreams, ms: number): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = start(["--disable", "plugins", "mcp", "list", "--json"]);
    let said = "";
    let stderr = "";
    const unread = (why: string) => reject(new Error(`couldn't list the person's MCP servers, which mustn't start with it: ${why}`));
    const timer = setTimeout(() => (unread("codex didn't answer"), killTree(child)), Math.min(ms, TIMEOUT_MS));
    child.stdout.setEncoding("utf8").on("data", (piece: string) => (said += piece));
    child.stderr.setEncoding("utf8").on("data", (piece: string) => (stderr = (stderr + piece).slice(-2000)));
    child.stdin.on("error", () => {});
    child.on("error", (err) => (clearTimeout(timer), unread(err.message)));
    child.on("close", (code) => {
      clearTimeout(timer);
      try {
        const names = (JSON.parse(said) as { name: unknown }[]).map(({ name }) => name);
        if (names.every((name) => typeof name === "string")) return resolve(names);
      } catch {
        // Said below.
      }
      unread(stderr.trim().split("\n").at(-1) || `codex exited with code ${code}`);
    });
    child.stdin.end();
  });
}
