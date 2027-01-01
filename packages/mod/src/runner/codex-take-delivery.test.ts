// A take accepted on a handover's page, for an open Codex session. kit-codex/take-from-page.test.ts does it in a real one.

import { expect, test } from "vitest";
import { by, madeUpRepo, storeIn } from "../data-layer/agent-events/sessions-fixture.js";
import type { Hooked } from "../pipe/server.js";
import { createCodexTakeDelivery } from "./codex-take-delivery.js";

const REPO = "C:/work/shop";
const TAKE = { code: "K4P9-2QXA", command: "$isoplan:take K4P9-2QXA" };
const hooked = { session: "s1", source: "codex" } as Hooked;

/** A session on a screen, just opened; `onQueue` is what happens in it once the take is queued. */
async function open({ onQueue = async (_: { shows: (ready: boolean) => Promise<void>; prompts: () => void }): Promise<string | null | void> => {}, before = async (_: { shows: (ready: boolean) => Promise<void>; s: ReturnType<typeof by>; store: Awaited<ReturnType<typeof storeIn>> }) => {} } = {}) {
  const store = await storeIn(madeUpRepo(REPO));
  const s = by("s1", REPO);
  let at = Date.parse("2026-12-24T12:00:00Z");
  let isOpen = true;
  let isReady = true;
  let promptAt: number | undefined;
  const shows = async (ready: boolean) => {
    isReady = ready;
    if (isOpen) await store.sessions.footer("s1", { name: null, contextWindow: null, used: false, ready, promptAt, at });
  };
  await shows(true);
  await before({ shows, s, store });
  const queued: string[][] = [];
  const delivery = createCodexTakeDelivery({
    sessions: store.sessions,
    config: async () => ({ footerFreshSeconds: 5 }),
    queue: async (...line) => (queued.push(line), (await onQueue({ shows, prompts: () => void (promptAt = at) })) ?? null),
    waitMs: 2000,
    now: () => at,
    // Its footer goes on being read while its window is open.
    sleep: async (ms) => ((at += ms), await shows(isReady)),
  });
  return { delivery, queued, close: () => void (isOpen = false) };
}

test("the take is queued as the person would type it, and is in the session once that begins on something", async () => {
  const { delivery, queued } = await open({ onQueue: ({ shows }) => shows(false) });
  expect(delivery.can(hooked)).toBe(true);
  expect(await delivery.give(hooked, TAKE)).toEqual({ taken: true });
  expect(queued).toEqual([["s1", "$isoplan:take K4P9-2QXA"]]);
});

test("a take that is over before the session is seen at work, as one the office refuses at once, was in the session all the same", async () => {
  expect(await (await open({ onQueue: async ({ prompts }) => prompts() })).delivery.give(hooked, TAKE)).toEqual({ taken: true });
});

test("one that was stored, with nothing seen of it after, isn't said to be in the session", async () => {
  expect(await (await open()).delivery.give(hooked, TAKE)).toBeNull();
});

test("a session with something of the person's open takes it after that", async () => {
  const { delivery } = await open({ before: ({ shows }) => shows(false) });
  expect(await delivery.give(hooked, TAKE)).toEqual({ taken: true, queued: true });
});

test("a line Codex won't store leaves the person to type it, with why for the log", async () => {
  const { delivery } = await open({ onQueue: async () => "no rollout found for thread id s1" });
  expect(await delivery.give(hooked, TAKE)).toEqual({ taken: false, reason: "no-submit", why: "no rollout found for thread id s1" });
});

test("nothing is queued where it would wait and run later: in a window that was closed, or after the person stopped a turn", async () => {
  const closed = await open();
  closed.close();
  expect(await closed.delivery.give(hooked, TAKE)).toEqual({ taken: false, reason: "ended" });
  const stopped = await open({ before: async ({ s, store }) => void (await store.sessions.take(s.interrupt())) });
  expect(await stopped.delivery.give(hooked, TAKE)).toMatchObject({ taken: false, reason: "no-submit" });
  expect([closed.queued, stopped.queued]).toEqual([[], []]);
});

test("a session with a footer that isn't Isoplan's can't be given one: whether it is open isn't known", async () => {
  const { delivery } = await open();
  expect(delivery.can({ ...hooked, session: "s2" })).toBe(false);
});
