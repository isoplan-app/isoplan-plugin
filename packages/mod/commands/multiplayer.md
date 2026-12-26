---
description: Bring in a colleague while you work - they look at this work from a session of their own, and their agent sends yours their view
argument-hint: <their name or email> [what you want their view on] | end
disable-model-invocation: true
---

Make this a multiplayer session, through Isoplan, with the person named here, followed by anything I want their view on: $ARGUMENTS

If what is given is only `end`, or nothing, stop there: tell me that this command didn't run in this session, that running `claude update` in a terminal and then opening this session again with /resume brings it here, and that until then I can start or end a multiplayer session on the Isoplan floor. Run nothing.

Otherwise call the Isoplan multiplayer_invite tool once, with:

- person: the name or email I typed first above, spelled as I typed it, and nothing after it: for "Sam's view on refunds", Sam. Someone may have a last name: take it in when I typed it. Never invite anyone I didn't name.
- title: one to four plain words naming the work, with no jargon, such as "Refund button".
- summary: one or two plain sentences for them to read, saying what the work is and what I want their view on. No file paths, no jargon.
- brief: for their agent, at most 8,000 characters, and short is better. Say what the work is for, what is decided and why, what is still open, which files and decisions matter (by path and line, not pasted), and what the view is wanted on. Their agent has a copy of the repo, perhaps without your newest changes, and can ask this session questions later.

Write only what you know from this session: don't start new work to find it out. Never put a password, a key or another secret in it, and never paste a file git doesn't track.

Then tell me in a sentence what the tool said. If it says something must change, change that and call it once more; if it can't be done, tell me why and stop. If you don't have the tool, tell me to run `claude update` in a terminal, open this session again with /resume and type the command again, and that until then I can do the same on the Isoplan floor.
