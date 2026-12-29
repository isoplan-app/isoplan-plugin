import { expect, test } from "vitest";
import { isInToml, tomlFlag } from "./toml-flag.js";

const ID = "isoplan@isoplan";
const flag = (text: string) => tomlFlag(text, ["plugins", ID, "enabled"]);

// Each of these Codex 0.180.0 itself reads as "installed, disabled".
test.each([
  `[plugins."${ID}"]\nenabled = false`,
  `[ plugins . '${ID}' ]\r\nenabled   =   false # for now\r\n`,
  `[plugins]\n"${ID}" = { enabled = false }`,
  `[plugins]\n'${ID}'.enabled=false`,
  `plugins."${ID}".enabled = false`,
  `plugins = { "other@isoplan" = { enabled = true }, "${ID}" = { note = "a } b", enabled = false } }`,
])("off: %s", (text) => {
  expect(flag(text)).toBe(false);
  expect(flag(text.replace("false", "true"))).toBe(true);
});

test("found among the rest of a config.toml, whose strings and lists may look like it", () => {
  const rest = `\uFEFFmodel = "gpt" # [plugins."${ID}"]
notes = """
[plugins."${ID}"]
enabled = false
"""
path = 'C:\\Users\\me'
list = [
  ["a", "b"], # one
  ["enabled = false"],
  { x = 1 },
]
since = 1979-05-27 07:32:00
[[hooks.Stop]]
enabled = false
[plugins."other@isoplan"]
enabled = false
[marketplaces.isoplan]
source = '\\\\?\\C:\\mk'
`;
  expect(flag(rest)).toBeNull();
  expect(flag(`${rest}[plugins."${ID}"]\nenabled = false\n[tui]\ntheme = "x"\n`)).toBe(false);
});

test.each(["", "enabled = false", `[plugins."${ID}"]`, `[plugins."${ID}"]\nenabled = "false"`, `[plugins."${ID}"\nenabled = false`, "= 1", `plugins = { "${ID}" = {`, "a = [", 'a = "'])("not said, or not TOML: %s", (text) => {
  expect(flag(text)).toBeNull();
});

test.each([
  [true, `[plugins."${ID}"]\n`],
  [true, `plugins."${ID}".enabled = false`],
  [true, `[plugins]\n"${ID}" = {}`],
  [true, `[plugins."${ID}".mcp_servers.isoplan]\nenabled = false`],
  [false, ""],
  [false, `[plugins."other@isoplan"]\nenabled = true\n[marketplaces.isoplan]\nsource = "${ID}"`],
  [null, `[plugins."${ID}"`],
])("whether a file names it: %s", (isIn, text) => {
  expect(isInToml(text, ["plugins", ID])).toBe(isIn);
});
