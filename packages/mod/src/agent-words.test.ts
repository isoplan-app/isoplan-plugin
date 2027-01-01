import { expect, test } from "vitest";
import { agentWords, CLAUDE_CODE_WORDS as claude, CODEX_WORDS as codex, type AgentWords } from "./agent-words.js";
import { REFUSED } from "./ask/ask.js";
import { dialogText } from "./connect/connect.js";
import { NOT_CONNECTED_SENTENCE, NOT_CONNECTED_STATUS, START_URL } from "./connect/not-connected.js";
import { resultSentence } from "./connect/status.js";
import { NEEDS_PAIRING } from "./handoff/connection.js";
import { handedOverText } from "./handoff/handed-over-text.js";
import { notPairedText, SETTINGS_OPENED_TEXT } from "./hooks/band.js";
import { INTRODUCE_TEXT } from "./hooks/register.js";
import { KEYS_ONLY_TEXT } from "./pipe/server.js";
import { RUNNER_TOO_OLD_TEXT } from "./settings/main.js";
import { commandWaitsText } from "./settings/menu/text.js";

const CODE = "K4P9-2QXA";

test("Claude Code's words are the ones its sessions say", () => {
  expect(claude.connectGuideUrl).toBe("https://docs.isoplan.app/guides/connect-claude-code");
  expect(NOT_CONNECTED_STATUS).toBe(`not connected · start an office at ${START_URL}, or open your team's office and press ${claude.connectButton}`);
  expect(NOT_CONNECTED_SENTENCE).toBe(`This computer isn't connected to an Isoplan office yet. Start one at ${START_URL}, or open your team's office in the browser and press ${claude.connectButton}.`);
  expect(notPairedText("Acme")).toBe(`This computer isn't connected to Acme: press ${claude.connectButton} on the floor.`);
  expect(dialogText("acme.test", { person: "Ada", email: "ada@acme.test" }, false)).toContain(`Only connect if you just pressed ${claude.connectButton} there.`);
  expect(resultSentence(null, "acme.test")).toContain(`then type ${claude.connectCommand} to check.`);
  expect(resultSentence({ kind: "connected", email: null }, "acme.test")).toBe(`Connected to acme.test. New ${claude.name} sessions on this computer in its repos report to it from now on.`);
  expect(INTRODUCE_TEXT).toBe(`hand work over with ${claude.handoverCommand}, and change repos and people with ${claude.settingsCommand}`);
  expect(SETTINGS_OPENED_TEXT).toBe(`Settings are open ${claude.menuPlace}.`);
  expect(commandWaitsText(claude, "shop", "Acme")).toBe("shop isn't in Acme yet: add it in the Isoplan band above the prompt.");
  expect(KEYS_ONLY_TEXT).toBe(claude.settingsByThePersonAlone);
  expect(RUNNER_TOO_OLD_TEXT).toBe(`Isoplan on this computer needs updating before settings change here: ${claude.reload}, or change them on the floor.`);
  expect([REFUSED["not-paired"], REFUSED["pairing-ended"], NEEDS_PAIRING]).toEqual([claude.askNotPaired, claude.askPairingEnded, claude.handoverNotPaired]);
  const handedOver = { what: "Handed over", on: "isoplan/h1", repo: "shop", page: "https://acme.test/handover?id=h1" };
  expect(handedOverText({ ...handedOver, name: null, code: CODE })).toContain(`You take it with ${claude.receiversTakeCommand(CODE)} in your clone of shop; ${claude.receiverIsOffered}.`);
  expect(handedOverText({ ...handedOver, name: "Ada", code: null })).toContain(claude.receiverWillSee("shop"));
});

/** Every phrase of a set, a function's with its argument filled in. */
const phrases = (words: AgentWords) => Object.entries(words).map(([key, said]) => [key, typeof said === "function" ? (said as (text: string) => string)("X") : (said as string | null)] as const);

test("Codex's words send nobody to what only Claude Code has; only a handover's receiver, who may use either, is told both take commands", () => {
  expect(agentWords("codex")).toBe(codex);
  expect(agentWords("claude-code")).toBe(claude);
  const claudes = phrases(codex).filter(([, said]) => /Claude|\/isoplan:|\/reload-plugins|\/add-dir|status line|\bband\b|above the prompt|approve-repo/.test(said ?? ""));
  expect(claudes.map(([key]) => key)).toEqual(["receiversTakeCommand"]);
  expect(codex.receiversTakeCommand(CODE)).toContain(codex.takeCommand(CODE));
  expect(codex.receiversTakeCommand(CODE)).toContain(claude.takeCommand(CODE));
});
