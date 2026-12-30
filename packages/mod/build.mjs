// Bundles the hooks module and its end of the runner's pipe (dist/pipe.js) into dist/, each one ESM
// file with protocol and zod inlined, so the plugin runs from a git checkout with no install step,
// plus dist/data-layer.js (kept for older code: src/data-layer/main.ts), the
// wake hook (which install copies into the config folder), the install script, the runner, the
// handoff commands' script, the ask_earlier_session, ask_lead, reply and message tools' script, the ask_expert tool's script, the start_session tool's script, the report tool's script, the isoplan:// link handler (src/connect), /isoplan:repos's script, /isoplan:review-expert-suggestion's, the employee builder's tools' script, the band's Open summary's (dist/open-url.js), the band's settings menu's (dist/settings.js), a multiplayer session's requests' (dist/multiplayer.js), what an agent says about a conflict's (dist/conflict.js), the band's profile offer's (dist/profile-offer.js) and the usage counter's (dist/count-usage.js),
// and dist/codex.js, all of Isoplan inside Codex (src/codex), but for dist/codex-start.js, which puts it back in place. Codex's skills are written here too
// (build-codex-skills.mjs).
// dist/ is committed: rebuild it with every change to src/.

import { build } from "rolldown";
import { writeCodexSkills } from "./build-codex-skills.mjs";

const common = { platform: "node", cwd: import.meta.dirname, logLevel: "warn" };
const output = { format: "esm", codeSplitting: false, sourcemap: false };

await build([
  { ...common, input: "src/hooks/register.ts", output: { ...output, file: "dist/hooks.js" } },
  { ...common, input: "src/data-layer/main.ts", output: { ...output, file: "dist/data-layer.js" } },
  { ...common, input: "src/pipe/entry.ts", output: { ...output, file: "dist/pipe.js" } },
  { ...common, input: "src/wake/main.ts", output: { ...output, file: "dist/wake.js" } },
  { ...common, input: "src/install/main.ts", output: { ...output, file: "dist/install.js" } },
  { ...common, input: "src/runner/main.ts", output: { ...output, file: "dist/runner.js" } },
  { ...common, input: "src/handoff/main.ts", output: { ...output, file: "dist/handoff.js" } },
  { ...common, input: "src/ask/main.ts", output: { ...output, file: "dist/ask.js" } },
  { ...common, input: "src/ask/expert-main.ts", output: { ...output, file: "dist/ask-expert.js" } },
  { ...common, input: "src/lead/main.ts", output: { ...output, file: "dist/start-session.js" } },
  { ...common, input: "src/task/main.ts", output: { ...output, file: "dist/report.js" } },
  { ...common, input: "src/connect/main.ts", output: { ...output, file: "dist/connect.js" } },
  { ...common, input: "src/repos/main.ts", output: { ...output, file: "dist/repos.js" } },
  { ...common, input: "src/expert-creation-suggestion/main.ts", output: { ...output, file: "dist/review-expert-creation-suggestion.js" } },
  { ...common, input: "src/builder-tool/main.ts", output: { ...output, file: "dist/builder-tool.js" } },
  { ...common, input: "src/open-url/main.ts", output: { ...output, file: "dist/open-url.js" } },
  { ...common, input: "src/profile-offer/main.ts", output: { ...output, file: "dist/profile-offer.js" } },
  { ...common, input: "src/usage/main.ts", output: { ...output, file: "dist/count-usage.js" } },
  { ...common, input: "src/settings/main.ts", output: { ...output, file: "dist/settings.js" } },
  { ...common, input: "src/multiplayer/main.ts", output: { ...output, file: "dist/multiplayer.js" } },
  { ...common, input: "src/conflicts/main.ts", output: { ...output, file: "dist/conflict.js" } },
  { ...common, input: "src/codex/main.ts", output: { ...output, file: "dist/codex.js" } },
  { ...common, input: "src/codex/start/main.ts", output: { ...output, file: "dist/codex-start.js" } },
]);

writeCodexSkills();
