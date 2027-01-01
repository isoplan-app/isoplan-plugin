// Isoplan's settings where Codex shows no menus and its footer is Isoplan's: the list and its code are in
// the footer, which the agent can ask for too, and gets without them.

import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";
import { adminOffice } from "./admin-office.js";
import { codexKit } from "./kit.js";
import { hex, queueScript } from "./queue-script.js";
import { chooseByNumber, codeShown } from "./work-menus.js";

test("a person is invited from the footer's list; a turn that runs while the code is there can't read or guess it", async () => {
  const office = adminOffice();
  const kit = await codexKit(
    { approvals: "never", sandbox: "danger-full-access", office: { answer: office.answer } },
    { read: [{ js: 'text(JSON.stringify(await tools.read_mcp_resource({ server: "isoplan", uri: "ui://isoplan/footer" })))' }] },
  );
  const codex = await kit.open();
  await codex.until(/Isoplan/);
  await codex.type("$isoplan:people");
  await chooseByNumber(codex, "Invite someone");
  await codex.until(/Isoplan\s+Invite by email\s+Type their email in the prompt, then Enter\./);
  await codex.type("kim@team.com");
  const code = await codeShown(codex);
  // It is in the footer alone: what is above stays in the terminal's history.
  expect(codex.text(true).split(code)).toHaveLength(2);

  const [thread] = kit.app.sessions();
  const guess = code === "ABCD" ? "EFGH" : "ABCD";
  spawnSync(process.execPath, [queueScript(kit), hex("RUN:read"), hex(guess), hex("1")], { env: { ...kit.computer.env, CODEX_THREAD_ID: thread! }, windowsHide: true, encoding: "utf8" });
  await expect.poll(() => kit.model.requests.length, { timeout: 60_000 }).toBeGreaterThan(3);
  expect(kit.model.toolOutputs().join()).toContain("Isoplan's footer is shown to the person");
  expect(kit.model.wasTold(code)).toBe(false);
  expect(office.changes).toEqual([]);

  await codex.type(code);
  await expect.poll(() => office.changes).toEqual(["/people/invite kim@team.com"]);
  await codex.until(/acme\.example\/invite\/k/);
  // The code is used up, and gone from the footer.
  await expect.poll(() => codex.text(), { timeout: 5000 }).not.toContain(`Type ${code}`);
});
