// The repo of a session that is open is added to the office, by its person or an admin on the floor: every
// session in that repo says that it is there without being typed in again, whether it had a prompt or none.

import { expect, test } from "vitest";
import { adminOffice } from "./admin-office.js";
import { codexKit, KEYS } from "./kit.js";
import type { Screen } from "./screen.js";
import { choose } from "./work-menus.js";

const SOON = { ms: 15_000 };

async function open() {
  const office = adminOffice([]);
  const kit = await codexKit({ background: true, approvals: "on-request", office: { answer: office.answer } });
  const addsRepo = async (codex: Screen) => {
    await codex.type("$isoplan:repos");
    await choose(codex, "Add");
    await expect.poll(() => office.changes).toEqual(["/repos/approve github.com/team/app"]);
    await codex.press(KEYS.esc);
  };
  return { kit, office, addsRepo };
}

async function worked(codex: Screen): Promise<Screen> {
  await codex.type("hello");
  await codex.until(/Done\./, { ms: 30_000 });
  return codex;
}

test("a repo added from a session that has no prompt shows there, and in one that had some", async () => {
  const { kit, addsRepo } = await open();
  const [had, fresh] = [await worked(await kit.open()), await kit.open()];
  await addsRepo(fresh);
  await had.until(/Isoplan\s+Acme ✓/, SOON);
  await fresh.until(/Isoplan\s+Acme (ready|✓)/, SOON);
});

test("a repo added from a session that had a prompt shows there", async () => {
  const { kit, addsRepo } = await open();
  const codex = await worked(await kit.open());
  await addsRepo(codex);
  await codex.until(/Isoplan\s+Acme ✓/, SOON);
});

test("one that an admin adds on the floor shows in both", async () => {
  const { kit, office } = await open();
  const [had, fresh] = [await worked(await kit.open()), await kit.open()];
  office.repos.push("github.com/team/app");
  kit.office.reposSaved();
  await had.until(/Isoplan\s+Acme ✓/, SOON);
  await fresh.until(/Isoplan\s+Acme ready/, SOON);
});
