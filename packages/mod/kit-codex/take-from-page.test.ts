// Accept on a handover's page, for a Codex session opened for it: the take is that session's next prompt,
// or, where Codex can't be given one, the page says what to type.

import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { codexKit, type KitOptions } from "./kit.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

const CODE = "K4P9-2QXA";
const COMMAND = `$isoplan:take ${CODE}`;

/** A Codex window with nothing asked in it yet, and a handover that waits for its person. */
async function opened(o: KitOptions) {
  const kit = await codexKit(o);
  await tellWhereCodexIs(kit.computer);
  kit.office.sayToApp({ type: "handovers", v, waiting: [{ id: "h7k2", from: "Kim", code: CODE, project: "github.com/team/app", linkSecret: "s".repeat(32), task: false, repos: [{ path: ".", remote: "https://github.com/team/app.git" }] }], given: [], took: [] });
  const codex = await kit.open();
  // The app has the session once it has been told of its footer.
  await expect.poll(() => kit.app.sessions().length, { timeout: 20_000 }).toBe(1);
  const [thread] = kit.app.sessions();
  let n = 0;
  const accept = async () => {
    const id = `take-${++n}`;
    kit.office.sayToApp({ type: "request", v, id, kind: "take-in-session", session: thread, code: CODE });
    let answer: unknown;
    await expect.poll(() => (answer = kit.office.sent.find((message) => message.id === id)), { timeout: 40_000 }).toBeTruthy();
    return answer as { type: string; detail?: string; queued?: true; notHere?: true };
  };
  return { kit, codex, accept };
}

test("a session just opened, as Codex opens one by default, takes the handover as its first prompt, and once only", async () => {
  const { codex, accept } = await opened({ background: true });
  const answer = await accept();
  expect(answer).toMatchObject({ type: "reply", kind: "take-in-session" });
  expect([answer.notHere, answer.queued]).toEqual([undefined, undefined]);
  await codex.until(/\$isoplan:take K4P9-2QXA/, { all: true });
});

test("in a window of its own, Codex takes no prompt before the person's first: the page says what to type", async () => {
  const { codex, accept } = await opened({});
  expect(await accept()).toMatchObject({ type: "refusal", detail: `This session's Codex can't take a turn from Isoplan: type ${COMMAND} in it.` });
  expect(codex.text(true)).not.toContain(COMMAND);
});

test("a session with other work in it is given nothing", async () => {
  const { kit, codex, accept } = await opened({ background: true });
  await codex.type("hello");
  await codex.until(/Done\./);
  expect(await accept()).toMatchObject({ type: "refusal", detail: expect.stringMatching(/other work in it/) });
  expect(kit.model.requests).toHaveLength(1);
});
