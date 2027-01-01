import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { recordTakenOffice, takenOffice } from "./taken-office.js";

const OFFICE = "wss://office.test/data-layer";
const ID = "01a2a9ba-c91e-7f31-bdf9-a258ab193c31";

test.each(["codex", "claude-code"])("the office a %s session took its handover through is found by the session's bare id or its whole one, whichever recorded it", async (source) => {
  for (const [recorded, asked] of [[`${source}:${ID}`, ID], [ID, `${source}:${ID}`]] as const) {
    const claudeDir = path.join(tempRoot(), "claude");
    expect(await takenOffice(claudeDir, asked)).toBeNull();
    await recordTakenOffice(claudeDir, recorded, OFFICE);
    expect(await takenOffice(claudeDir, asked)).toBe(OFFICE);
  }
});

test("an id that isn't a plain name is neither recorded nor read, whatever its source", async () => {
  const claudeDir = path.join(tempRoot(), "claude");
  for (const id of ["codex:../../config", "codex:", "", "codex:a:lead"]) {
    await recordTakenOffice(claudeDir, id, OFFICE);
    expect(await takenOffice(claudeDir, id)).toBeNull();
  }
});
