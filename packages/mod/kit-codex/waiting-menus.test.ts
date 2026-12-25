// A handover that waits, beside taking it: reminding and rejecting with the footer's numbers, and the menu
// for a person who has a footer of their own, in a new window by itself, else before their first prompt.

import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { codexKit, KEYS, sleep, type CodexKit, type KitOptions } from "./kit.js";
import { tellWhereCodexIs } from "./where-codex-is.js";
import { choose, leave } from "./work-menus.js";

const HANDOVER = { id: "h7k2", from: "Kim", code: "K4P9-2QXA", project: "github.com/team/app", linkSecret: "s".repeat(32), task: false, title: "Fix the vouchers" };
/** `rejected` says that the office takes a Reject. */
const waits = ({ office }: CodexKit, ...waiting: object[]) => office.sayToApp({ type: "handovers", v, waiting, given: [], took: [], rejected: [] });

async function open(o: KitOptions) {
  const kit = await codexKit(o);
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  return { kit, codex };
}

test("2 hides the handover until the time that is picked, and 3 rejects it, before anything was asked of the session", async () => {
  const { kit, codex } = await open({ approvals: "on-request" });
  await codex.until(/Isoplan\s+(ready|Acme)/);
  waits(kit, HANDOVER);
  await sleep(2000);
  await codex.type("2");
  await choose(codex, "15 min");
  await expect.poll(() => kit.app.log(), { timeout: 10_000 }).toMatch(/hidden until/);
  waits(kit, HANDOVER, { ...HANDOVER, id: "h8k3", code: "M3TR-7VWB", title: "Fix the totals" });
  await sleep(1500);
  await codex.type("3");
  // The one that is hidden isn't the one rejected.
  await codex.until(/Fix the totals/);
  await choose(codex, "Yes, reject");
  await expect.poll(() => kit.office.sent.filter(({ type }) => type === "handover-reject"), { timeout: 10_000 }).toMatchObject([{ id: "h8k3" }]);
  expect(kit.model.requests).toEqual([]);
});

test.for(["on-request", "auto-review"] as const)("with a footer of their own, a new window shows it by itself, and what is picked there is typed for them (%s)", async (approvals) => {
  const { kit, codex } = await open({ approvals, footer: false, background: true });
  waits(kit, HANDOVER);
  await codex.until(/Fix the vouchers[^]*Take it/);
  expect(codex.text()).not.toMatch(/Settings/);
  await codex.press(KEYS.enter);
  // The command, or Isoplan's answer to it: this office has nothing to give.
  await codex.until(/› \$isoplan:take K4P9-2QXA|Blocked by hook/);
  expect(codex.text()).not.toMatch(/Take it/);
});

test("closed there, it doesn't open again, and the first prompt goes straight on", async () => {
  const { kit, codex } = await open({ approvals: "on-request", footer: false, background: true });
  waits(kit, HANDOVER);
  await codex.until(/Fix the vouchers[^]*Take it/);
  await leave(codex);
  await sleep(10_000);
  expect(codex.text()).not.toMatch(/Take it/);
  await codex.type("Fix the login");
  await codex.until(/Done\./);
  expect(kit.model.wasTold("Fix the login")).toBe(true);
  expect(kit.model.wasTold("vouchers")).toBe(false);
});

test("a window of its own, which Codex tells nobody of, shows it before the first prompt; with approvals off a line says how to take it", async () => {
  const menus = await open({ approvals: "on-request", footer: false });
  waits(menus.kit, HANDOVER);
  await menus.codex.type("Fix the login");
  await choose(menus.codex, "Remind me later");
  await choose(menus.codex, "1 hour");
  await menus.codex.until(/Done\./);
  expect(menus.kit.app.log()).toMatch(/hidden until/);

  const none = await open({ approvals: "never", footer: false });
  waits(none.kit, HANDOVER);
  await none.codex.type("Fix the login");
  await none.codex.until(/\$isoplan:take K4P9-2QXA/);
  await none.codex.until(/Done\./);
  expect(none.kit.model.wasTold("K4P9-2QXA")).toBe(false);
});
