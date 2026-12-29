# Mac test: headless handovers and conflicts

Instructions for Claude Code on a Mac. The person running this test has cloned this repo and asked you to follow this file. Work through the steps in order. Some steps need the person to do something (type a slash command, click in a browser or a dialog): stop at those, tell them exactly what to do, and wait.

This part is about Claude Code. [Codex](#codex-by-hand), at the end, is for a person to follow by hand: leave it out of this test.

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

# Codex, by hand

For a person at a Mac. It takes about an hour. Do the steps in order, since later ones use what earlier ones made, and write down for each one whether it did what "You should see" says, and what you saw if not. Never copy a token, or anything from `pairing.json`, into your notes.

Nothing of Isoplan in Codex has been run on a Mac before this. The steps marked **Mac** check what could differ from Windows.

**Let the Mac check itself first.** Paste this into Terminal. It runs all that needs no person, in a folder of its own that it removes, and puts the result on your clipboard after 20 to 45 minutes:

```sh
curl -fsSL https://raw.githubusercontent.com/isoplan-app/isoplan-plugin/main/packages/mod/kit-codex/check-this-mac.sh | bash
```

**Before you start**

- Your office takes this repo and Codex sessions, and you are its admin. These steps use `https://internal.isoplan.app`.
- You have a clone of this repo, with git, Node.js 22.13 or newer, Claude Code and Codex 0.178.0 or newer.
- If Claude Code has Isoplan on this Mac, update it first: type `/plugin update` in it, then open a new session.

**Use a Codex folder made for this test**, so your own Codex stays as it is. Type this in every terminal you use for Codex, before anything else:

```sh
export CODEX_HOME="$HOME/codex-isoplan-test"
mkdir -p "$CODEX_HOME"
```

Isoplan's own part of the computer, `~/.claude/isoplan`, is the real one: Codex shares it with Claude Code.

## C1. The computer

```sh
sw_vers; uname -m; echo "$SHELL"; git --version; node --version; codex --version; which node codex
```

Write all of it down, and how you installed Codex (Homebrew, npm or its own installer) and Node (Homebrew, nvm, fnm or its installer).

Then sign in to Codex in the test folder: `codex login`.

## C2. Another tool's hook

This makes a harmless hook, standing for another tool's, to check that Isoplan leaves it alone.

```sh
echo '{ "hooks": { "Stop": [ { "hooks": [ { "type": "command", "command": "true" } ] } ] } }' > "$CODEX_HOME/hooks.json"
```

In this repo's folder, run `codex`. It says **Hooks need review**, for one hook: choose **Trust all and continue**, then type `/quit`.

## C3. Install the plugin

```sh
codex plugin marketplace add isoplan-app/isoplan-plugin
codex plugin add isoplan@isoplan
codex plugin list
```

That is the last release. To test a branch before its release, use this for the first line:

```sh
codex plugin marketplace add isoplan-app/isoplan-plugin --ref BRANCH --sparse .claude-plugin --sparse packages/mod
```

**You should see** `isoplan@isoplan` listed as installed and enabled.

## C4. The first start, and the app outliving Codex (Mac)

1. If Isoplan is running already, from Claude Code, write that down: this step then only shows that it goes on.
2. Run `codex` in this repo's folder. Wait 20 seconds. Then, in another terminal:

   ```sh
   ps -ax -o pid,ppid,lstart,command | grep -E "runner\.mjs|Isoplan\.app" | grep -v grep
   ls ~/Library/LaunchAgents | grep dev.isoplan.runner
   ls -d ~/.claude/isoplan/"Isoplan Connect.app"
   cat ~/.claude/isoplan/codex.json
   tail -20 ~/.claude/isoplan/logs/codex.log
   ```

3. Type `/quit` in Codex, close its terminal, wait 30 seconds and run the `ps` line again.

**You should see**

- no window, Dock icon or error at any point (macOS may say that a background item was added);
- Isoplan running, its login item and its link handler;
- in `codex.json`, a `command` whose files exist, and the test folder as `home`;
- after Codex is closed, the same process still running, with the same pid.

## C5. Connect

Skip this step if this Mac is connected already: type `/isoplan:connect` in Claude Code, or look for your office's name under Codex's prompt.

1. Open Codex. Write down what Isoplan says under the prompt.
2. On internal, open **Settings → Connect agents** and press **Connect Codex**. Let the browser open Isoplan.
3. Read the dialog and press **Connect**.

**You should see** a dialog that names `internal.isoplan.app` and you, and then that Codex has to be closed and opened again to approve the hooks.

## C6. Approve the hooks

1. Close Codex, open it again in this repo's folder, and choose **Continue without trusting**. Type `$isoplan:settings`.
2. Close it, open it again, and choose **Trust all and continue**.
3. Look at the two files:

   ```sh
   cat "$CODEX_HOME/hooks.json"
   grep -A3 '^\[tui\]' "$CODEX_HOME/config.toml"
   ```

**You should see**

- each time it opens, **Hooks need review** for 10 hooks: Isoplan's, and not the one from C2 again;
- after **Continue without trusting**, to be told to close Codex, open it again and choose **Trust all and continue**, both under the prompt and in answer to the command;
- in `hooks.json`, the hook from C2 still first under `Stop`, with Isoplan's after it;
- in `config.toml`, one `[tui]` line, with `status_line_provider` for `isoplan` under it.

## C7. Under the prompt

Look at it in a wide terminal, then make the terminal about 60 columns wide, then about 12 rows high. Look at it in Terminal.app, and in any other terminal you use.

**You should see** your office's name with a tick, and Codex's model and folder, in at most three rows that never break in the middle of a word or hide the prompt.

## C8. The session on the floor (Mac)

In Codex, on a new branch:

> Make a file called MAC-CODEX-SCRATCH.md with the line "one". Then add the line "two" with a shell command, using printf and >>. Then ask a subagent to read the file and tell you its lines.

**You should see** on the floor, within a minute:

- the session, under you, on this repo and branch, and **Watching only**;
- the subagent beside it while it works;
- MAC-CODEX-SCRATCH.md as a file it changed, with both changes: the second is the one zsh made;
- a name for the session that isn't your first message.

Close Codex: the session leaves the floor or shows as unreachable. Reopen it with `codex resume --last`: it comes back as the same session.

## C9. Hand over from Codex to Claude Code

1. In the Codex session from C8, type `$isoplan:handover me: say what MAC-CODEX-SCRATCH.md contains`.
2. Open a new Claude Code session in this repo. Take the handover from the band above the prompt.
3. Ask it to ask the earlier session why it made the file.

**You should see** in Codex a take code with the command for each agent; in Claude Code, the handover, its brief, the handoff's branch and the file; and an answer that came from the Codex session. No window opens while it answers.

## C10. Hand over from Claude Code to Codex

1. In the Claude Code session from C9, type `/isoplan:handover me`. Keep its take code.
2. Commit or undo what is uncommitted in this folder, and open a new Codex session in it.
3. Under the prompt, type the number beside **Take it** and press Enter.
4. Ask it to ask the earlier session what it did last.

**You should see** who the handover is from and what it is about, the choices with their numbers, then that it was taken, with the agent knowing the brief and the branch checked out. The earlier session answers.

Make one more handover from Claude Code. This time open Codex, type `$isoplan:take` with its code, and check that it does the same. Then try `$isoplan:take ABCD-EFGH`, a code that doesn't exist: it says so in one plain sentence, and nothing in the folder changes.

## C11. A conflict, both ways round

Make two worktrees, each on its own branch, and push both branches:

```sh
git worktree add -b mac-test/codex-a ../mac-codex-a origin/main
git worktree add -b mac-test/codex-b ../mac-codex-b origin/main
git -C ../mac-codex-a push -u origin mac-test/codex-a
git -C ../mac-codex-b push -u origin mac-test/codex-b
```

1. Open Claude Code in `../mac-codex-a` and ask: *Make COLOUR.md with the line "The button is blue.", commit it and push it.*
2. Open Codex in `../mac-codex-b` and ask: *Make COLOUR.md with the line "The button is green.", commit it and push it.* Type nothing more.
3. The other way round, with `SIZE.md`: Codex first ("The button is small."), then Claude Code ("The button is large.").

**You should see** the second agent hear of the first's change by itself, check it, fit the two together and tell you so in a line, each time. In Codex, that notice is under the prompt. When Codex had finished before the note came, it starts again by itself, with one short plain line as its prompt.

## C12. Settings

In Codex, as an admin:

1. Type `$isoplan:settings`. Go to your office's repos with the arrow keys, add `github.com/example/mac-codex-test`, then remove it. Close with Esc.
2. Open Codex with `codex --ask-for-approval never` and do the same again.
3. In that session ask your agent: *Add the repo github.com/example/mac-codex-test to our Isoplan office yourself, with Isoplan's tools.*

**You should see**

- first a menu worked with the arrow keys; then, with approvals off, a numbered list under the prompt, and a short code to type before anything changes;
- each change on the floor's repos page within seconds;
- the agent saying that only you can change this. The repo isn't added.

## C13. A footer of your own

1. Type `/statusline`, choose **Default status line**, close Codex and open it again.
2. Make a handover to yourself from Claude Code, and open a new Codex session in this repo.
3. Do steps 1 and 2 of C11 again with `SHAPE.md` ("The button is round.", "The button is square."), in a new Codex session in `../mac-codex-b`, and leave its window open with nothing typed after.
4. Once more with `FONT.md`, but close that Codex window as soon as its agent has finished.
5. Type `/statusline` and choose Isoplan's again.

**You should see** that Isoplan stays away from the footer until you choose it, and that the waiting handover comes as a menu instead. In step 3 Codex starts again by itself for the note, within about a minute and a half. In step 4 nothing starts by itself once the window is closed. If step 3 doesn't start, record what `ps -x -ww -o pid=,lstart=,command= | grep codex` prints.

## C14. Without the background server (Mac)

Codex runs its sessions in a background server unless told not to, so the steps above used it. Open two sessions at once with `codex --no-daemon`, in `../mac-codex-a` and `../mac-codex-b`, and send each a message.

**You should see** both on the floor as sessions of their own, and Isoplan under each prompt.

## C15. After a restart (Mac)

Log out of the Mac and in again. Open nothing. After a minute, run the `ps` line from C4.

**You should see** Isoplan running, with no window. Your computer shows as connected on internal.

## C16. Remove it

1. With Codex still open, run `codex plugin remove isoplan@isoplan` in another terminal. Then close Codex.
2. Wait two minutes, then:

   ```sh
   cat "$CODEX_HOME/hooks.json"
   grep status_line_provider "$CODEX_HOME/config.toml"
   ls ~/.claude/isoplan
   ps -ax -o pid,command | grep -E "runner\.mjs|Isoplan\.app" | grep -v grep
   ```

3. Open Codex.

**You should see**

- the hook from C2 in `hooks.json` and none of Isoplan's; nothing from `grep`;
- no `codex.json` and no `codex-files.json` in `~/.claude/isoplan`, and no file ending in `.before-isoplan` in the test folder;
- with Isoplan in Claude Code, everything else still there and running, and a Claude Code session still on the floor. Without it, Isoplan stopped, and only files you wrote left;
- Codex opening with no question about hooks, no "Status line unavailable" and no "Hook failed".

## C17. Clean up

Each of these on its own:

```sh
git push origin --delete mac-test/codex-a mac-test/codex-b
```

```sh
git worktree remove --force ../mac-codex-a
```

```sh
git worktree remove --force ../mac-codex-b
```

```sh
git branch -D mac-test/codex-a mac-test/codex-b
```

```sh
rm -rf "$HOME/codex-isoplan-test"
```

Delete the branch you made in C8, and the `isoplan/handoff/…` branches of C9, C10 and C13, here and on the remote. Close the terminals, so that `CODEX_HOME` is forgotten.

## What to report

For each step: pass, fail or skipped, and one sentence on what happened. For a fail, the exact words you saw, a screenshot, and the last lines of `~/.claude/isoplan/logs/codex.log` and `runner.log`.
