// The model hands the session's work over with Isoplan's tools: the branch is pushed to a real remote from
// outside Codex's sandbox, where the model's own commands can't write to git.

import path from "node:path";
import { expect, test } from "vitest";
import type { Approvals } from "./codex-home.js";
import { GIVEN_CODE, handoverOffice } from "./handover-office.js";
import { codexKit, editStep, shellStep, sleep, type KitOptions } from "./kit.js";
import type { Step } from "./scripted-model.js";
import { shareRepo } from "./shared-repos.js";

const EDIT = editStep("*** Update File: cart.ts\n@@\n-export const total = 1;\n+export const total = 2;");
/** The handover command's work: it prepares, writes the brief, and hands over with what it was given. */
const HAND_OVER: Step = {
  js: `const said = JSON.stringify(await tools.mcp__isoplan__prepare_handover({ to: "Kim" }));
text(said);
const [, id] = /Handoff id: ([\\w-]+)/.exec(said);
text(JSON.stringify(await tools.mcp__isoplan__hand_over({ id, to: "Kim", title: "Cart total", summary: "Finish the cart's total.", brief: "Goal: the cart's total." })));`,
};

async function opened(o: KitOptions, scripts: Record<string, Step[]>) {
  const kit = await codexKit({ ...o, office: handoverOffice().options }, scripts);
  const app = shareRepo(kit.computer, kit.computer.repo, "app");
  return { kit, app, codex: await kit.open() };
}

test.for<Approvals>(["on-request", "never", "auto-review"])("with approvals set to %s, the work is handed over without a question, though the model itself can't commit", async (approvals) => {
  const { kit, app, codex } = await opened({ approvals, sandbox: "workspace-write" }, { give: [EDIT, shellStep("git commit -qam mine"), HAND_OVER] });
  await codex.type("RUN:give");
  await codex.until(/Done\./, { ms: 90_000 });
  const [, commit, given] = kit.model.toolOutputs();
  expect(commit).toMatch(/"exit_code":[1-9]/);
  expect(given).toContain(`$isoplan:take ${GIVEN_CODE}`);
  const { handoff, to } = kit.office.sent.find(({ type }) => type === "hand-over") as unknown as { to: string; handoff: { id: string; brief: string; repos: { path: string; branch: string; commit: string }[] } };
  expect(to).toBe("Kim");
  expect(handoff.brief).toContain("Goal: the cart's total.");
  expect(handoff.repos).toMatchObject([{ path: ".", branch: `isoplan/handoff/${handoff.id}` }]);
  expect(app.shared("rev-parse", handoff.repos[0]!.branch)).toBe(handoff.repos[0]!.commit);
  expect(app.shared("show", `${handoff.repos[0]!.commit}:cart.ts`)).toBe("export const total = 2;");
  // The person's own checkout is as it was.
  expect(kit.computer.git("branch", "--show-current")).toBe("voucher-fix");
  expect(codex.text(true)).not.toMatch(/Allow|approve/i);
});

test("a handover typed while the agent works reaches it with what it asks for, and it hands over in the same turn", async () => {
  const { kit, codex } = await opened({ sandbox: "workspace-write" }, { busy: [{ ...shellStep("echo one"), after: () => sleep(6000) }], "$isoplan:handover Kim": [HAND_OVER] });
  await codex.type("RUN:busy");
  await sleep(2500);
  await codex.type("$isoplan:handover Kim");
  await codex.until(/Done\./, { ms: 90_000 });
  expect(kit.office.sent.filter(({ type }) => type === "hand-over")).toMatchObject([{ to: "Kim" }]);
  const asked = JSON.stringify(kit.model.requests.at(-1)!.input);
  expect(asked).toContain("$isoplan:handover Kim");
  expect(asked.split("Call the Isoplan prepare_handover tool with the name as `to`")).toHaveLength(2);
});

test("work in two repos goes in one handover, each on its own remote", async () => {
  const both = editStep("*** Update File: cart.ts\n@@\n-export const total = 1;\n+export const total = 2;\n*** Update File: api/server.ts\n@@\n-export const port = 80;\n+export const port = 81;");
  const { kit, app, codex } = await opened({ approvals: "on-request", sandbox: "workspace-write" }, { give: [both, HAND_OVER] });
  const api = shareRepo(kit.computer, path.join(kit.computer.repo, "api"), "api");
  await codex.type("RUN:give");
  await codex.until(/Done\./, { ms: 90_000 });
  const { handoff } = kit.office.sent.find(({ type }) => type === "hand-over") as unknown as { handoff: { repos: { path: string; commit: string }[] } };
  expect(handoff.repos.map((repo) => repo.path).sort()).toEqual([".", "api"]);
  const commitOf = (at: string) => handoff.repos.find((repo) => repo.path === at)!.commit;
  expect(app.shared("show", `${commitOf(".")}:cart.ts`)).toBe("export const total = 2;");
  expect(api.shared("show", `${commitOf("api")}:server.ts`)).toBe("export const port = 81;");
});
