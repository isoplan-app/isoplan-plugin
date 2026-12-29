import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../../data-layer/fixture.js";
import { profileDir } from "../../profile/folder.js";
import { madeUpCounts } from "../../profile/made-up-counts.js";
import { writeSent } from "../../profile/sent-file.js";
import { writeHistory } from "../files.js";
import { codexDaysOfDefaultFolder } from "./whose-codex.js";

test("a day the default folder sent counts as Codex's when its history has Codex on it, also one it holds no longer, which may not have been taken back", async () => {
  const home = tempRoot();
  const folder = profileDir(path.join(home, ".claude"));
  const { history } = madeUpCounts({ "claude-code": { from: "2026-12-01", days: { "2026-12-01": {}, "2026-12-02": {} } }, codex: { from: "2026-12-02", days: { "2026-12-02": {}, "2026-12-04": {} } } }, new Date("2026-12-04T12:00:00"));
  history.agents.codex!.emptied = ["2026-12-03"];
  await writeHistory(folder, history);
  const other = path.join(home, "work");
  // Counted there and never sent.
  expect(await codexDaysOfDefaultFolder(other, home)).toEqual(new Set());
  await writeSent(folder, { connection: "one since replaced", ticks: null, nextSeconds: 3600, days: { "2026-12-01": "a", "2026-12-02": "b", "2026-12-03": "c" } });
  expect(await codexDaysOfDefaultFolder(other, home)).toEqual(new Set(["2026-12-02", "2026-12-03"]));
  expect(await codexDaysOfDefaultFolder(path.join(home, ".claude"), home)).toEqual(new Set());
});
