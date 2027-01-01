// An owner's Codex session that Adam has joined (isoplan-app#530), whose agent and Kim's, another computer's,
// changed the same lines (isoplan-app#490), in real Codex: what is said in it stays in it, and what comes at
// the same moment of the conflict, from Adam, and for the person, all arrives, once, as what it is.

import { expect, test } from "vitest";
import { agreeStep, lineStep, PROPOSED, withKim, type WithKim } from "./conflict-with-kim.js";
import { handoverOffice } from "./handover-office.js";
import { invitationOffice } from "./invitation-office.js";
import { isoplanToolStep, shellStep, sleep } from "./kit.js";
import { invitedOffice, type InvitedOffice } from "./multiplayer-office.js";
import { IS_LIVE } from "./owners-session.js";
import type { Screen } from "./screen.js";
import type { Step } from "./scripted-model.js";

/** Longer than Codex takes to look for a queued line, which is every ten seconds in a window of its own. */
const LOOKED_MS = 12_000;
const [KIMS, MINE, BOTH] = ["line 10, Kim's", "line 10, Sam's", "line 10, both's"];
const EDIT = lineStep("line 10", MINE);
const flat = (codex: Screen) => codex.text(true).replace(/\s+/g, " ");
const times = (text: string, of: string) => text.split(of).length - 1;
const used = isoplanToolStep("multiplayer_give_outcome", { point: "mpp-000000000001", outcome: "used", words: "It takes the settled ones." });
const INVITE = isoplanToolStep("multiplayer_invite", { person: "adam", title: "Refund button", summary: "Adds a refund button to the orders page.", brief: "The orders page has no way to refund yet." });
/** What Adam's agent sends, and what the owner's writes about the conflict, which repeats it. */
const ADAMS = "You can't refund an order that hasn't settled.";
const REPEATS = { ...PROPOSED, title: "Adam's settled rule", summary: "Adam says only settled orders.", why: "Adam, who looks on, says so." };
const RESOLVED = "Conflict resolved with Kim's agent · cart.ts · medium";

interface Together extends WithKim {
  codex: Screen;
  adam: InvitedOffice;
  /** A handover of Kim's and an invitation of someone else's come for the person. */
  moreWaits(): void;
}

async function together(scripts: (w: Together) => Record<string, Step[]>): Promise<Together> {
  const adam = invitedOffice();
  const made = {} as Together;
  const w = await withKim({ office: adam.office }, () => ({ "$isoplan:multiplayer adam": [INVITE, { say: "Adam is invited." }], ...scripts(made) }));
  const codex = await w.kit.open({ cols: 120 });
  Object.assign(made, w, {
    codex,
    adam,
    moreWaits() {
      handoverOffice().wait(w.kit.office, { title: "Voucher fix", brief: "The voucher is off.", repos: [{ path: ".", remote: "https://github.com/team/app.git", branch: "isoplan/handoff/h7k2", commit: "0".repeat(40) }] });
      invitationOffice().invites(w.kit.office);
    },
  });
  await codex.type("$isoplan:multiplayer adam");
  await codex.until(/Adam is invited\./, { ms: 60_000 });
  await codex.until(/waiting for them to join/);
  await sleep(2000);
  adam.joins(w.kit.office);
  await expect.poll(() => codex.footer(), { timeout: 20_000 }).toMatch(IS_LIVE);
  return made;
}

const words = Object.values({ title: REPEATS.title, summary: REPEATS.summary, why: REPEATS.why });

test("all of it at one moment while the agent works: it has the conflict and Adam's message once each, Kim's side gets none of its words, and the person reads every line of it, on a wide window and a narrow one", async () => {
  let given = "";
  const w = await together((made) => ({
    edit: [
      EDIT,
      {
        ...shellStep("echo on"),
        async after() {
          await made.edited();
          await made.bothEdited("codex");
          made.adam.sends(made.kit.office, { kind: "blocker", text: ADAMS, reason: "The payment API refuses it." });
          made.moreWaits();
          await sleep(1500);
        },
      },
      lineStep(MINE, BOTH),
      agreeStep(REPEATS),
      used,
      {
        say: "All done.",
        async after() {
          await expect.poll(async () => (given += (await made.kim.given()).join("\n")).length, { timeout: 60_000 }).toBeGreaterThan(0);
          made.kim.clone.change(KIMS, BOTH);
          await made.kim.says({ outcome: "agree", file: "src/cart.ts" });
          await sleep(1500);
        },
      },
    ],
  }));
  const { codex, kit, kim, adam } = w;
  await kim.edited("line 10", KIMS);
  await codex.type("RUN:edit");
  await codex.until(/All done\./, { ms: 90_000 });
  await codex.until(/Hook · Isoplan · Conflict resolved with/);
  const input = JSON.stringify(kit.model.requests.at(-1)!.input);
  expect([times(input, "git can't merge the two"), times(input, "The payment API refuses it.")]).toEqual([1, 1]);
  expect(kit.model.toolOutputs().join("\n")).toMatch(/Proposed to Kim's agent\.[^]*none of what you wrote/);
  const read = (await kim.read()).join("\n");
  expect(read).toContain("Conflict resolved with Sam's agent · cart.ts · medium");
  for (const said of [...words, ADAMS]) expect(given + read).not.toContain(said);
  const screen = flat(codex);
  expect([times(screen, `Hook · Isoplan · ${RESOLVED}`), times(screen, `Adam: You can't do that. ${ADAMS}`)]).toEqual([1, 1]);
  // Nothing of the conflict was passed on to Adam.
  expect(adam.heard(kit.office).join("\n")).not.toMatch(/Isoplan|git can't merge/);
  await sleep(LOOKED_MS);
  expect(kit.model.requests.at(-1)!.input).toEqual(JSON.parse(input));

  const toActOn = [/Multiplayer with Adam/, /Handover from Kim/, /Adam invites you/];
  const reads = (parts: RegExp[]) => {
    for (const part of parts) expect(codex.footer().replace(/\s+/g, " ")).toMatch(part);
  };
  reads([...toActOn, /Conflict resolved/]);
  await codex.resize(50, 42);
  await sleep(2500);
  // What is done gives way there: the conversation has it.
  reads(toActOn);
});

test("a proposal of Kim's and a message of Adam's for an agent that has stopped: it is started for both, has each once, and Adam hears nothing of the conflict but what the agent says", async () => {
  const w = await together((made) => {
    // Whichever comes first starts it, and the other is with it by its first step.
    const both: Step[] = [
      { ...shellStep("echo looked"), after: () => sleep(1500) },
      lineStep(MINE, BOTH),
      agreeStep({ outcome: "agree", file: "src/cart.ts" }),
      used,
      { say: "Saw to both.", after: async () => void (await expect.poll(() => made.office.state, { timeout: 40_000 }).toBe("resolved")) },
    ];
    return { edit: [EDIT], "a message from Adam has come": both, "Your agent is settling it": both };
  });
  const { codex, kit, kim, adam, office } = w;
  await codex.type("RUN:edit");
  await w.edited();
  await expect.poll(() => [...kit.office.agents().values()][0]?.status, { timeout: 30_000 }).toBe("idle");
  await sleep(1000);
  await kim.edited("line 10", KIMS);
  await w.bothEdited("kim");
  await expect.poll(async () => (await kim.given()).length, { timeout: 30_000 }).toBe(1);
  kim.clone.change(KIMS, BOTH);
  adam.sends(kit.office, { kind: "blocker", text: ADAMS, reason: "The payment API refuses it." });
  expect(await kim.says({ ...PROPOSED, why: "KIMS-WHY" })).not.toHaveProperty("failed");
  await expect.poll(() => office.state, { timeout: 90_000 }).toBe("resolved");
  await codex.until(/Hook · Isoplan · Conflict resolved with/, { ms: 40_000 });
  await sleep(LOOKED_MS);
  const input = JSON.stringify(kit.model.requests.at(-1)!.input);
  expect([times(input, "KIMS-WHY"), times(input, "The payment API refuses it.")]).toEqual([1, 1]);
  const heard = adam.heard(kit.office).join("\n");
  expect(heard).not.toMatch(/Isoplan|git can't merge|KIMS-WHY/);
  expect(heard).toContain("agent: Saw to both.");
  expect(kit.office.sent.filter(({ type }) => type === "multiplayer-give-outcome")).toHaveLength(1);
});
