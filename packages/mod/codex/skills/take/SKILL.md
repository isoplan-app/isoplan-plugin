---
name: take
description: "Take an Isoplan handover with its take code, from its email, its page or the floor - checks out its branch here and loads its brief"
---

Take the Isoplan handoff whose take code I gave after `$isoplan:take`. If a note from Isoplan with this message says it has been taken and holds its brief, do what that note says and none of what follows.

1. A take code is eight characters, written like `ABCD-EFGH`: only the letters A to Z without I and O, and the digits 2 to 9, with one dash in the middle or none. It may be followed by `--office` and the office it comes from: a name or a server's address or host, of letters, digits and `. : / _ -` only. If what is given above isn't exactly that, say it isn't a take code and stop without running anything.
2. Otherwise call the Isoplan take_handover tool with the code as `code`, and the office, when I gave one, as `office`.
3. If it says nothing was taken, tell me why and what it says to do, and stop.
4. Otherwise you are taking this work over: read the brief in its answer, which the person who handed it over had written for you. If the answer says the work is in a worktree, tell me its path first, and work only there. If a checkout failed (for any repo), or the answer says the repo's setup script hasn't been run, say so first. Then investigate the code yourself, and confirm or correct what you find with the session it came from, through the Isoplan ask_earlier_session tool. Then say where things stand and what you would do next, and wait for me before changing anything.
   If the answer says it is a spin-off, you are starting the new task it gives, not taking the work over: read the task first, then the brief written for it, investigate and confirm what you find in the same way, and say what you take the task to be and what you would do first.
