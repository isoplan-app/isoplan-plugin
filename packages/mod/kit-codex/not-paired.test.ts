// A computer whose office wants it paired: the link that does it is in front of the person before they
// type, in Isoplan's footer, or beside their next prompt where they have a footer of their own.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { connectComputer } from "./isoplan-app.js";
import { codexKit, sleep, type CodexKit } from "./kit.js";

const LINK = "https://acme.example/pair/k1";

async function notPaired(footer: boolean): Promise<{ kit: CodexKit; pair(): void }> {
  let isPaired = false;
  // As the office server does, it has no list for a computer it doesn't know, which then asks for a link.
  const answer = ({ path: asked }: { path: string }) => {
    if (asked.endsWith("/pair")) return { body: { url: LINK, expires: new Date(Date.now() + 600_000).toISOString() } };
    return isPaired ? undefined : { status: 401, body: { code: "not-paired" } };
  };
  const kit = await codexKit({ app: false, footer, office: { answer } });
  fs.writeFileSync(path.join(kit.computer.claudeDir, "isoplan", "pairing.json"), JSON.stringify({ accounts: {}, offices: {} }));
  await kit.app.start();
  return {
    kit,
    pair() {
      isPaired = true;
      connectComputer(kit.computer, [kit.office]);
    },
  };
}

test("Isoplan's footer has the link before the first prompt, then the office's name, and no office hears of the session", async () => {
  const { kit, pair } = await notPaired(true);
  const codex = await kit.open();
  await codex.until(/Acme: Pair this machine:/, { ms: 30_000 });
  expect(codex.footer().replace(/\s+/g, "")).toContain(LINK);
  pair();
  await codex.until(/Isoplan\s+Acme ready/, { ms: 30_000 });
  expect(kit.office.agents().size).toBe(0);
});

test("with a footer of their own the link comes beside their next prompt, once", async () => {
  const { kit } = await notPaired(false);
  const codex = await kit.open();
  await codex.type("hello");
  await codex.until(/Done\./);
  await sleep(6000);
  await codex.type("and again");
  await codex.until(/Hook · Isoplan · Acme: Pair this machine:\s+https:\/\/acme\.example\/pair\/k1/);
  await codex.until(/and again[^]*Done\./);
  await codex.type("once more");
  await codex.until(/once more[^]*Done\./);
  expect(codex.text(true).split(LINK)).toHaveLength(2);
});
