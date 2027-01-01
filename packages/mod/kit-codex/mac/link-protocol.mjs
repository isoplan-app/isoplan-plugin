// The app takes @isoplan/protocol from npm. Until the one that the plugin's clone has is published there,
// the app's clone gets that one, with the override its pnpm-workspace.yaml has for a change across both.

import fs from "node:fs";
import path from "node:path";

/** Every built file of the protocol in `folder`, by name; null when it has none. */
function built(folder) {
  const dist = path.join(folder, "dist");
  if (!fs.existsSync(dist)) return null;
  return fs.globSync("**/*.js", { cwd: dist }).sort().map((file) => `${file}\n${fs.readFileSync(path.join(dist, file), "utf8")}`).join("\n");
}

/** Whether the app has the protocol that the plugin's clone has. */
export const hasSameProtocol = (app, protocol) => built(path.join(app, "packages", "server", "node_modules", "@isoplan", "protocol")) === built(protocol);

/** Turns the override on, for the protocol in `protocol`: the app is to be installed again after it. */
export function linkProtocol(app, protocol) {
  const file = path.join(app, "pnpm-workspace.yaml");
  const text = fs.readFileSync(file, "utf8");
  const override = /^#? ?overrides:\r?\n#? +"@isoplan\/protocol": .*$/m;
  if (!override.test(text)) throw new Error("pnpm-workspace.yaml has no override for @isoplan/protocol to turn on");
  fs.writeFileSync(file, text.replace(override, () => `overrides:\n  "@isoplan/protocol": ${JSON.stringify(`link:${protocol}`)}`));
}
