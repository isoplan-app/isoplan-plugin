// connect_office with the plugin's own script. A link that would be taken opens a window on the computer,
// so none is given here: that end of it is tested in src/connect.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { connectOffice } from "./connect-office.js";
import { codexSession } from "./session-fixture.js";

test("without a link it says which offices this computer is connected to", async () => {
  const s = await codexSession();
  const said = await connectOffice(s.parts).run({}, s.call());
  expect(said).toEqual({ text: expect.stringMatching(/^This computer isn't connected to an Isoplan office yet\. Connecting is done once, in the browser/) });
}, 30000);

test("a text that isn't a connect link is refused before anything starts", async () => {
  const s = await codexSession();
  // Nothing of it to start.
  s.parts.plugin = { ...s.parts.plugin, root: path.join(s.root, "gone") };
  for (const link of ["https://example.com", "isoplan://start-runner", "--status"]) expect(await connectOffice(s.parts).run({ link }, s.call()), link).toMatchObject({ text: expect.stringMatching(/^Not connected, because .*press Connect Codex/), failed: true });
  expect(await connectOffice(s.parts).run({}, s.call())).toMatchObject({ text: expect.stringContaining("Connect Codex"), failed: true });
  expect(fs.existsSync(path.join(s.parts.claudeDir, "isoplan", "logs", "connect.log"))).toBe(false);
});
