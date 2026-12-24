import { expect, test } from "vitest";
import { CLAUDE_CODE_WORDS, CODEX_WORDS } from "../agent-words.js";
import { earlierCopyText, introduceText, officeText, runnerDownText, updatedText } from "./status-text.js";

test("what a session says of its link to Isoplan names its own agent's commands", () => {
  expect(updatedText(CLAUDE_CODE_WORDS)).toBe("type /reload-plugins to update");
  expect(runnerDownText(CLAUDE_CODE_WORDS, "not-installed")).toBe("this session isn't reaching the office: Isoplan's runner isn't installed; run the plugin's install script");
  const codex = [updatedText(CODEX_WORDS), earlierCopyText(CODEX_WORDS), introduceText(CODEX_WORDS), ...([undefined, "held-off", "not-installed"] as const).map((held) => runnerDownText(CODEX_WORDS, held))];
  expect(codex.join("\n")).not.toMatch(/Claude|\/isoplan:|\/reload-plugins|Isoplan's runner/);
  expect(introduceText(CODEX_WORDS)).toBe("hand work over with $isoplan:handover, and change repos and people with $isoplan:settings");
});

test("an office that doesn't take the repo shows nothing, one from before the session's coding agent says so, and one that waits for pairing shows its link once there is one", () => {
  const line = { type: "status" as const, server: "wss://acme.example/data-layer", label: "acme" };
  expect(officeText({ ...line, state: "not-wanted" }, undefined)).toBeUndefined();
  expect(officeText({ ...line, state: "source-not-taken" }, undefined)).toBe("acme needs updating before it takes this session");
  expect(officeText({ ...line, state: "pairing" }, undefined)).toBe("acme waiting for this machine to be paired");
  expect(officeText({ ...line, state: "pairing" }, { type: "pair", server: line.server, label: "acme", url: "https://acme.example/pair/1", expires: "" })).toBe("acme: Pair this machine: https://acme.example/pair/1");
});
