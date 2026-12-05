import { expect, test } from "vitest";
import { whatAStepDoesInATrialRun } from "./step-in-a-trial-run.js";
import type { ConnectedTool } from "./connected-tool.js";
import { newFlowchartStep } from "./flowchart-steps.js";
import type { AiStep, ToolStep } from "./flowchart-steps-ai-and-tool.js";

const search = "mcp__attio__search-records";
const send = "mcp__claude_ai_Gmail__send_message";
const tools: ConnectedTool[] = [{ name: search, from: "attio", onlyReads: true }, { name: send, from: "Gmail" }];
const ai = (fields: Partial<AiStep>) => ({ ...(newFlowchartStep("ai", "find") as AiStep), ...fields });
const tool = (fields: Partial<ToolStep>) => ({ ...(newFlowchartStep("tool", "send") as ToolStep), ...fields });

test("a step's own setting wins", () => {
  expect(whatAStepDoesInATrialRun(ai({ tools: [send], inTrialRun: "do-it" }), tools)).toBe("do-it");
  expect(whatAStepDoesInATrialRun(tool({ tool: search, inTrialRun: "only-show" }), tools)).toBe("only-show");
});

test("a step does it when all it uses only reads: a built-in, or a tool the computer marks onlyReads", () => {
  expect(whatAStepDoesInATrialRun(ai({ tools: ["WebFetch", search] }), tools)).toBe("do-it");
  expect(whatAStepDoesInATrialRun(tool({ tool: search }), tools)).toBe("do-it");
});

test("a step only shows when it uses something not known to only read", () => {
  expect(whatAStepDoesInATrialRun(ai({ tools: ["WebFetch", send] }), tools)).toBe("only-show");
  expect(whatAStepDoesInATrialRun(tool({ tool: send }), tools)).toBe("only-show");
  expect(whatAStepDoesInATrialRun(tool({ tool: search }), [])).toBe("only-show");
});

test("an AI step that runs commands and writes files only shows, unless its own setting says otherwise", () => {
  expect(whatAStepDoesInATrialRun(ai({ tools: ["WebFetch"], runsCommandsAndWritesFiles: true }), tools)).toBe("only-show");
  expect(whatAStepDoesInATrialRun(ai({ runsCommandsAndWritesFiles: true, inTrialRun: "do-it" }), tools)).toBe("do-it");
});
