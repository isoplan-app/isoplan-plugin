// config.toml as Codex, other tools and people leave it, for the tests that put Isoplan's footer in one and
// take it out again: by its text here, and with a real Codex reading each (kit-codex/own-parts.test.ts).

/** What is put in. */
export const FOOTER_VALUE = '{ server = "isoplan", tool = "footer" }';

/** Each file, by what is special in it. A line that starts with + is what is added. */
export const TOML_FILES: Record<string, string> = {
  "what Codex writes itself": `model = "gpt-5.5"
model_reasoning_effort = "high"

[projects.'c:\\users\\sam\\shop']
trust_level = "trusted"

[tui]
theme = "dracula"
+status_line_provider = ${FOOTER_VALUE}

[tui.model_availability_nux]
"gpt-5.5" = 4

[marketplaces.isoplan]
last_updated = "2026-12-20T09:00:00Z"
source_type = "git"
source = "https://github.com/isoplan-app/isoplan-plugin.git"

[plugins."isoplan@isoplan"]
enabled = true

[hooks.state."C:\\\\Users\\\\sam\\\\.codex\\\\hooks.json:stop:0:0"]
trusted_hash = "sha256:adc3ebb585f761af401c34f203e44029ab99c94c84e96127adc08fb0a4149da7"
`,
  "only a table inside it": `[tui.keymap.global]
open_editor = "ctrl-g" # mine
+
+[tui]
+status_line_provider = ${FOOTER_VALUE}
`,
  "comments, in it and after it": `# my settings
[tui] # how it looks
# keep this one
  notifications = [
    "agent-turn-complete", # done
    "approval-requested",
  ] # both
+  status_line_provider = ${FOOTER_VALUE}
  # status_line_provider = "default"

# servers
[mcp_servers.docs]
command = "npx"
args = ["-y", "@acme/docs"]
env = { TOKEN = "a # b", "x.y" = "1" }
`,
  "an empty one": `[tui]
+status_line_provider = ${FOOTER_VALUE}
[features]
hooks = true
`,
  "a name in quotes": `[ "tui" ]
animations = false
+status_line_provider = ${FOOTER_VALUE}
`,
  "dots, above every table": `tui.theme = "x"
tui.notifications = true
+tui.status_line_provider = ${FOOTER_VALUE}
model = "gpt-5.5"

[features]
`,
  "long strings that look like it": `notes = """
[tui]
theme = "no"
"""
other = '''
status_line_provider = "default"'''
+
+[tui]
+status_line_provider = ${FOOTER_VALUE}
`,
};

export const before = (file: string): string => file.replace(/^\+.*\n/gm, "");
export const after = (file: string): string => file.replace(/^\+/gm, "");
