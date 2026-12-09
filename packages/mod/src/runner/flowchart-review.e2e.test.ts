// What waits at the outreach job's review step, answered as its owner answers it on the floor
// (isoplan-app#462): the runner's half of that ticket, which meets the office's half
// (isoplan-app's employees.test.ts) at the protocol's review messages. Real Claude Code in the rig
// builder-employee-outreach-fixture.ts sets up. Each answer carries the run on from the step its way
// out leads to, a correction included, and one never answered takes the way out for no answer once
// its time passes.

import path from "node:path";
import { PROTOCOL_VERSION, WAY_OUT, type ReviewStep, type RunRecordStep } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { all, closeAll, CORRECTION, EMPLOYEE, outreachJob, rig, SAVES } from "./builder-employee-outreach-fixture.js";
import { until } from "./employee-fixture.js";
import { SAM } from "./expert-stack-fixture.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 480000 });

afterEach(closeAll);

/** The step the run walked next, for the same agency, after the review took `wayOut`: the run's other section walks beside it. */
function carriedOnTo(lines: RunRecordStep[], wayOut: string) {
  const at = lines.findIndex((l) => l.step === "review-the-email" && l.wayOut === wayOut);
  const sameAgency = (l: RunRecordStep) => JSON.stringify(l.of) === JSON.stringify(lines[at]!.of);
  return lines.slice(at + 1).find(sameAgency)?.step;
}

test("the outreach job's review step with real Claude Code: approve, reject with a correction and skip each carry the run on from the step that way out leads to, the correction reaching the step that learns from it; one never answered takes no-answer once its time passes, and an answer after that is applied too late", async () => {
  const { api, gmail, storage, clock, of, runner, waitingFor, answer, save, runNow, lines, reached } = await rig();
  // The template it used last, from runs before these: with none, a first run writes no email.
  storage.values.set("last-template", "C");
  const r = await runner();
  const job = outreachJob();
  const review = job.steps.find((s): s is ReviewStep => s.id === "review-the-email" && s.kind === "review")!;
  const leadsTo = (wayOut: string) => review.waysOut.find((x) => x.id === wayOut)!.to;
  await save(r, SAVES[0]!, job);

  // Rejected with a correction: the step that learns from it is given it, and the email is written again.
  const first = await runNow(r);
  await until(() => waitingFor("harbour-pine.example").length === 1, 240000, "the first email waits");
  await answer(r, waitingFor("harbour-pine.example")[0]!, "reject", { correction: CORRECTION });
  await until(() => waitingFor("harbour-pine.example").length === 2, 240000, "the email written again waits");
  expect(carriedOnTo(await lines(first), "reject")).toBe(leadsTo("reject"));
  expect(all(api.asking("Learn from the correction")[0]!)).toContain(CORRECTION);

  // Approved: sent from Gmail.
  await answer(r, waitingFor("harbour-pine.example")[1]!, "approve");
  await reached(first, "approved-as-written");
  expect(carriedOnTo(await lines(first), "approve")).toBe(leadsTo("approve"));
  expect(gmail.calls.map((c) => c.tool)).toEqual(["send_message"]);

  // Skipped: set aside, and nothing sent.
  const second = await runNow(r);
  await until(() => waitingFor("kestrel-web.example").length === 1, 240000, "the second email waits");
  await answer(r, waitingFor("kestrel-web.example")[0]!, "skip");
  await reached(second, "set-aside-skipped");
  expect(carriedOnTo(await lines(second), "skip")).toBe(leadsTo("skip"));
  expect(storage.values.get("set-aside:kestrel-web.example")).toBe("skipped");

  // Never answered: once its time passes it takes no-answer, so the next run may write it again.
  const third = await runNow(r);
  await until(() => waitingFor("fenwick-digital.example").length === 1, 240000, "the third email waits");
  const unanswered = waitingFor("fenwick-digital.example")[0]!;
  expect(storage.values.get("draft-waiting:fenwick-digital.example")).toBe("waiting");
  clock.t = Date.parse(unanswered.expiresAt) - 60000;
  await r.runs.reviews.tick();
  expect((await lines(third)).some((l) => l.step === "review-the-email" && l.wayOut === WAY_OUT.noAnswer)).toBe(false);
  clock.t = Date.parse(unanswered.expiresAt) + 60000;
  await r.runs.reviews.tick();
  await reached(third, "remove-draft-waiting");
  expect(carriedOnTo(await lines(third), WAY_OUT.noAnswer)).toBe(leadsTo(WAY_OUT.noAnswer));
  expect(storage.values.has("draft-waiting:fenwick-digital.example")).toBe(false);
  expect(of("employee-reviews-still-waiting").at(-1)!.ids).toEqual([]);

  // Its owner's answer after that is applied too late.
  r.c.take({ type: "employee-review-answered", v: PROTOCOL_VERSION, id: unanswered.id, employee: EMPLOYEE, wayOut: "approve", by: SAM, at: new Date(clock.t).toISOString() });
  await until(() => of("employee-review-answer-applied").some((m) => m.id === unanswered.id), 30000, "the late answer applied");
  expect(of("employee-review-answer-applied").find((m) => m.id === unanswered.id)).toMatchObject({ tooLate: true });
  expect(gmail.calls).toHaveLength(1);
});
