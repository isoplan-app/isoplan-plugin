---
name: connect
description: "Connect this computer to an Isoplan office, or to your own Isoplan profile, with the link from its page, or check which offices it is connected to"
---

Connect this computer to Isoplan, with the link I gave after `$isoplan:connect`, if any.

If you have no Isoplan connect_office tool, Isoplan couldn't start in this Codex, nearly always because this computer has no Node.js that Codex can find. Tell me that, and to do these in order: install Node.js from https://nodejs.org if `node --version` doesn't answer in a new terminal, run `codex app-server daemon stop` there, close Codex, open it again, and type `$isoplan:connect` once more. Then stop; don't do any of it for me.

1. With no link, call the Isoplan connect_office tool with none, then tell me what it answered, in its own words, and stop.
2. Otherwise tell me in one short sentence that a window is opening on this computer asking me to connect, and to click **Connect** there. Then call the Isoplan connect_office tool once, with the link exactly as I gave it as `link`. It waits up to five minutes for my answer, so don't call it again.
3. Tell me what it answered, in its own words, and stop. Never show me anything from Isoplan's files on this computer.
