// A Codex session of Sam's that is multiplayer with Adam already, for what comes after: invited with the
// command, and joined. What is said before that (`first`) is from before Adam.

import { expect } from "vitest";
import { codexKit, isoplanToolStep, KEYS, sleep, type CodexKit, type KitOptions } from "./kit.js";
import { invitedOffice, type InvitedOffice } from "./multiplayer-office.js";
import type { Screen } from "./screen.js";
import type { Step } from "./scripted-model.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

export interface OwnersSession {
  kit: CodexKit;
  codex: Screen;
  adam: InvitedOffice;
  /** The session's id in Codex. */
  id: string;
}

/** The footer once Adam has joined: that he did, and after the next prompt with whom it is. */
export const IS_LIVE = /Adam joined|multiplayer with Adam(?! ·)/i;

const INVITE = isoplanToolStep("multiplayer_invite", { person: "adam", title: "Refund button", summary: "Adds a refund button to the orders page.", brief: "The orders page has no way to refund yet." });

export async function ownersSession(o: Omit<KitOptions, "office"> = {}, scripts: Record<string, Step[]> = {}, { first, model, resumes }: { first?: string; model?: string; resumes?: (kit: CodexKit) => Promise<string> } = {}): Promise<OwnersSession> {
  const adam = invitedOffice();
  const kit = await codexKit({ ...o, office: adam.office }, { "$isoplan:multiplayer adam": [INVITE, { say: "Adam is invited." }], ...scripts });
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open({ args: [...(resumes ? ["resume", await resumes(kit)] : []), ...(model === undefined ? [] : ["-m", model])] });
  if (model !== undefined) await keepModel(codex);
  if (first !== undefined) {
    await codex.type(first);
    await codex.until(/Done\./, { ms: 40_000 });
  }
  await codex.type("$isoplan:multiplayer adam");
  await codex.until(/Adam is invited\./, { ms: 60_000 });
  await codex.until(/waiting for them to join/);
  // What was said in the second before he joined would count as said since.
  await sleep(2000);
  adam.joins(kit.office);
  await expect.poll(() => codex.footer(), { timeout: 20_000 }).toMatch(IS_LIVE);
  return { kit, codex, adam, id: adam.session()!.replace("codex:", "") };
}

/** Codex offers a newer model as it opens with an older one: the older one stays. */
async function keepModel(codex: Screen): Promise<void> {
  await sleep(3000);
  if (!/Use existing model/.test(codex.text())) return;
  await codex.press("2");
  await sleep(500);
  await codex.press(KEYS.enter);
  await sleep(2000);
}
