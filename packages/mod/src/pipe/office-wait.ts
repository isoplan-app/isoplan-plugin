// Before the pipe's end reaches the runner: whether this computer has an office to report to. A fresh
// install has none (the mod's config.json names none), and a runner with none stops at once, so
// reaching for it would only start it again every few seconds. Instead the pipe's end says so once
// (a `connection` line, false), with no notices, so the band doesn't say Isoplan is starting, and
// reads config.json again every `retryMs` until Connect Claude Code has added an office; then it says
// so (true) and goes on to the runner as usual (main.ts).

import type { DataLayerLine } from "../lines.js";

export interface OfficeWait {
  /** Whether config.json names an office now. */
  hasOffice(): Promise<boolean>;
  out(line: DataLayerLine): void;
  /** False ends the wait: the session has gone. */
  goOn(): boolean;
  retryMs(): Promise<number>;
  sleep?: (ms: number) => Promise<void>;
}

/** Waits for an office; true once there is one, false when the session went first. */
export async function waitForOffice(o: OfficeWait): Promise<boolean> {
  if (await o.hasOffice()) return true;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  o.out({ type: "connection", connected: false });
  o.out({ type: "notices", notices: [] });
  while (o.goOn()) {
    await sleep(await o.retryMs());
    if (await o.hasOffice()) {
      o.out({ type: "connection", connected: true });
      return true;
    }
  }
  return false;
}
