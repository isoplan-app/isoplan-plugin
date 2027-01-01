// An invitation to a multiplayer session, for a person whose Codex has a footer of their own, so none of
// Isoplan's words under the prompt: it is a menu by itself, in a new window or before their first prompt.

import { expect, test } from "vitest";
import { BRIEF, invitationOffice } from "./invitation-office.js";
import { codexKit, KEYS, sleep, type KitOptions } from "./kit.js";
import { tellWhereCodexIs } from "./where-codex-is.js";
import { choose, leave } from "./work-menus.js";

async function invited(o: KitOptions = {}) {
  const adam = invitationOffice();
  const kit = await codexKit({ approvals: "on-request", footer: false, office: adam.options, ...o });
  await tellWhereCodexIs(kit.computer);
  adam.invites(kit.office);
  // The office's word of it has reached Isoplan's app before the window opens.
  await sleep(2000);
  return { adam, kit, codex: await kit.open() };
}

test("$isoplan:menu typed first of all in a new session shows it", async () => {
  const { codex } = await invited();
  await codex.type("$isoplan:menu");
  await codex.until(/Join to talk/);
  expect(codex.text()).not.toMatch(/Multiplayer invitations/);
});

test("it comes before their first prompt goes on, and joined there, the agent has the brief beside what they typed", async () => {
  const { adam, kit, codex } = await invited();
  await codex.type("Fix the login");
  await codex.until(/Join to talk/);
  await codex.press(KEYS.enter);
  await codex.until(/Joined Adam[^]*Done\./);
  expect(adam.session()).not.toBeNull();
  expect([kit.model.wasTold("Fix the login"), kit.model.wasTold(BRIEF)]).toEqual([true, true]);
});

test("in a window of Codex's background server it comes by itself; joined there, the session begins with the brief; closed there, their first prompt goes on", async () => {
  const { adam, kit, codex } = await invited({ background: true });
  await codex.until(/Join to talk/);
  await leave(codex);
  await codex.type("Fix the login");
  await codex.until(/Done\./);
  expect([adam.session(), kit.model.wasTold(BRIEF)]).toEqual([null, false]);

  const next = await kit.open();
  await choose(next, "Join");
  await next.until(/Joined Adam[^]*Join the multiplayer session\.[^]*Done\./);
  expect(adam.session()).not.toBeNull();
  expect(kit.model.wasTold(BRIEF)).toBe(true);
});

test("with approvals off Codex shows no menu: a line says how to join, and their prompt goes on", async () => {
  const { adam, codex } = await invited({ approvals: "never" });
  await codex.type("Fix the login");
  await codex.until(/Adam invites you · Refund button: to join, open a new Codex session in app and[^]*Done\./);
  expect(adam.session()).toBeNull();
});
