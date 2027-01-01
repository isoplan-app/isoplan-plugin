// hooks.json as other tools, people and their editors leave it, for the tests that put Isoplan's hooks in
// one and take them out again: by its text here, and with a real Codex reading each
// (kit-codex/own-parts.test.ts).

/** Each file, by what is special in it. */
export const HOOKS_FILES: Record<string, string> = {
  "two tools', by hand": `{
  "description": "my hooks \\u2013 don't touch",
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "^Bash$",
        "hooks": [
          { "type": "command", "command": "python3 \\"$HOME/.codex/guard.py\\"", "timeout": 5, "statusMessage": "Guard" }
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
