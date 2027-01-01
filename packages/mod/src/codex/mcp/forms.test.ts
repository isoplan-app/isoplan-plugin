// A menu of Isoplan's, and the answers Codex gives for the person that nobody gave.

import { expect, test } from "vitest";
import { createForms, type FormAnswer } from "./forms.js";
import type { Answered } from "./requests.js";

const CHOICES = { title: "Open", choices: [{ value: "repos", label: "Repos" }, { value: "people", label: "People" }] };

async function ask(result: Answered, afterMs: number, asks: Parameters<ReturnType<typeof createForms>["ask"]>[0]["asks"] = CHOICES): Promise<FormAnswer> {
  let now = 1000;
  const forms = createForms({ requests: { ask: async () => ((now += afterMs), result), answer: () => {} }, canShow: () => true, signal: new AbortController().signal, now: () => now });
  return forms.ask({ message: "Settings", asks });
}

test("a pick counts only when it is one of the choices", async () => {
  expect(await ask({ result: { action: "accept", content: { pick: "people" } } }, 2000)).toEqual({ did: "picked", value: "people" });
  // With approvals off and full access Codex accepts a form nobody saw, with nothing in it.
  for (const content of [{}, undefined, { pick: "everything" }, { pick: true }]) expect(await ask({ result: { action: "accept", content } }, 1)).toEqual({ did: "unseen" });
});

test("a no that came at once is Codex's own, and one that took a person's time is theirs", async () => {
  expect(await ask({ result: { action: "decline" } }, 1)).toEqual({ did: "unseen" });
  expect(await ask({ result: { action: "decline" } }, 900)).toEqual({ did: "closed" });
  expect(await ask({ result: { action: "cancel" } }, 900)).toEqual({ did: "closed" });
  expect(await ask({ error: { code: -32601, message: "Method not found" } }, 900)).toEqual({ did: "unseen" });
});

test("a line to type into is given back as typed, and an empty one was never typed", async () => {
  const typed = { title: "Email address", typed: true } as const;
  expect(await ask({ result: { action: "accept", content: { pick: "sam@example.com" } } }, 900, typed)).toEqual({ did: "picked", value: "sam@example.com" });
  expect(await ask({ result: { action: "accept", content: {} } }, 1, typed)).toEqual({ did: "unseen" });
});
