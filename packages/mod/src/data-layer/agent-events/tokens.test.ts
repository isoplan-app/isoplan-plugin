import { expect, test } from "vitest";
import { newAgent } from "./session-state.js";
import { by } from "./sessions-fixture.js";
import { addTokens, usageOf } from "./tokens.js";

const s = by("s1", "/w");
const call = (tokens: Parameters<typeof s.model>[0], more: Parameters<typeof s.model>[1] = {}) => {
  const event = s.model(tokens, more);
  if (event.event !== "PostModelRequest") throw new Error("not a model call");
  return event;
};
const usedBy = (...calls: ReturnType<typeof call>[]) => {
  const agent = newAgent("s1", 0);
  for (const { data, at } of calls) addTokens(agent, data, at);
  return usageOf(agent);
};

test("the cached tokens are counted apart from the input, and the context is the whole prompt", () => {
  expect(usedBy(call({ input: 1000, cached: 900, output: 50 }), call({ input: 1200, cached: 1000, written: 150, output: 10 }))).toMatchObject({ input: 150, cacheRead: 1900, cacheWrite: 150, cacheWrite1h: 0, output: 60, context: 1200, model: "gpt-6-sol" });
});

test("cache writes that came on top of the input, by the total, are added to it", () => {
  const usage = { input_tokens: 1000, cached_input_tokens: 0, cache_write_input_tokens: 500, output_tokens: 10, reasoning_output_tokens: 0, total_tokens: 1510 };
  expect(usedBy(call({ input: 0, output: 0 }, { token_usage: usage }))).toMatchObject({ input: 1000, cacheWrite: 500, context: 1500 });
});

test("a call told twice counts once, by its answer's id or its own", () => {
  const answered = call({ input: 10, output: 1 });
  const nameless = call({ input: 10, output: 1 }, { response_id: null });
  expect(usedBy(answered, nameless, answered, nameless)).toMatchObject({ input: 20, output: 2 });
});

test("a call that failed used nothing", () => {
  expect(usedBy(call({ input: 0, output: 0 }, { status: "failed", token_usage: null, response_id: null }))).toBe(null);
});

test("calls with a long prompt are summed apart too, for a model priced higher above it", () => {
  expect(usedBy(call({ input: 100000, output: 1 }), call({ input: 100001, cached: 100000, output: 2 }))!.over100k).toEqual({ input: 1, cacheRead: 100000, cacheWrite: 0, cacheWrite1h: 0, output: 2 });
});

test("a compaction's tokens count, but the context it read isn't the session's now", () => {
  expect(usedBy(call({ input: 100, output: 1 }), call({ input: 90000, output: 5 }, { kind: "foreground_compaction" }))).toMatchObject({ input: 90100, output: 6, context: 100 });
});
