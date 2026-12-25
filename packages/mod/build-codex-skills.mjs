// Writes Codex's skills, codex/skills/<name>/, from codex/skill-texts/<name>.md: a line that describes
// the skill, `---`, and what Codex's model is told when it is given the skill. A person changes the text
// there, never in codex/skills. Each skill is one of Claude Code's commands (commands/<name>.md), and where
// the two say the same, the text takes the command's words instead of having its own: `{{description}}` is
// the command's description, and `{{step N}}` the step N of its numbered list. What several skills say
// is in codex/skill-texts/shared/<part>.md, and comes in with `{{shared <part>}}`; `{{name}}` is the skill's.
//
// They aren't in a folder named skills in the plugin's root, since Claude Code would load them from there.
// build.mjs runs this, and plugin.test.ts checks that what is committed is what it writes.

import fs from "node:fs";
import path from "node:path";

const mod = import.meta.dirname;

// Only the person starts one, by typing its name: the model isn't offered it.
const POLICY = "policy:\n  allow_implicit_invocation: false\n";

function command(name) {
  const text = fs.readFileSync(path.join(mod, "commands", `${name}.md`), "utf8").replaceAll("\r\n", "\n");
  return {
    description: /^description: (.+)$/m.exec(text)?.[1],
    step: (n) => new RegExp(`^${n}\\. ([^]*?)(?=\\n\\d+\\. |\\s*$(?![^]))`, "m").exec(text)?.[1],
  };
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
      .replace(/\{\{(?:(description)|step (\d+))\}\}/g, (mark, description, n) => {
        const words = description ? command(name).description : command(name).step(n);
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
