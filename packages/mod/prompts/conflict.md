Isoplan: before you go on with that file, check whether your change and theirs would conflict in git.

1. If the note names their branch and it is on a remote, fetch it: `git fetch origin <their branch>`, then use `origin/<their branch>` as their ref.
2. Run `git merge-tree --write-tree HEAD <their ref>`. If your change to the file isn't committed yet, use the commit that `git stash create` prints in place of HEAD (it changes nothing in your work tree or your stash list).
3. Look for the file in the conflicts it lists. If it is there, run `git show <tree>:<file>`, where `<tree>` is the first line merge-tree printed, and read the conflict markers (`<<<<<<<` to `>>>>>>>`). A branch far from yours can conflict in this file for other reasons: it is your conflict only when a marked block holds lines you changed.

- It merges cleanly, or no marked block holds lines you changed: carry on. Don't report anything.
- Their branch can't be reached, their change isn't pushed, or git can't run the check: carry on with care. Don't report anything: only a conflict you verified is reported.
- It conflicts: fit your change to theirs, then call the Isoplan conflict_resolved tool once, with:
  - title: at most 40 characters, plain words a person understands, such as "Cart rounding";
  - severity, from this rubric:
    - low: the same lines overlap, but they were easy to reconcile (formatting, imports, edits next to each other);
    - medium: you changed your approach to fit theirs;
    - high: the same code was changed in opposing ways; your person should talk to the other change's owner;
  - summary: at most 120 characters, one short plain sentence on what you did, such as "Kept green; agree the colour with Sam before merging.";
  - with: the other person's name, as the note gives it; when the note names no person, the other agent is your person's own, so write `your session "<its session title from the note>"`;
  - file: the file's path.
