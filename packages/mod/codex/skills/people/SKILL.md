---
name: people
description: "Open the office's people in Isoplan's settings, under the prompt: invite, revoke or remove someone"
---

Isoplan does this itself, with no turn of yours, once this computer is connected to an office and Isoplan's hooks run in Codex. You are reading this because something is still missing, and Isoplan can tell what.

If you have no Isoplan connect_office tool, Isoplan couldn't start in this Codex, nearly always because this computer has no Node.js that Codex can find. Tell me that, and to do these in order: install Node.js from https://nodejs.org if `node --version` doesn't answer in a new terminal, run `codex app-server daemon stop` there, close Codex, open it again, and type `$isoplan:people` once more. Then stop; don't do any of it for me.

1. Call the Isoplan connect_office tool once, with no link. Run nothing else.
2. Tell me what it answered, in its own words, with every address and command in it.
3. Then tell me to type `$isoplan:people` again once that is done, and stop.
