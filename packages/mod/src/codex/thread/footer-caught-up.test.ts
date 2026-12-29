import { expect, test } from "vitest";
import { footerCaughtUp } from "./footer-caught-up.js";
import { createThreads } from "./thread.js";

const never = new AbortController().signal;
const took = async (work: Promise<void>) => {
  const at = Date.now();
  await work;
  return Date.now() - at;
};

test("an answer waits for the footer that no longer says what was being done, and for no other", async () => {
  const thread = createThreads().of("lead");
  expect(await took(footerCaughtUp(thread, never))).toBeLessThan(20);
  thread.drawnDoing = "Taking Sam's handover…";
  setTimeout(() => (thread.drawnDoing = null), 200);
  const ms = await took(footerCaughtUp(thread, never));
  expect(ms).toBeGreaterThan(150);
  expect(ms).toBeLessThan(1000);
  // Something else is being done by now, and the footer says so.
  thread.drawnDoing = thread.shown.doing = "Opening settings…";
  expect(await took(footerCaughtUp(thread, never))).toBeLessThan(20);
});

test("nobody waits for long where Codex reads the footer no more, or once the person stopped it", async () => {
  const thread = createThreads().of("lead");
  thread.drawnDoing = "Rejecting…";
  expect(await took(footerCaughtUp(thread, never, 100))).toBeLessThan(1000);
  expect(await took(footerCaughtUp(thread, AbortSignal.abort()))).toBeLessThan(20);
});
