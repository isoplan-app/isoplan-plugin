import { describe, expect, test } from "vitest";
import { addSetting, settingsAt, takeOutSetting } from "./toml-edit.js";
import { after, before, FOOTER_VALUE as VALUE, TOML_FILES } from "./toml-files-fixture.js";

const NAME = ["tui", "status_line_provider"];
const add = (text: string) => addSetting(text, "tui", "status_line_provider", VALUE);
const out = (text: string, isTableNew = false) => takeOutSetting(text, NAME, isTableNew ? { emptyTable: "tui" } : {});

describe.each(Object.entries(TOML_FILES))("into %s", (_, file) => {
  test.each([
    ["\\n", (text: string) => text],
    ["\\r\\n", (text: string) => text.replaceAll("\n", "\r\n")],
    ["a byte order mark", (text: string) => `\uFEFF${text}`],
  ])("with %s, and out again", (__, as) => {
    const added = add(as(before(file)));
    expect(added.text).toBe(as(after(file)));
    expect(out(added.text, added.isTableNew)).toBe(as(before(file)));
  });
});

test.each([
  [`tui = { theme = "x" }\n`, `tui = { status_line_provider = ${VALUE}, theme = "x" }\n`],
  [`tui = {theme = "x"}\n`, `tui = { status_line_provider = ${VALUE}, theme = "x"}\n`],
  [`tui = {}\n`, `tui = { status_line_provider = ${VALUE} }\n`],
  [`tui = {\n  theme = "x", # mine\n}\n`, `tui = { status_line_provider = ${VALUE}, \n  theme = "x", # mine\n}\n`],
])("into an inline table: %s", (text, wanted) => {
  const added = add(text);
  expect(added).toEqual({ text: wanted, isTableNew: false });
  expect(settingsAt(out(added.text), NAME)).toEqual([]);
  expect(settingsAt(out(added.text), ["tui"]).length).toBe(settingsAt(text, ["tui"]).length);
});

test("into nothing at all, and out again", () => {
  expect(add("")).toEqual({ text: `[tui]\nstatus_line_provider = ${VALUE}\n`, isTableNew: true });
  expect(out(add("").text, true)).toBe("");
});

test("a last line with no line end gets none", () => {
  const added = add('[tui]\ntheme = "x"');
  expect(added.text).toBe(`[tui]\ntheme = "x"\nstatus_line_provider = ${VALUE}`);
  expect(out(added.text)).toBe('[tui]\ntheme = "x"');
  expect(add('model = "x"').text).toBe(`model = "x"\n\n[tui]\nstatus_line_provider = ${VALUE}\n`);
});

test.each(['tui = "x"', "[[tui]]\na = 1", "[tui\n", "= 1", 'a = "', 'a = 1 2\n[tui]', "a = { b = 1 c = 2 }"])("nothing goes into what isn't a table, or isn't TOML: %s", (text) => {
  expect(() => add(text)).toThrow();
});

test.each([
  [`[tui]\ntheme = "x"\n\n[tui.status_line_provider]\nserver = "isoplan"\ntool = "footer"\n\n[features]\nhooks = true\n`, `[tui]\ntheme = "x"\n\n\n[features]\nhooks = true\n`],
  [`[tui]\nstatus_line_provider.server = "isoplan" # a\nstatus_line_provider.tool = "footer"\ntheme = "x"\n`, `[tui]\ntheme = "x"\n`],
  [`status = 1\ntui.status_line_provider = ${VALUE}`, "status = 1"],
  [`tui.status_line_provider = ${VALUE}\nstatus = 1`, "status = 1"],
  [`tui = { theme = "x", status_line_provider = ${VALUE} }`, `tui = { theme = "x" }`],
])("taken out however it is written: %s", (text, wanted) => {
  expect(out(text)).toBe(wanted);
});

test("a table made for it stays once something else is in it", () => {
  const { text, isTableNew } = add('model = "x"\n');
  expect(isTableNew).toBe(true);
  expect(out(text.replace("[tui]\n", '[tui]\ntheme = "y"\n'), true)).toBe('model = "x"\n\n[tui]\ntheme = "y"\n');
  // One the person had, empty, isn't Isoplan's to take out.
  expect(out(add("[tui]\n").text)).toBe("[tui]\n");
});
