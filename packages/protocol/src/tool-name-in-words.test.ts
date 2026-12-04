import { expect, test } from "vitest";
import { toolNameInWords } from "./tool-name-in-words.js";

test.each([
  ["an MCP tool", "mcp__attio__search-records", "search records (Attio)"],
  ["a connector's tool", "mcp__claude_ai_Gmail__send_message", "send message (Gmail)"],
  ["a connector's tool with a server of two words", "mcp__claude_ai_Google_Calendar__list_events", "list events (Google Calendar)"],
  ["a skill", "Skill(outreach)", "the skill outreach"],
  ["a built-in from the file", "WebFetch", "Web pages"],
  ["an unknown name", "SomethingNew", "SomethingNew"],
])("%s reads in words", (_, name, words) => {
  expect(toolNameInWords(name)).toBe(words);
});
