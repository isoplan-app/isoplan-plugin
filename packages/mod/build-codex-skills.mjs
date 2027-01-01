// Writes Codex's skills, codex/skills/<name>/, from codex/skill-texts/<name>.md: a line that describes
// the skill, `---`, and what Codex's model is told when it is given the skill. A person changes the text
// there, never in codex/skills. The line is for the person, in Codex's own list of what can be typed, which
// cuts it at the window's edge, so it is a short one of its own. Each skill is one of Claude Code's commands
// (commands/<name>.md), and where the two tell the model the same, the text takes the command's words instead
// of having its own: `{{step N}}` is the step N of its numbered list, and `{{item name}}` the line of its other
// list that begins `- name:`. What several skills say is in
// codex/skill-texts/shared/<part>.md, and comes in with `{{shared <part>}}`; `{{name}}` is the skill's.
//
// They aren't in a folder named skills in the plugin's root, since Claude Code would load them from there.
// build.mjs runs this, and plugin.test.ts checks that what is committed is what it writes.

import fs from "node:fs";
import path from "node:path";

const mod = import.meta.dirname;

// Only the person starts one, by typing its name: the model isn't offered it.
const POLICY = "policy:\n  allow_implicit_invocation: false\n";

/** The step `n` of a command's numbered list. */
function step(name, n) {
  const text = fs.readFileSync(path.join(mod, "commands", `${name}.md`), "utf8").replaceAll("\r\n", "\n");
  return new RegExp(`^${n}\\. ([^]*?)(?=\\n\\d+\\. |\\s*$(?![^]))`, "m").exec(text)?.[1];
}

/** The line of a command's list that begins with `item`. */
function item(name, item) {
  const text = fs.readFileSync(path.join(mod, "commands", `${name}.md`), "utf8").replaceAll("\r\n", "\n");
  return new RegExp(`^- ${item}: .+$`, "m").exec(text)?.[0];
}

/** Each file of codex/skills, by its path from there. */
export function codexSkills() {
  const files = {};
  const texts = path.join(mod, "codex", "skill-texts");
  const read = (file) => fs.readFileSync(path.join(texts, file), "utf8").replaceAll("\r\n", "\n");
  const whole = (text) => text.replace(/\{\{shared ([\w-]+)\}\}/g, (_, part) => whole(read(`shared/${part}.md`).trim()));
  for (const file of fs.readdirSync(texts).filter((file) => file.endsWith(".md")).sort()) {
    const name = path.basename(file, ".md");
    const filled = whole(read(file))
      .replaceAll("{{name}}", name)
      .replace(/\{\{(step|item) ([\w-]+)\}\}/g, (mark, kind, which) => {
        const words = { step, item }[kind](name, which);
        if (!words) throw new Error(`codex/skill-texts/${file}: commands/${name}.md has no ${mark}`);
        return words;
      });
    const [, description, body] = /^(.+)\n---\n([^]+)$/.exec(filled) ?? [];
    if (!body) throw new Error(`codex/skill-texts/${file} isn't a description, "---" and a text`);
    files[`${name}/SKILL.md`] = `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body.trim()}\n`;
    files[`${name}/agents/openai.yaml`] = POLICY;
  }
  return files;
}

export function writeCodexSkills() {
  for (const [file, text] of Object.entries(codexSkills())) {
    const to = path.join(mod, "codex", "skills", file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (!fs.existsSync(to) || fs.readFileSync(to, "utf8") !== text) fs.writeFileSync(to, text);
  }
}
