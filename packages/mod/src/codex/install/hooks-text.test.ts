import { describe, expect, test } from "vitest";
import { HOOK_ENTRIES, SERVER } from "../hook-tool/hook-entries.js";
import { isBare, ourPlaces, withOurHooks, withoutOurHooks } from "./hooks-text.js";

type Group = { matcher?: string | null; hooks?: unknown[] };
type File = { description?: string; hooks: Record<string, Group[]> };
const parsed = (text: string) => JSON.parse(text) as File;
const EVENTS = Object.keys(HOOK_ENTRIES);
const ours = (event: string) => ({ hooks: [HOOK_ENTRIES[event as keyof typeof HOOK_ENTRIES]] });
const isOurs = (group: Group) => JSON.stringify(group).includes(`"server":"${SERVER}"`);

// hooks.json as other tools, people and their editors leave it.
const FILES: Record<string, string> = {
  "two tools', by hand": `{
  "description": "my hooks \\u2013 don't touch",
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "^Bash$",
        "hooks": [
          { "type": "command", "command": "python3 \\"$HOME/.codex/guard.py\\"", "timeout": 5e0, "statusMessage": "Guard" }
        ]
      },
      { "hooks": [{ "type": "command", "command": "~/bin/log.sh", "async": true }] }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "afplay /System/Library/Sounds/Glass.aiff"
          },
          {
            "type": "mcp_tool",
            "server": "tracker",
            "tool": "stopped",
            "input": { "id": "\${session_id}" }
          }
        ]
      }
    ],
    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "true" }] }]
  }
}
`,
  "four spaces, and no line end at the end": `{
    "hooks": {
        "SessionStart": [
            {
                "matcher": "startup|resume",
                "hooks": [
                    {
                        "type": "command",
                        "command": "node C:\\\\tools\\\\start.js"
                    }
                ]
            }
        ]
    }
}`,
  tabs: `{\n\t"hooks": {\n\t\t"Stop": [\n\t\t\t{\n\t\t\t\t"hooks": [\n\t\t\t\t\t{\n\t\t\t\t\t\t"type": "command",\n\t\t\t\t\t\t"command": "x"\n\t\t\t\t\t}\n\t\t\t\t]\n\t\t\t}\n\t\t]\n\t}\n}\n`,
  "one line, no spaces": `{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"notify"}]}],"Notification":[]}}`,
  "one line, with spaces": `{"hooks": {"UserPromptSubmit": [{"hooks": [{"type": "command", "command": "echo: a, b"}]}]}}\n`,
  "no hooks yet": `{\n  "description": "nothing here"\n}\n`,
};

describe.each(Object.entries(FILES))("%s", (_, unix) => {
  describe.each([
    ["\\n", unix],
    ["\\r\\n", unix.replaceAll("\n", "\r\n")],
  ])("with %s", (__, file) => {
    const added = withOurHooks(file);

    test("each event has Isoplan's group last, and every other as it was", () => {
      const was = parsed(file).hooks ?? {};
      const now = parsed(added);
      expect(now.description).toBe(parsed(file).description);
      for (const event of EVENTS) {
        const others = (was[event] ?? []).filter((group) => group.hooks?.length);
        expect(now.hooks[event]!.filter((group) => !isOurs(group) && group.hooks?.length)).toEqual(others);
        expect(now.hooks[event]!.filter(isOurs)).toEqual([ours(event)]);
      }
      for (const event of Object.keys(was)) if (!EVENTS.includes(event)) expect(now.hooks[event]).toEqual(was[event]);
      // Each place Codex knows another tool's entry by is still that entry's.
      for (const [event, groups] of Object.entries(was)) groups.forEach((group, i) => group.hooks?.length && expect(now.hooks[event]![i]).toEqual(group));
    });

    test("line ends are the file's own, and its lines are all still there", () => {
      expect(added.replaceAll("\r\n", "").includes(file.includes("\r\n") ? "\n" : "\r")).toBe(false);
      const lines = added.split(/\r?\n/).map((line) => line.replace(/,$/, ""));
      if (file.includes("\n  ") || file.includes("\t")) for (const line of file.split(/\r?\n/)) expect(lines).toContain(line.replace(/,$/, ""));
    });

    test("a second time changes nothing, and taken out it is the file from before", () => {
      expect(withOurHooks(added)).toBe(added);
      const out = withoutOurHooks(added);
      expect(withoutOurHooks(out)).toBe(out);
      if ("hooks" in parsed(file)) expect(out).toBe(file);
      expect(parsed(out)).toEqual({ ...parsed(file), hooks: parsed(file).hooks ?? {} });
    });
  });
});

test.each([null, "", " \r\n"])("no file, or an empty one, is made and is bare again without Isoplan's: %j", (file) => {
  const made = withOurHooks(file);
  expect(parsed(made)).toEqual({ hooks: Object.fromEntries(EVENTS.map((event) => [event, [ours(event)]])) });
  expect(made).toBe(JSON.stringify(parsed(made), null, 2) + "\n");
  expect(isBare(withoutOurHooks(made))).toBe(true);
  expect(isBare(FILES["no hooks yet"]!)).toBe(false);
});

const other = (n: number) => ({ hooks: [{ type: "command", command: `tool ${n}` }] });
const fileOf = (hooks: Record<string, unknown[]>) => JSON.stringify({ hooks }, null, 2);

describe("another tool's entry after Isoplan's", () => {
  const both = fileOf({ ...Object.fromEntries(EVENTS.map((event) => [event, [other(1), ours(event), other(2)]])) });

  test("keeps its place when Isoplan's is taken out, and Isoplan's goes back there", () => {
    const out = withoutOurHooks(both);
    for (const event of EVENTS) expect(parsed(out).hooks[event]).toEqual([other(1), { hooks: [] }, other(2)]);
    expect(withOurHooks(out)).toBe(both);
  });

  test("keeps its place when Isoplan's changes, which it does where it is", () => {
    const older = both.replaceAll('"statusMessage": "Isoplan"', '"statusMessage": "An older one"').replaceAll('"timeout": 10\n', '"timeout": 5\n');
    expect(older).not.toBe(both);
    expect(withOurHooks(older)).toBe(both);
  });
});

test("an entry of Isoplan's that is there twice, for an event it no longer uses, or among another tool's, goes", () => {
  const stop = ours("Stop");
  const file = fileOf({
    Stop: [stop, other(1), stop, other(2)],
    PermissionRequest: [other(1), ours("Stop")],
    PostCompact: [ours("Stop")],
    PreToolUse: [{ hooks: [other(1).hooks[0], ours("PreToolUse").hooks[0], other(2).hooks[0]] }],
  });
  const { hooks } = parsed(withOurHooks(file));
  expect(hooks.Stop).toEqual([stop, other(1), { hooks: [] }, other(2)]);
  expect(hooks.PermissionRequest).toEqual([other(1)]);
  expect(hooks.PostCompact).toEqual([ours("PostCompact")]);
  expect(hooks.PreToolUse).toEqual([{ hooks: [other(1).hooks[0], other(2).hooks[0]] }, ours("PreToolUse")]);
  expect(withoutOurHooks(file)).not.toContain(`"${SERVER}"`);
});

test("the places of Isoplan's entries are named as Codex names them", () => {
  const file = withOurHooks(fileOf({ UserPromptSubmit: [other(1)], Stop: [other(1), other(2)] }));
  expect(ourPlaces(file).sort()).toEqual(
    ["interrupt:0:0", "post_compact:0:0", "post_model_request:0:0", "post_tool_use:0:0", "pre_tool_use:0:0", "session_start:0:0", "stop:2:0", "subagent_start:0:0", "subagent_stop:0:0", "user_prompt_submit:1:0"],
  );
  expect(ourPlaces("not json")).toEqual([]);
});

test.each(['{ "hooks": {} } // mine', '\uFEFF{ "hooks": {} }', "[]", '{ "hooks": [] }', '{ "hooks": { "Stop": {} } }', '{ "hooks": {}, "hooks": {} }', '{ "hooks": { "Stop": [], "Stop": [] } }', '{ "hooks": { "Stop": [], } }'])(
  "a file Codex wouldn't read is left alone: %s",
  (file) => {
    expect(() => withOurHooks(file)).toThrow();
    expect(() => withoutOurHooks(file)).toThrow();
  },
);
