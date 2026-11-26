// Reporting a task (isoplan-app#360), as the runner does it when the report tool's script asks
// through the runner's pipe (src/pipe/server.ts): after the secret scan of the report, which leaves
// the machine (ADR 0004), it picks the office and the session's project there and the machine's
// pairing as startSessionFromMachine does (lead/machine.ts), and sends it on a short link of its own
// (report.ts). The office decides whether the attempt may still report.

import os from "node:os";
import path from "node:path";
import { loadConfig } from "../data-layer/config.js";
import { claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { openSideLink } from "../handoff/connection.js";
import type { Told } from "../pipe/pipe.js";
import { TokenExpired } from "../ask/ask.js";
import { askIn, CONNECT_MS, hello, machinePairing } from "../ask/machine.js";
import { checkReport, sendReport, type TaskReport } from "./report.js";
import { unreachableReportText } from "./text.js";

export interface MachineReport extends TaskReport {
  session: string;
  cwd: string;
  /** The office servers that said this session works on the attempt. */
  servers: readonly string[];
  /** The folder with config.json (the runner's copy). */
  appDir: string;
  /** The name of the secret pattern the text matches, or null: one that matches isn't sent. */
  scan(text: string): Promise<string | null>;
}

export async function reportFromMachine(a: MachineReport): Promise<Told> {
  const problem = checkReport(a);
  if (problem) return { text: problem, failed: true };
  const hit = await a.scan([a.text, ...(a.files ?? []), a.pr ?? ""].join("\n"));
  if (hit) return { text: `The report wasn't sent: it looks like it holds a secret (it matches the secret pattern ${hit}). Write it again without that.`, failed: true };
  const { dir: claudeDir, json: claudeJson } = claudePaths(process.env, os.homedir());
  const io = nodeIo();
  const config = await loadConfig(io, path.join(a.appDir, "config.json"), path.join(claudeDir, "isoplan", "config.json"));
  const found = await askIn(config, a.servers, a.session, a.cwd, claudeDir);
  if (!found) return { text: unreachableReportText(`${a.servers.join(", ")} isn't one of the office servers in config.json`), failed: true };
  if ("refused" in found) return { text: unreachableReportText(found.refused), failed: true };
  const { office, home } = found;
  const pairing = await machinePairing(office, config.allowPlainWs, claudeDir, claudeJson, io);
  try {
    for (let tries = 0; ; tries++) {
      const token = await pairing.token();
      const said = await hello(a.session, a.cwd, token, home, claudeJson, io);
      const link = await openSideLink(office.server, said, CONNECT_MS).catch((err: Error) => err);
      if (link instanceof Error) return { text: unreachableReportText(link.message), failed: true };
      try {
        return await sendReport(link, a);
      } catch (err) {
        if (!(err instanceof TokenExpired) || tries > 0) return { text: unreachableReportText(String((err as Error)?.message ?? err)), failed: true };
        await pairing.expired(token);
      } finally {
        await link.close();
      }
    }
  } finally {
    await pairing.close();
  }
}
