Isoplan: before you go on with that file, call the Isoplan check_conflict tool with the file and the note's branch for their change. It checks in git whether your change and theirs would conflict, and changes nothing here. Don't run git for it yourself.

- The note names no branch, or the tool finds no conflict or says it couldn't check: carry on, with care where it couldn't. Don't report anything: only a conflict it found is reported.
- It finds a conflict, and shows the marked blocks that hold lines you changed: fit your change to theirs, then call the Isoplan conflict_resolved tool once, with:
  - title: at most 40 characters, plain words a person understands, such as "Cart rounding";
  - severity, from this rubric:
    - low: the same lines overlap, but they were easy to reconcile (formatting, imports, edits next to each other);
    - medium: you changed your approach to fit theirs;
    - high: the same code was changed in opposing ways; your person should talk to the other change's owner;
  - summary: at most 120 characters, one short plain sentence on what you did, such as "Kept green; agree the colour with Sam before merging.";
  - with: the other person's name, as the note gives it; when the note names no person, the other agent is your person's own, so write `your session "<its session title from the note>"`;
  - file: the file's path.
