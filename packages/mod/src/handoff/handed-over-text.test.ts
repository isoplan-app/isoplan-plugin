import { expect, test } from "vitest";
import { handedOverText } from "./handed-over-text.js";

const base = { what: "Spun off, with its new task,", on: "isoplan/handoff/ab12", repo: "isoplan-plugin", page: "https://office.test/handover?id=ab12", carryOn: "This session carries on with its own work." };

test("a handover to yourself names the take code and where you take it (isoplan-app#466)", () => {
  expect(handedOverText({ ...base, name: null, code: "L36Y-8528" })).toBe(
    "Spun off, with its new task, to a new session of yours, on isoplan/handoff/ab12. This session carries on with its own work. You take it with /isoplan:take L36Y-8528 in your clone of isoplan-plugin; a new Claude Code session there also offers it above the prompt. You can also open https://office.test/handover?id=ab12.",
  );
});

test("a handover to someone names the take code, once, whatever the office's notice says", () => {
  const told = handedOverText({ ...base, what: "Handed over", carryOn: undefined, name: "Sam", code: "L36Y-8528", notice: "Sam is told by email. Sam sees it above the prompt of a new Claude Code session in isoplan-plugin, and on the floor." });
  expect(told).toBe(
    "Handed over to Sam, on isoplan/handoff/ab12. Sam is told by email. Sam sees it above the prompt of a new Claude Code session in isoplan-plugin, and on the floor. Sam takes it with /isoplan:take L36Y-8528 in their clone of isoplan-plugin. Sam can also open https://office.test/handover?id=ab12.",
  );
  const passOn = handedOverText({ ...base, what: "Handed over", carryOn: undefined, name: "Sam", code: "L36Y-8528", notice: "Pass this on to Sam, who takes it in Claude Code with /isoplan:take L36Y-8528." });
  expect(passOn.split("/isoplan:take L36Y-8528")).toHaveLength(2);
  const noNotice = handedOverText({ ...base, what: "Handed over", carryOn: undefined, name: "Sam", code: "L36Y-8528" });
  expect(noNotice).toContain("Sam takes it with /isoplan:take L36Y-8528 in their clone of isoplan-plugin; a new Claude Code session there also offers it above the prompt, and the floor shows it.");
});

test("from an office that sends no code, it reads as before", () => {
  expect(handedOverText({ ...base, name: null, code: null })).toBe(
    "Spun off, with its new task, to a new session of yours, on isoplan/handoff/ab12. This session carries on with its own work. Take it from a new session in isoplan-plugin, or open https://office.test/handover?id=ab12.",
  );
});
