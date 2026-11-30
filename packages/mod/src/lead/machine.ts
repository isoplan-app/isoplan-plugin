// Starting a session for a task (isoplan-app#253), as the runner does it when the lead's
// start_session script asks through the runner's pipe (src/pipe/server.ts): after the secret scan of
// the task, which leaves the machine (ADR 0004), it picks the office and the session's project there
// and the machine's pairing as askFromMachine does (ask/machine.ts), and starts it on a short link of
// its own (start.ts). The server decides whether the session may.

import os from "node:os";
import path from "node:path";
import { loadConfig } from "../data-layer/config.js";
import { claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { openSideLink } from "../handoff/connection.js";
import type { Told } from "../pipe/pipe.js";
import { TokenExpired } from "../ask/ask.js";
import { askIn, CONNECT_MS, hello, machinePairing } from "../ask/machine.js";
import { checkStart, startSession, type SessionStart } from "./start.js";
import { unreachableText } from "./text.js";

export interface MachineStart extends SessionStart {
  session: string;
  cwd: string;
  /** The office servers that let the session start sessions. */
  servers: readonly string[];
  /** The folder with config.json (the runner's copy). */
  appDir: string;
  /** The name of the secret pattern the text matches, or null: one that matches isn't sent. */
  scan(text: string): Promise<string | null>;
}

export async function startSessionFromMachine(a: MachineStart): Promise<Told> {
  const problem = checkStart(a);
  if (problem) return { text: problem, failed: true };
  const hit = a.spec ? await a.scan(a.spec) : null;
  if (hit) return { text: `No session was started: the task looks like it holds a secret (it matches the secret pattern ${hit}). Write it again without that.`, failed: true };
  const { dir: claudeDir, json: claudeJson } = claudePaths(process.env, os.homedir());
  const io = nodeIo();
  const config = await loadConfig(io, path.join(a.appDir, "config.json"), path.join(claudeDir, "isoplan", "config.json"));
  const found = await askIn(config, a.servers, a.session, a.cwd, claudeDir);
  if (!found) return { text: unreachableText(`${a.servers.join(", ")} isn't one of the office servers in config.json`), failed: true };
  if ("refused" in found) return { text: unreachableText(found.refused), failed: true };
  const { office, home } = found;
  const pairing = await machinePairing(office, config.allowPlainWs, claudeDir, claudeJson, io);
  try {
    for (let tries = 0; ; tries++) {
      const token = await pairing.token();
      const said = await hello(a.session, a.cwd, token, home, claudeJson, io);
      const link = await openSideLink(office.server, said, CONNECT_MS).catch((err: Error) => err);
      if (link instanceof Error) return { text: unreachableText(link.message), failed: true };
      try {
        return await startSession(link, a);
      } catch (err) {
        if (!(err instanceof TokenExpired) || tries > 0) return { text: unreachableText(String((err as Error)?.message ?? err)), failed: true };
        await pairing.expired(token);
      } finally {
        await link.close();
      }
    }
  } finally {
    await pairing.close();
  }
}
