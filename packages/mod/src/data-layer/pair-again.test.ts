import { expect, test } from "vitest";
import type { Asked } from "./approved.js";
import { createPairAgain } from "./pair-again.js";

function computer() {
  const state = { isUnpaired: false, answer: "listed" as Asked, asked: 0, paired: 0, clock: 0 };
  const look = createPairAgain({
    approved: { ask: async () => (state.asked++, state.answer) },
    isUnpaired: () => state.isUnpaired,
    onPaired: () => void state.paired++,
    now: () => state.clock,
  });
  return { state, look };
}

test("nothing is asked of an office until it ended the pairing; then at once, and every five seconds until this computer is paired again", async () => {
  const { state, look } = computer();
  expect(await look()).toBeNull();
  expect(state.asked).toBe(0);
  state.isUnpaired = true;
  state.answer = "pairing";
  expect(await look()).toBe("pairing");
  state.clock = 4999;
  expect(await look()).toBe("pairing");
  expect(state.asked).toBe(1);
  // The office can't be reached meanwhile, and is again.
  state.clock = 5000;
  state.answer = "unreachable";
  expect(await look()).toBe("office-away");
  state.clock = 10000;
  state.answer = "pairing";
  expect(await look()).toBe("pairing");
  expect(state.paired).toBe(0);
  state.clock = 15000;
  state.answer = "listed";
  expect(await look()).toBeNull();
  expect([state.asked, state.paired]).toEqual([4, 1]);
  state.isUnpaired = false;
  await look();
  // Ended a second time, it is asked at once again.
  state.isUnpaired = true;
  state.answer = "pairing";
  expect(await look()).toBe("pairing");
  expect(state.asked).toBe(5);
});
