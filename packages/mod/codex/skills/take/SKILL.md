---
name: take
description: "Take an Isoplan handover with its take code, from its email, its page or the floor - checks out its branch here and loads its brief"
---

Take the Isoplan handoff whose take code I gave after `$isoplan:take`.

1. A take code is eight characters, written like `ABCD-EFGH`: only the letters A to Z without I and O, and the digits 2 to 9, with one dash in the middle or none. It may be followed by `--office` and the office it comes from: a name or a server's address or host, of letters, digits and `. : / _ -` only. If what is given above isn't exactly that, say it isn't a take code and stop without running anything.
2. Otherwise call the Isoplan take_handover tool with the code as `code`, and the office, when I gave one, as `office`.
3. If it says nothing was taken, tell me why and what it says to do, and stop.
4. Otherwise do what its answer says.
