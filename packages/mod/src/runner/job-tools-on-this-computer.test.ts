import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { jobToolsOnThisComputer, writeOwnerSkillsPlugin, type JobToolsPlaces } from "./job-tools-on-this-computer.js";

// A Claude folder with its owner's MCP servers, connectors, a skill, a command, an installed plugin and a checkout.
function computer(): JobToolsPlaces {
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const repo = path.join(root, "docs");
  const plugin = path.join(root, "plugins", "acme");
  const write = (file: string, text: string) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text));
  write(
    path.join(claudeDir, ".claude.json"),
    JSON.stringify({
      mcpServers: { mail: { type: "http", url: "http://127.0.0.1:9/mail" }, crm: { type: "http", url: "http://127.0.0.1:9/user-crm" } },
      projects: { [repo]: { mcpServers: { crm: { type: "http", url: "http://127.0.0.1:9/project-crm" } } } },
      claudeAiMcpEverConnected: ["claude.ai Gmail", "claude.ai Slack"],
    }),
  );
  write(path.join(claudeDir, "skills", "outreach", "SKILL.md"), "Draft outreach.");
  write(path.join(repo, ".claude", "commands", "log-it.md"), "Log it.");
  write(path.join(plugin, "skills", "post", "SKILL.md"), "Post it.");
  write(path.join(claudeDir, "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "acme@market": [{ installPath: plugin }] } }));
  return { claudeConfigFile: path.join(claudeDir, ".claude.json"), claudeDir, repo };
}

test("a job's tools as this computer has them: its owner's MCP servers, the checkout's own first; its connectors, the rest listed to disallow; its skills and commands, an installed plugin's by its own name", async () => {
  const places = computer();
  const found = await jobToolsOnThisComputer({ tools: ["Read", "mcp__crm__find_company", "Skill(outreach)", "Skill(log-it)"], afterApproval: { brief: "Send it and post it.", tools: ["mcp__claude_ai_Gmail__send_message", "mcp__mail__send", "Skill(acme:post)"] } }, places);
  if (!found.ok) throw new Error(found.why);
  expect(found.here.run).toMatchObject({ builtIns: ["Read"], servers: { crm: { url: "http://127.0.0.1:9/project-crm" } }, mcpTools: ["mcp__crm__find_company"] });
  expect(found.here.run.skills.map((s) => [s.called, s.kind])).toEqual([
    ["owner:outreach", "folder"],
    ["owner:log-it", "command"],
  ]);
  expect(found.here.afterApproval).toMatchObject({ builtIns: [], servers: { mail: { url: "http://127.0.0.1:9/mail" } }, mcpTools: ["mcp__claude_ai_Gmail__send_message", "mcp__mail__send"] });
  expect(found.here.afterApproval!.skills).toEqual([{ listed: "acme:post", called: "acme:post", kind: "plugin", pluginDir: path.join(path.dirname(places.repo), "plugins", "acme") }]);
  expect(found.here.otherConnectors).toEqual(["claude.ai Slack"]);

  // Its own skills copied into a plugin of the process's own.
  const dir = path.join(tempRoot(), "skills");
  expect(await writeOwnerSkillsPlugin(dir, found.here.run.skills)).toBe(dir);
  expect(fs.readFileSync(path.join(dir, "skills", "outreach", "SKILL.md"), "utf8")).toBe("Draft outreach.");
  expect(fs.readFileSync(path.join(dir, "commands", "log-it.md"), "utf8")).toBe("Log it.");
  expect(JSON.parse(fs.readFileSync(path.join(dir, ".claude-plugin", "plugin.json"), "utf8")).name).toBe("owner");
});

test("a tool this computer lacks is refused, saying which and why: an MCP server, a connector, a skill, and a plugin's MCP server, which an employee can't load", async () => {
  const places = computer();
  const why = async (tool: string) => {
    const found = await jobToolsOnThisComputer({ tools: ["Read"], afterApproval: { brief: "Finish it.", tools: [tool] } }, places);
    return found.ok ? null : found.why;
  };
  expect(await why("mcp__notion__add_page")).toBe("mcp__notion__add_page: this computer has no MCP server of yours named notion; add it with claude mcp add, or name a tool you have");
  expect(await why("mcp__claude_ai_Drive__upload")).toContain("no claude.ai connector Drive connected");
  expect(await why("Skill(research)")).toBe("Skill(research): this computer has no skill or command of yours named research");
  expect(await why("Skill(acme:research)")).toContain("named acme:research");
  expect(await why("mcp__plugin_acme_crm__log_email")).toContain("a plugin's MCP server's, which an employee can't load");
});
