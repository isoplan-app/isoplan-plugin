import { defineConfig } from "vitest/config";
import { filesAtATime } from "../at-a-time.js";
import windowsOnly from "./written-for-windows.json" with { type: "json" };

// The plugin's own tests that say something about a Mac: those of the parts that have code for macOS, or
// that ask the system about processes, sockets, links and files. The rest say the same on any computer.
// Tests that need a real Claude Code (*.e2e.test.ts) aren't among them.
const areas = [
  "install",
  "wake",
  "connect",
  "codex",
  "conflicts",
  "multiplayer",
  "runner/multiplayer",
  "pipe",
  "open-url",
  "hooks",
  "update",
  "data-layer/agent-events",
  "data-layer/{claude-code,detached,git,home,identity}.test.ts",
  "session-folder.test.ts",
  "runner/{agent-*,codex-*,colleague-*,conflicts-*,owner-*,environment,lifecycle,main,offices,processes,registry,runner,start-*,strays,take-*}.test.ts",
  "handoff/{check-conflict,focus,git*,index-copy,take,work-so-far}.test.ts",
];
const inAnyCase = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export default defineConfig({
  root: `${import.meta.dirname}/../..`,
  resolve: { tsconfigPaths: true },
  test: {
    include: areas.map((area) => (area.endsWith(".ts") ? `src/${area}` : `src/${area}/**/*.test.ts`)),
    exclude: ["**/node_modules/**", "**/*.e2e.test.ts"],
    testNamePattern: new RegExp(`^(?!(${windowsOnly.tests.map(inAnyCase).join("|")}))`),
    maxWorkers: filesAtATime(),
    testTimeout: 30_000,
  },
});
