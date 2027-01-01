// Isoplan's settings in a real Codex: with the arrow keys where Codex shows menus, and as a numbered list
// where its approvals are off. The model has no part in either.

import { expect, test } from "vitest";
import { adminOffice } from "./admin-office.js";
import { codexKit, KEYS, shellStep, type KitOptions } from "./kit.js";
import type { Screen } from "./screen.js";
import type { Step } from "./scripted-model.js";
import { choose, chooseByNumber, codeShown, leave } from "./work-menus.js";

async function open(o: KitOptions, scripts: Record<string, Step[]> = {}) {
  const office = adminOffice();
  // As an office does, it says who invites this person, even no one: with a footer of their own a first prompt waits for that.
  const replies = { runner: () => ({ type: "multiplayer-invitations", waiting: [], joinsFromSession: true }) };
  const kit = await codexKit({ office: { answer: office.answer, replies }, ...o }, scripts);
  const codex = await kit.open();
  return { kit, codex, office };
}

const opened = async (codex: Screen, command: string, shows: RegExp) => {
  await codex.type(command);
  await codex.until(shows);
};

test.for(["on-request", "auto-review", "granular"] as const)("a person is invited and a repo added with the arrow keys, no code asked for (%s)", async (approvals) => {
  const { kit, codex, office } = await open({ approvals });
  await opened(codex, "$isoplan:people", /Invite someone/);
  await choose(codex, "Invite someone");
  await codex.until(/Their email/);
  await codex.press("kim@team.com");
  await codex.press(KEYS.enter);
  await codex.until(/acme\.example\/invite\/k/);
  // Codex shows the line to type again: back to the choices, then out.
  await leave(codex);
  await codex.until(/Invite someone/);
  await leave(codex);
  // The link is still there to copy.
  await codex.until(/Blocked by hook[^]*acme\.example\/invite\/k/);

  await opened(codex, "$isoplan:repos", /Add repo/);
  await choose(codex, "Add repo");
  await choose(codex, "Acme");
  await choose(codex, "Type a repo");
  await codex.until(/Git remote URL, or host\/owner\/repo/);
  await codex.press("github.com/team/api");
  await codex.press(KEYS.enter);
  await choose(codex, "Add");
  await expect.poll(() => office.changes).toEqual(["/people/invite kim@team.com", "/repos/approve github.com/team/api"]);
  await leave(codex);
  expect(codex.text()).not.toMatch(/to confirm/);
  expect(kit.model.requests).toEqual([]);
});

test.for(["never", "granular-without-menus"] as const)("where Codex shows no menus, both are done with numbers, each change with a code that is good once (%s)", async (approvals) => {
  const { kit, codex, office } = await open({ approvals, footer: false });
  await opened(codex, "$isoplan:people", /Invite someone/);
  await chooseByNumber(codex, "Invite someone");
  await codex.until(/Type it, or a number/);
  await codex.type("kim@team.com");
  const code = await codeShown(codex);
  expect(office.changes).toEqual([]);
  await codex.type(code);
  await codex.until(/acme\.example\/invite\/k/);
  await codex.type(code);
  await codex.until(/That code has run out/);

  await opened(codex, "$isoplan:repos", /Add repo/);
  await chooseByNumber(codex, "Add repo");
  await chooseByNumber(codex, "Acme · admin");
  await chooseByNumber(codex, "Type a repo");
  await codex.until(/host\/owner\/repo/);
  await codex.type("github.com/team/api");
  await chooseByNumber(codex, "Add\\s");
  await codex.type(await codeShown(codex));
  await expect.poll(() => office.changes).toEqual(["/people/invite kim@team.com", "/repos/approve github.com/team/api"]);
  expect(kit.model.requests).toEqual([]);

  // Anything else is for the agent, and closes the list.
  await codex.type("hello");
  await codex.until(/Done\./);
  await codex.type("1");
  await expect.poll(() => kit.model.requests.length).toBe(2);
});

test("a list and its code are gone with the session's window, and don't follow it into a new session", async () => {
  const { kit, codex, office } = await open({ footer: false });
  await codex.type("hello");
  await codex.until(/Done\./);
  const toCode = async (screen: Screen) => {
    await opened(screen, "$isoplan:people", /Invite someone/);
    await chooseByNumber(screen, "Invite someone");
    await screen.until(/Type it, or a number/);
    await screen.type("kim@team.com");
    return codeShown(screen);
  };
  const code = await toCode(codex);
  await codex.type("/new");
  await codex.until(/Where should the new conversation run/);
  await codex.press(KEYS.enter);
  await codex.ready();
  await codex.type(code);
  await expect.poll(() => kit.model.wasTold(code)).toBe(true);

  expect(await codex.quit()).toBe(true);
  const again = await kit.open({ args: ["resume", "--last"] });
  const second = await toCode(again);
  expect(await again.quit()).toBe(true);
  const last = await kit.open({ args: ["resume", "--last"] });
  await last.type(second);
  await expect.poll(() => kit.model.wasTold(second)).toBe(true);
  expect(office.changes).toEqual([]);
});

test("a command typed while the agent works stops it, as Codex does then: the person and the office are told so, and it goes on when asked", async () => {
  let goOn = () => {};
  const waits = new Promise<void>((resolve) => (goOn = resolve));
  const { kit, codex } = await open({ footer: false }, { long: [{ ...shellStep("echo on"), after: () => waits }] });
  await codex.type("RUN:long");
  const statuses = () => [...kit.office.agents().values()].map(({ status }) => status);
  await expect.poll(statuses, { timeout: 20_000 }).toEqual(["working"]);
  await codex.type("$isoplan:settings");
  goOn();
  await codex.until(/Your agent stopped for this/);
  await expect.poll(statuses, { timeout: 20_000 }).not.toContain("working");
  await codex.type("go on");
  await codex.until(/go on[^]*Done\./);
});
