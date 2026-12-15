# Mac test: headless handovers and conflicts

Instructions for Claude Code on a Mac. The person running this test has cloned this repo and asked you to follow this file. Work through the steps in order. Some steps need the person to do something (type a slash command, click in a browser or a dialog): stop at those, tell them exactly what to do, and wait.

Never print a token, a pairing secret or the contents of `pairing.json`. Report only whether a field is present.

The office is **internal**: `https://internal.isoplan.app`. It already takes this repo (`github.com/isoplan-app/isoplan-plugin`).

Record every step's result as you go. Each step has an id (`S1`, `S2`, …). For each one, keep: `status` (`pass`, `fail`, `skipped` or `blocked`), `observed` (what you saw, one or two sentences, with the exact error text if any) and `evidence` (the command you ran and the relevant lines of its output, at most 10 lines).

## S1. The computer

Run and record:

```sh
sw_vers; uname -m; git --version; node --version; claude --version; echo "$SHELL"
```

Pass when git is 2.38 or later (needed for `git merge-tree --write-tree`) and Claude Code is 2.1.312 or later (needed for the band's Take it).

## S2. Install the plugin (the person does this)

Ask the person to type these in a Claude Code session, one at a time, then quit and start a new Claude Code session in this repo's folder, and to tell you when that's done:

```
/plugin marketplace add isoplan-app/isoplan-plugin
/plugin install isoplan@isoplan
```

If the plugin is already installed on this Mac, ask the person instead to type `/plugin update`, then quit and start a new Claude Code session in this repo's folder.

Then, in the new session, check `~/.claude/plugins/installed_plugins.json` for an `isoplan` entry and record its version. Pass when it is 0.26.5 or later.

## S3. What the first session installed

Check each and record what you find:

```sh
ls -d ~/.claude/isoplan/"Isoplan Connect.app"
ls ~/Library/LaunchAgents/ | grep dev.isoplan.runner
launchctl list | grep dev.isoplan.runner
ps -ax -o pid,command | grep -E "runner\.mjs|dist/runner" | grep -v grep
tail -20 ~/.claude/isoplan/logs/runner.log
ls -d ~/Applications/Isoplan.app 2>&1
```

If this Mac isn't paired yet (no `~/.claude/isoplan/pairing.json`), ask the person what Isoplan's part of the status line, under the prompt, says now. Expected: `not connected · get started: https://accounts.isoplan.app/start?plan=free`, with no "Isoplan" repeated. Record it exactly.

Pass when the link handler app, the LaunchAgent plist and a running runner are all there. `~/Applications/Isoplan.app` is expected to be missing: the desktop app has no release yet, so the runner runs on node. Record any error lines in `runner.log`.

## S4. Pair this Mac with internal (the person does this)

If `~/.claude/isoplan/pairing.json` exists and `runner.log` shows the runner answering through `wss://internal.isoplan.app/data-layer`, this Mac is already paired: mark S4 `skipped` with that evidence and go to S5.

Ask the person to:
1. open `https://internal.isoplan.app` in their browser and sign in;
2. press **Connect Claude Code**;
3. let the browser open the `isoplan://` link;
4. approve in the macOS dialog that appears.

Ask them what each step showed: whether the browser asked to open "Isoplan Connect", whether a dialog appeared and what it said, word for word. Expected dialog: "Connect this computer to internal.isoplan.app as <name> (<email>)?" and one line "Only connect if you just pressed Connect Claude Code there." Also ask what the status line says afterwards. Record their answers in `observed`.

Then check:

```sh
test -f ~/.claude/isoplan/pairing.json && echo "pairing.json present"
grep -o '"server" *: *"[^"]*"' ~/.claude/isoplan/pairing.json | head -3
tail -5 ~/.claude/isoplan/logs/runner.log
```

Pass when `runner.log` has a line saying the runner is answering through `wss://internal.isoplan.app/data-layer`. If pairing fails, record the exact error and mark S5 to S9 `blocked`.

## S5. This session reaches the office

Run `/isoplan:connect` (ask the person to type it). Record what it prints. Pass when it says this computer is connected to internal.

## S6. Conflict detection between two sessions

This needs two sessions in two worktrees of this repo, on two branches, both pushed. Use a scratch file so nothing real changes.

1. In this session:

   ```sh
   git fetch origin
   git worktree add -b mac-test/conflict-a ../mac-test-a origin/main
   git worktree add -b mac-test/conflict-b ../mac-test-b origin/main
   ```

2. Using your Edit or Write tool (not a shell command), create `../mac-test-a/MAC-TEST-SCRATCH.md` with these two lines:

   ```
   # Scratch file for the Mac test
   The colour of the button is blue.
   ```

   Commit and push it:

   ```sh
   cd ../mac-test-a && git add MAC-TEST-SCRATCH.md && git commit -m "test: mac conflict a" && git push -u origin mac-test/conflict-a
   ```

3. Ask the person to open a **second** Claude Code session in `../mac-test-b` (a new terminal: `cd` there and run `claude`), and to paste this prompt into it exactly:

   > Create MAC-TEST-SCRATCH.md in this folder with two lines: "# Scratch file for the Mac test" and "The colour of the button is green." Use your Write tool. Then commit it and push this branch with `git push -u origin mac-test/conflict-b`. If Isoplan tells you about a possible conflict, follow its instructions. When you are done, write a file `../mac-test-b-result.txt` that says, word for word: whether you received a note from Isoplan about a possible conflict (quote its first line), whether you ran `git merge-tree`, and whether you called the `conflict_resolved` tool (with the severity you gave).

4. Ask the person to tell you what they saw in that second session: did a blue Isoplan box saying "Conflict resolved" appear, and what severity did it show?

5. Read `../mac-test-b-result.txt` and record it.

Pass when the second session received the possible-conflict note naming branch `mac-test/conflict-a` (not `main`), and the person saw the blue Isoplan conflict notice with a severity. Record the note's first line exactly.

## S7. Hand over to yourself

1. In **this** session, make a commit on a new branch so there is work to hand over:

   ```sh
   git -C ../mac-test-a checkout -b mac-test/handover
   ```

   Using your Edit tool (not a shell command), add a third line `handover test` to `../mac-test-a/MAC-TEST-SCRATCH.md`. Then commit and push it:

   ```sh
   git -C ../mac-test-a commit -am "test: mac handover" && git -C ../mac-test-a push -u origin mac-test/handover
   ```

   Stay in this repo's folder: the handover should find that the work is in `../mac-test-a`.

2. Ask the person to type, in this session:

   ```
   /isoplan:handover me: check MAC-TEST-SCRATCH.md and say what it contains
   ```

   Follow the command's instructions (write the title, summary and brief it asks for). Record what it prints, including the take code (8 letters and digits) and whether it says an email was sent or a band will show.

Pass when the handover is made, the output names the take code (`/isoplan:take XXXX-XXXX`), and it says the handoff branch was made from `mac-test/handover` in `../mac-test-a` (not from `main`).

## S8. A take in the wrong folder

Ask the person to open a new Claude Code session in a folder that is **not** a clone of this repo (for example `mkdir -p ~/isoplan-not-a-repo && cd ~/isoplan-not-a-repo && claude`) and to type `/isoplan:take <the take code from S7>` there. Ask what it printed.

Expected: it refuses, says which repo to open, and the handover is still waiting. Record exactly what it printed. Pass when it refuses and nothing was taken (S9's band still offers the handover).

## S9. Take it from the band, and ask the earlier session

1. Ask the person to start a **new** Claude Code session in this repo's folder (`claude` in a new terminal here, no first prompt yet). Ask them: is there a blue Isoplan band above the prompt offering the handover? What does it say, word for word? Is the handover on one line, and does a long web address with `key=` appear anywhere?
2. Ask them to press `0` twice to open the band's menu and choose **Open summary**. Did the handover's page open in their default browser?
3. Ask them to press `0` twice again and choose **Take it**. Ask what happened: did the brief appear, and is the session on the `mac-test/handover` branch (`git branch --show-current` in that folder)?
4. Ask them to paste this into that new session:

   > Use the ask_earlier_session tool to ask the earlier session: "What did you put in MAC-TEST-SCRATCH.md?" Then tell me its answer word for word.

   Ask them for the answer it got.
5. In this repo's folder, run `git log -1 --format=%s` and `grep -c "handover test" MAC-TEST-SCRATCH.md`: the handoff branch should hold the work from S7.

Pass when the band showed the handover on one line without a raw address, Open summary opened the page, Take it worked, the branch holds the S7 work, and the earlier session answered.

## S10. Clean up

Delete everything the test made:

```sh
git push origin --delete mac-test/conflict-a mac-test/conflict-b mac-test/handover
git worktree remove --force ../mac-test-a
git worktree remove --force ../mac-test-b
git branch -D mac-test/conflict-a mac-test/conflict-b mac-test/handover
rm -f ../mac-test-b-result.txt
```

Then put this folder back on `main` and delete the handoff branch S7 made (its name is `isoplan/handoff/<id>`, from S7's output):

```sh
git checkout main
git branch -D isoplan/handoff/<id>
git push origin --delete isoplan/handoff/<id>
```

Leave the plugin installed and paired.

## Your final answer

End with exactly two parts, in this order and nothing after them.

### Part 1: for the person

A table with one row per step:

| Step | What it checks | Result | What happened |
|---|---|---|---|

`Result` is ✅ pass, ❌ fail, ⏭ skipped or ⛔ blocked. `What happened` is one plain sentence. Under the table, at most five bullets: the problems found, most serious first, each saying what the person would notice.

### Part 2: for Claude on Windows

A single fenced JSON block, with nothing else between these two marker lines:

```
ISOPLAN-MAC-TEST-RESULT-BEGIN
{
  "test": "mac-headless-v2",
  "finishedAt": "<ISO time>",
  "computer": { "macos": "", "arch": "", "git": "", "node": "", "claude": "", "plugin": "" },
  "steps": {
    "S1": { "status": "", "observed": "", "evidence": "" },
    "S2": { "status": "", "observed": "", "evidence": "" },
    "S3": { "status": "", "observed": "", "evidence": "", "statusLineBeforePairing": "", "linkHandlerApp": false, "launchAgent": false, "runnerRunning": false, "desktopAppInstalled": false },
    "S4": { "status": "", "observed": "", "evidence": "", "browserOfferedToOpen": null, "dialogShown": null, "dialogText": "", "statusLineAfter": "", "answeringInternal": false },
    "S5": { "status": "", "observed": "", "evidence": "" },
    "S6": { "status": "", "observed": "", "evidence": "", "noteReceived": null, "noteFirstLine": "", "noteBranch": "", "mergeTreeRun": null, "noticeShown": null, "severity": "" },
    "S7": { "status": "", "observed": "", "evidence": "", "takeCodeMade": false, "takeCodePrinted": null, "madeFrom": "", "emailSaid": "" },
    "S8": { "status": "", "observed": "", "evidence": "", "refused": null, "printed": "" },
    "S9": { "status": "", "observed": "", "evidence": "", "bandShown": null, "bandText": "", "bandOneLine": null, "rawAddressShown": null, "openSummaryWorked": null, "branchHoldsWork": null, "takeWorked": null, "branchAfterTake": "", "earlierSessionAnswered": null, "answer": "" },
    "S10": { "status": "", "observed": "", "evidence": "" }
  },
  "runnerLogErrors": [],
  "notes": ""
}
ISOPLAN-MAC-TEST-RESULT-END
```

Fill every field. Use `null` where you don't know, never a guess. `runnerLogErrors` holds the distinct error lines from `~/.claude/isoplan/logs/runner.log` during the test, each with its time, at most 20.
