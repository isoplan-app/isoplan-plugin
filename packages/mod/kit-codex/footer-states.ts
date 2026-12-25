// A real Codex whose footer shows Isoplan's drawing of any state a test names (footer-states-server.ts).

import fs from "node:fs";
import path from "node:path";
import { build } from "rolldown";
import type { Shown } from "../src/codex/thread/shown.js";
import { codexKit, type CodexKit, type KitOptions } from "./kit.js";
import type { Screen } from "./screen.js";
import type { Step } from "./scripted-model.js";

export interface FooterStates {
  kit: CodexKit;
  codex: Screen;
  /** The rows of the footer in `state`, in a window of this size, once Codex has drawn it. */
  rows(state: Partial<Shown>, size?: { cols: number; rows: number }): Promise<string[]>;
  /** Which menu the session would get, and what Codex said of its approvals. */
  seen(): { menu: string; approvals: string; reviewer: string };
}

export async function footerStates(o: KitOptions = {}, scripts: Record<string, Step[]> = {}): Promise<FooterStates> {
  const kit = await codexKit({ ...o, office: false, app: false, hooks: "none" }, scripts);
  const { codexHome, claudeDir } = kit.computer;
  const [installed] = fs.globSync("plugins/cache/**/dist/codex.js", { cwd: codexHome });
  if (!installed) throw new Error("the plugin isn't where Codex keeps those it installed");
  await build({ platform: "node", cwd: import.meta.dirname, logLevel: "warn", input: "footer-states-server.ts", output: { format: "esm", codeSplitting: false, file: path.join(codexHome, installed) } });
  const show = ({ offices, waiting, pairings, ...rest }: Partial<Shown>) => {
    const file = path.join(claudeDir, "footer-state.json");
    fs.writeFileSync(`${file}.new`, JSON.stringify({ ...rest, offices: [...(offices ?? [])], waiting: [...(waiting ?? [])], pairings: [...(pairings ?? [])] }));
    fs.renameSync(`${file}.new`, file);
  };
  show({ doing: "opening" });
  const codex = await kit.open();
  await codex.until(/Isoplan\s+opening/);
  let n = 0;
  return {
    kit,
    codex,
    async rows(state, size) {
      // Between two states comes one of its own, so what is on the screen after it is the one asked for.
      const between = `state ${++n} `;
      show({ doing: between });
      if (size) await codex.resize(size.cols, size.rows);
      await codex.until(new RegExp(`Isoplan\\s+${between}`));
      show(state);
      await codex.until(new RegExp(`^(?![^]*Isoplan\\s+${between})[^]*Isoplan`));
      // Under it are Codex's own hints, in a window with room for them.
      return codex
        .footer()
        .split("\n")
        .filter((row) => row && !/\? for shortcuts|← for agents/.test(row));
    },
    seen: () => JSON.parse(fs.readFileSync(path.join(claudeDir, "footer-seen.json"), "utf8")) as ReturnType<FooterStates["seen"]>,
  };
}
