// A real Codex whose agent and Kim's, on another computer, changed the same lines of src/cart.ts, neither of
// them pushed (isoplan-app#490): Kim's Isoplan app is the plugin's own, run in the test with her clone, and the
// office between the two keeps the rules the apps go by (src/conflicts/stand-in-office.ts). What her agent
// does, the test says.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { sessionId } from "@isoplan/protocol/session-id";
import { expect } from "vitest";
import { CART, cloneAt } from "../src/conflicts/fixture.js";
import { StandInOffice, type Side } from "../src/conflicts/stand-in-office.js";
import { KEY, sessionIn, type Session } from "../src/conflicts/two-sessions.js";
import { codexKit, editStep, type CodexKit, type KitOptions } from "./kit.js";
import type { Message } from "./office.js";
import { isoplanToolStep, type Step } from "./scripted-model.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

/** A step that changes a line of src/cart.ts, which begins as twenty: "line 1" and on. */
export const lineStep = (from: string, to: string): Step => editStep(`*** Update File: src/cart.ts\n@@\n-${from}\n+${to}`);
/** The words an agent gives a conflict it proposes lines for. */
export const PROPOSED = { outcome: "propose", file: "src/cart.ts", title: "Cart total", severity: "medium", summary: "The discount comes off first.", why: "Yours rounds; I kept that." };
export const agreeStep = (said: object): Step => isoplanToolStep("agree_on_conflict", said);

const soon = { timeout: 60_000 };

export interface WithKim {
  kit: CodexKit;
  kim: Session;
  office: StandInOffice;
  /** Waits until the office heard of this Codex's edit; `of` says whose it is, by default its lead's. */
  edited(of?: (agent: string) => boolean): Promise<void>;
  /** The office finds that both edited the file; `last` is who gets its note. The app of each has the other's lines once this is done. */
  bothEdited(last: "codex" | "kim"): Promise<void>;
  /** This computer's Isoplan app stops and starts again. Once its session is back, the office tells it how the conflict stands. */
  startsAgain(): Promise<void>;
  /** Kim's agent does as it was asked: it has the proposed line, and agrees. */
  kimAgrees(from: string, to: string): Promise<void>;
}

/** `scripts` are made with what they wait for. */
export async function withKim(o: KitOptions, scripts: (w: WithKim) => Record<string, Step[]>): Promise<WithKim> {
  // The office names the file by its key, which the made-up one can't make.
  let key = KEY;
  let side: Side | null = null;
  const has = (text: string, [from, to]: [string, string]) => JSON.parse(text.replaceAll(from, to)) as never;
  const took = (message: Message) => (side && office.sendOf(side)(has(JSON.stringify(message), [key, KEY])), undefined);
  const office = new StandInOffice(KEY);
  const replies = Object.fromEntries(["conflict-check", "conflict-checked", "conflict-changed", "conflict-outcome", "conflict-told-shown"].map((type) => [type, took]));
  const w = {} as WithKim;
  const kit = await codexKit({ approvals: "never", sandbox: "workspace-write", ...o, office: { ...o.office, welcome: { agreesOnConflicts: true, ...(o.office && o.office.welcome) }, replies: { ...(o.office && o.office.replies), ...replies } } }, scripts(w));
  const { computer } = kit;
  fs.mkdirSync(path.join(computer.repo, "src"));
  fs.writeFileSync(path.join(computer.repo, "src", "cart.ts"), CART);
  computer.git("add", ".");
  computer.git("commit", "-qm", "cart");
  const clone = path.join(computer.root, "kims-app");
  execFileSync("git", ["clone", "-q", computer.repo, clone], { env: computer.env, windowsHide: true });
  await tellWhereCodexIs(computer);

  type Edit = { agent: string; key: string; name?: string };
  const edits = () => kit.office.sent.flatMap((m) => [m.facts, m.upsert].flatMap((facts) => (facts as { edits?: Edit[] } | undefined)?.edits ?? [])).filter(({ name }) => name === "cart.ts");
  return Object.assign(w, {
    kit,
    office,
    kim: await sessionIn(office, "Kim", cloneAt(clone)),
    async edited(of = (agent) => agent.endsWith(":lead")) {
      await expect.poll(() => edits().some(({ agent }) => of(agent)), soon).toBe(true);
      const edit = edits().findLast(({ agent }) => of(agent))!;
      ({ key } = edit);
      const session = sessionId("codex", kit.app.sessions()[0]!);
      const hello = kit.office.sent.findLast(({ type }) => type === "hello")!;
      side = { session, person: "Sam", agent: edit.agent, took: (message) => kit.office.say(has(JSON.stringify(message), [KEY, key]), String(hello.session)) };
    },
    async bothEdited(last) {
      office.opens(...((last === "codex" ? [side!, w.kim] : [w.kim, side!]) as [Side, Side]));
      // The two apps' keys come first.
      await expect.poll(() => office.got.some((m) => m.type === "conflict-checked" && m.result !== "key"), soon).toBe(true);
      // The one that asked makes its agent's note of the answer, in git.
      await new Promise((resolve) => setTimeout(resolve, 2000));
    },
    async startsAgain() {
      const hellos = () => kit.office.sent.filter(({ type, session }) => type === "hello" && session === side!.session).length;
      await kit.app.stop();
      const before = hellos();
      await kit.app.start();
      await expect.poll(hellos, soon).toBeGreaterThan(before);
      office.tellAgain(side!);
    },
    async kimAgrees(from, to) {
      let given: string[] = [];
      await expect.poll(async () => (given = [...given, ...(await w.kim.given())]).length, soon).toBeGreaterThan(0);
      w.kim.clone.change(from, to);
      expect(await w.kim.says({ outcome: "agree", file: "src/cart.ts" })).not.toHaveProperty("failed");
    },
  } satisfies WithKim);
}
