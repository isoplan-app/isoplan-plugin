import { expect, test } from "vitest";
import { defaults } from "../fixture.js";
import { patchedFiles, withoutPatches } from "./apply-patch.js";
import { toolFiles } from "./tool-files.js";

const PATCH = "*** Begin Patch\n*** Add File: a.ts\n+*** Update File: not-this.ts\n+rm b.ts\n*** Update File: src/c.ts\n*** Move to: src/d.ts\n@@\n *** Delete File: nor-this.ts\n-x\n+y\n*** Delete File: e f.ts\n*** End Patch";

test("a patch's files are the ones its own lines name, moved ones by both names", () => {
  expect(patchedFiles(PATCH)).toEqual(["a.ts", "src/c.ts", "src/d.ts", "e f.ts"]);
  expect(patchedFiles(PATCH.replaceAll("\n", "\r\n"))).toEqual(["a.ts", "src/c.ts", "src/d.ts", "e f.ts"]);
});

test("a patch in a shell command isn't read as commands, even one cut off", () => {
  expect(withoutPatches(`echo hi\napply_patch <<'EOF'\n${PATCH}\nEOF\nrm z.ts`)).toBe("echo hi\napply_patch <<'EOF'\n\nEOF\nrm z.ts");
  expect(withoutPatches("apply_patch <<'EOF'\n*** Begin Patch\n+rm b.ts")).toBe("apply_patch <<'EOF'\n");
});

test("a patch inside a longer shell command counts where that command had gone, and not on Windows, whose shell can't run one", () => {
  const command = `cd sub; apply_patch <<'EOF'\n${PATCH}\nEOF`;
  expect(toolFiles("Bash", { command }, "/w/shop", defaults, { windows: false }).writes).toEqual(["/w/shop/sub/a.ts", "/w/shop/sub/src/c.ts", "/w/shop/sub/src/d.ts", "/w/shop/sub/e f.ts"]);
  expect(toolFiles("Bash", { command }, "C:/w/shop", defaults, { windows: true }).writes).toEqual([]);
});

test("on Windows the shell is read as PowerShell, where a backslash is no escape", () => {
  const input = { command: "Set-Content src\\new.ts hi" };
  expect(toolFiles("Bash", input, "C:\\w\\shop", defaults, { windows: true }).writes).toEqual(["C:/w/shop/src/new.ts"]);
  expect(toolFiles("Bash", { command: "echo hi > src/new.ts" }, "/w/shop", defaults, { windows: false }).writes).toEqual(["/w/shop/src/new.ts"]);
});

test("a tool nothing is known of shows as nothing, and one about other agents as talking", () => {
  expect(toolFiles("mcp__db__query", { command: "rm a.ts" }, "/w", defaults, { windows: false })).toEqual({ writes: [], reads: [], doing: null });
  for (const tool of ["spawn_agent", "collaborationfollowup_task", "multi_agent_v1wait_agent"]) expect(toolFiles(tool, {}, "/w", defaults, { windows: false }).doing?.kind).toBe("talk");
});

test("an input of another shape is no file, not an error", () => {
  for (const input of [null, "text", {}, { command: ["rm", "a"] }]) for (const tool of ["Bash", "apply_patch"]) expect(toolFiles(tool, input, "/w", defaults, { windows: false }).writes).toEqual([]);
});
