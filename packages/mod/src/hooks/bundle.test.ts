import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { modDir } from "../data-layer/fixture.js";

// Claude Code loads the hooks module into every session, so it takes the protocol's types and
// @isoplan/protocol/session-id, never the schemas.
test("the hooks module's bundle carries no zod", () => {
  expect(fs.readFileSync(path.join(modDir, "dist", "hooks.js"), "utf8")).not.toMatch(/\bzod\b/i);
});
