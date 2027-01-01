// A person with more than one CODEX_HOME, and more than one config folder: each session is counted once, by one of them.

import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../../data-layer/fixture.js";
import { codexFilesPath } from "../../codex/install/files-record.js";
import { copiedAs, runnerAppDir } from "../../install/runner-copy.js";
import { profileDir } from "../../profile/folder.js";
import { writeSent } from "../../profile/sent-file.js";
import { readTotals } from "../files.js";
import { countHere } from "../main.js";
import { A_DAY, DAY, type Line, NEXT_DAY, oneReply, subagentHead, uuid } from "./fixture.js";

afterEach(() => void vi.unstubAllEnvs());

function computer() {
  const home = fs.realpathSync(tempRoot());
  const codexHome = (name: string) => path.join(home, name);
  const claudeDir = (name: string) => {
    fs.mkdirSync(path.join(home, name, "projects"), { recursive: true });
    return path.join(home, name);
  };
  return {
    codexHome,
    /** A session of one reply in a CODEX_HOME, on the day `minutes` after noon falls on, or of these `lines`. */
    session(codex: string, id: string, minutes = 0, lines: Line[] = oneReply(id, minutes)) {
      const day = minutes < A_DAY ? DAY : NEXT_DAY;
      const file = path.join(codexHome(codex), "sessions", ...day.split("-"), `rollout-${day}T12-00-00-${id}.jsonl`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, lines.map((l) => JSON.stringify(l) + "\n").join(""));
      const last = new Date(lines.at(-1)!.timestamp as string);
      fs.utimesSync(file, last, last);
    },
    /** The plugin was opened in the Codex of these homes, with this config folder. */
    knows(claude: string, ...codex: string[]) {
      const file = codexFilesPath(claudeDir(claude));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(Object.fromEntries(codex.map((name) => [codexHome(name), { plugin: home, codex: null }]))));
    },
    /** Isoplan's app is installed in the default folder; the function returned takes it away. */
    installed(): () => void {
      const app = runnerAppDir(claudeDir(".claude"));
      fs.mkdirSync(path.join(app, "dist"), { recursive: true });
      fs.copyFileSync(path.join(modDir, "config.json"), path.join(app, "config.json"));
      const counter = path.join(app, copiedAs("dist/count-usage.js"));
      fs.writeFileSync(counter, "");
      return () => fs.rmSync(counter);
    },
    /** Counts for a config folder, whose app runs with CODEX_HOME `codex`: the Codex sessions it has, by the day they `started`, or on each day they were `active`. */
    async count(claude: string, codex = ".codex", as: "started" | "active" = "started") {
      vi.stubEnv("CODEX_HOME", codexHome(codex));
      const folder = profileDir(claudeDir(claude));
      expect(await countHere({ appDir: modDir, claudeDir: claudeDir(claude), home, folder, log: () => {} })).toBe("counted");
      const { days } = (await readTotals(folder, () => {}))!;
      return Object.fromEntries(Object.entries(days).flatMap(([day, d]) => (d.agents.codex?.[as] ? [[day, d.agents.codex[as]]] : [])));
    },
    sent: (claude: string, days: string[]) => writeSent(profileDir(claudeDir(claude)), { connection: "a", ticks: null, nextSeconds: 3600, days: Object.fromEntries(days.map((day) => [day, "x"])) }),
  };
}

test("every CODEX_HOME the plugin was opened in is counted, a session in two of them once, whichever Codex started the app", async () => {
  const c = computer();
  c.session(".codex", uuid(0, 1));
  c.session("codex-work", uuid(0, 2));
  // Its folder was copied.
  c.session("codex-work", uuid(0, 1));
  expect(await c.count(".claude")).toEqual({ [DAY]: 1 });
  c.knows(".claude", ".codex", "codex-work");
  expect(await c.count(".claude")).toEqual({ [DAY]: 2 });
  expect(await c.count(".claude", "codex-work")).toEqual({ [DAY]: 2 });
  // Taken out of one of them, its days go on.
  c.knows(".claude", ".codex");
  c.session("codex-work", uuid(A_DAY, 3), A_DAY);
  expect(await c.count(".claude")).toEqual({ [DAY]: 2, [NEXT_DAY]: 1 });
});

test("a CODEX_HOME for work, that only the config folder for work knows, is counted there, and the person's own by the default folder alone", async () => {
  const c = computer();
  const uninstall = c.installed();
  c.session(".codex", uuid(0, 1));
  c.session("codex-work", uuid(0, 2));
  c.knows("claude-work", ".codex", "codex-work");
  // Which ones the default folder counts isn't known before its first count.
  expect(await c.count("claude-work", "codex-work")).toEqual({});
  expect(await c.count(".claude")).toEqual({ [DAY]: 1 });
  expect(await c.count("claude-work", "codex-work")).toEqual({ [DAY]: 1 });

  // The default folder's stopped, and the day it sent is left out of its own CODEX_HOME alone.
  await c.sent(".claude", [DAY]);
  uninstall();
  for (const home of [".codex", "codex-work"]) c.session(home, uuid(A_DAY, home.length), A_DAY);
  expect(await c.count("claude-work", "codex-work")).toEqual({ [DAY]: 1, [NEXT_DAY]: 2 });

  // It counts again, and now knows both.
  c.installed();
  c.knows(".claude", ".codex", "codex-work");
  expect(await c.count(".claude")).toEqual({ [DAY]: 2, [NEXT_DAY]: 2 });
  expect(await c.count("claude-work", "codex-work")).toEqual({});
});

test("a CODEX_HOME for work that was copied from the person's own: the sessions copied with it are counted by the default folder alone", async () => {
  const c = computer();
  const uninstall = c.installed();
  for (const home of [".codex", "codex-work"]) c.session(home, uuid(0, 1));
  c.session("codex-work", uuid(0, 2));
  c.knows("claude-work", "codex-work");
  expect(await c.count(".claude")).toEqual({ [DAY]: 1 });
  expect(await c.count("claude-work", "codex-work")).toEqual({ [DAY]: 1 });

  await c.sent(".claude", [DAY]);
  uninstall();
  expect(await c.count("claude-work", "codex-work")).toEqual({ [DAY]: 1 });
});

test("a session that went on in one of two copies of a CODEX_HOME is counted as it went on, whichever Codex started the app", async () => {
  const c = computer();
  const began = oneReply(uuid(0, 1), 0);
  const wentOn = [...began, ...oneReply(uuid(0, 1), A_DAY).slice(1).map((l) => ({ ...l, payload: { ...l.payload, response_id: "r2" } }))];
  c.session(".codex", uuid(0, 1), 0, began);
  c.session("codex-work", uuid(0, 1), 0, wentOn);
  c.knows(".claude", ".codex", "codex-work");
  for (const startedBy of [".codex", "codex-work"]) expect(await c.count(".claude", startedBy, "active")).toEqual({ [DAY]: 1, [NEXT_DAY]: 1 });
});

test("a session whose subagent worked in a copy of its CODEX_HOME is one session that day", async () => {
  const c = computer();
  c.session(".codex", uuid(0, 1));
  c.session("codex-work", uuid(5, 2), 5, [subagentHead(uuid(5, 2), 5, uuid(0, 1), uuid(0, 1)), ...oneReply(uuid(5, 2), 5).slice(1)]);
  c.knows(".claude", ".codex", "codex-work");
  expect(await c.count(".claude", ".codex", "active")).toEqual({ [DAY]: 1 });
});
