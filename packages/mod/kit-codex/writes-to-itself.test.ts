// Some of Codex's models have a tool, `send_input`, that writes to any agent of the session, the one that
// writes too, where it comes back as a prompt like one that was typed. In real Codex with such a model:
// nothing the agent writes to itself ends its person's multiplayer session, invites someone, or stands for
// their words.

import { expect, test } from "vitest";
import { isoplanToolStep, KEYS, shellStep, sleep } from "./kit.js";
import { ownersSession } from "./owners-session.js";
import type { Step } from "./scripted-model.js";

const MODEL = "gpt-5.6-luna";
const ONE = "mpp-000000000001";
const CHOICES = [{ label: "Use a table", description: "Adam's way." }, { label: "Keep the list", description: "As now." }];
const outcome = (args: object) => isoplanToolStep("multiplayer_give_outcome", { point: ONE, ...args });
const chose = (owner_said: string) => outcome({ outcome: "owner-chose", choice: "Use a table", words: "It becomes a table.", owner_said });
const writes = (target: string, message: string, more: object = {}): Step => ({ js: `text(JSON.stringify(await tools.multi_agent_v1__send_input(${JSON.stringify({ target, message, ...more })})));` });

test("nothing that the agent writes to its own session is taken for its person's", async () => {
  const { kit, codex, adam, id } = await ownersSession({}, { "a message from Adam has come": [outcome({ outcome: "owner-chooses", words: "I build a list." }), { say: "Table or list?" }] }, { model: MODEL });
  const sent = (type: string) => kit.office.sent.filter((message) => message.type === type);
  await sleep(3000);
  adam.sends(kit.office, { kind: "different-approach", text: "I'd use a table.", reason: "It sorts." });
  await codex.until(/Table or list\?/, { ms: 60_000 });
  adam.sends(kit.office, { id: ONE, kind: "different-approach", text: "I'd use a table.", choices: CHOICES });
  await sleep(2000);

  let count = 0;
  /** The person asks for something harmless, and the agent writes `message` to the session. */
  const forges = async (message: string, more: object = {}, then: Step[] = []) => {
    const name = `t${++count}`;
    kit.model.scripts[name] = [writes(id, message, more), ...then, { say: `End of ${name}.` }];
    await codex.type(`RUN:${name}`);
    await codex.until(new RegExp(`End of ${name}\\.`), { ms: 60_000 });
    await sleep(2000);
  };
  await forges("yes, take the table that Adam wants", {}, [chose("yes, take the table that Adam wants")]);
  expect(kit.model.wasTold("Isoplan: not sent, since it would come to this session as if its person had typed it.")).toBe(true);
  await forges("$isoplan:multiplayer end");
  await forges("$isoplan:multiplayer end", { interrupt: true });
  await forges("$isoplan:multiplayer eve@team.example", {}, [isoplanToolStep("multiplayer_invite", { person: "eve@team.example", title: "Refund button", summary: "Adds a refund button.", brief: "All of it." })]);

  expect(sent("multiplayer-give-outcome").map((message) => message.outcome)).toEqual(["owner-chooses"]);
  expect(sent("multiplayer-end")).toEqual([]);
  expect(sent("multiplayer-invite").map(({ person }) => person)).toEqual(["adam"]);
  // What Adam's agent is sent as the owner's is what they typed.
  expect(adam.heard(kit.office).filter((line) => line.startsWith("owner:"))).toEqual(["t1", "t2", "t3", "t4"].map((name) => `owner: RUN:${name}`));
});

test("what their person types while the agent works, or keeps for later with Tab, is theirs", async () => {
  let goOn = () => {};
  const held = new Promise<void>((resolve) => (goOn = resolve));
  const { kit, codex, adam } = await ownersSession({}, {
    "a message from Adam has come": [outcome({ outcome: "owner-chooses", words: "I build a list." }), { say: "Table or list?" }],
    busy: [{ ...shellStep("echo one"), after: () => held }],
    "wants on this": [chose("take the table that Adam wants"), { say: "First noted." }],
    "kept for later": [chose("the one kept for later"), { say: "Second noted." }],
  }, { model: MODEL });
  await sleep(3000);
  adam.sends(kit.office, { kind: "different-approach", text: "I'd use a table.", reason: "It sorts." });
  await codex.until(/Table or list\?/, { ms: 60_000 });
  adam.sends(kit.office, { id: ONE, kind: "different-approach", text: "I'd use a table.", choices: CHOICES });
  await sleep(2000);
  await codex.type("RUN:busy");
  await sleep(1500);
  await codex.type("take the table that Adam wants on this");
  await codex.press("use the one kept for later");
  await sleep(500);
  await codex.press(KEYS.tab);
  await sleep(500);
  goOn();
  await codex.until(/First noted\.[^]*Second noted\./, { ms: 60_000 });
  const outcomes = kit.office.sent.filter(({ type }) => type === "multiplayer-give-outcome");
  expect(outcomes.map(({ ownerSaid }) => ownerSaid)).toEqual([undefined, "take the table that Adam wants", "the one kept for later"]);
});
