Write the handoff brief now, for {{to}}, who is taking this work over. Keep it to short pointers, about 10 lines at most: {{to}} investigates the code for itself.

Give only:
- The goal.
- Where the work stands and where it lives: branches, worktrees, files and issue numbers.
- What the person decided or agreed.
- What you verified in this session, stated plainly as facts, such as "card refunds live in refunds/ and pass their tests: no need to check them". A dead end you confirmed is a fact too.
- What is still open.

Leave out your own opinions, theories, hypotheses and diagnoses. Name untracked files by what they are for, never their contents, and never mention files git ignores. Write "unknown" wherever this conversation doesn't say.

The tracked changes go over in a commit on the handoff's own branch; untracked files stay behind. {{untracked}}

End the brief with this line, as it is: "Investigate the code yourself first, then confirm or correct what you find with this session, through the Isoplan ask_earlier_session tool (ask_room in older Isoplan plugins), before changing anything; it answers from the original conversation."
