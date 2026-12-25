---
name: handover
description: "Hand this session's work over to someone in the Isoplan office, or to a new session of yours, with a brief you write; give it a new task of its own to make it a spin-off"
---

Hand this session's work over, through Isoplan, to the person I named after `$isoplan:handover`, with any new task for it after a colon.

1. The name is everything before the first `:`, if there is one, and the new task is everything after it. A name is at most 80 characters of letters, digits, spaces and `. _ @ -`, starting with a letter or digit, so it can be their email. If what is given above isn't, say so and stop without running anything. `me` hands it to a new session of my own, which opens with the brief and can ask this session questions: use `me` as the name in the steps below.
   If no task was given, ask me once whether the new session should carry on this work, or start a new task of its own, and if so what the task is. With a task this is a spin-off: the new session starts on that task, with a brief written for it, and can ask this session questions. Either way, this session carries on with what it was doing afterwards.
2. Call the Isoplan prepare_handover tool with the name as `to`, and the task, if there is one, as `task`, exactly as I gave it. It checks what would go and answers with a handoff id and how to write the brief.
   If it says it can't hand over from here, tell me why and what it says to do, and stop. If it says more than one office takes this repo, ask me which of the offices it names to hand over in, then call it again with that one as `office`.
3. Write the title, the summary and the brief it asks for, then call the Isoplan hand_over tool with them, the handoff id and the same name. It checks with the office first, then commits the tracked changes to the handoff's own branch, scans the brief and the commits for secrets, pushes that branch alone and sends the brief.
4. Tell me what it answered, word for word, including how the person is told. Always give me the take command it names on a line of its own, so I can pass it on, or, for a handover to me, run it in a new session. If it names a file holding the link to join the office, tell me the file's path; never open that file or repeat the link.
   If it says that something has to be put right first, do what it says. Where that is a decision, such as pushing something it thinks holds a secret, ask me, and never decide it yourself.
