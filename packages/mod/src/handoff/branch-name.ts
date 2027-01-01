// Whether a branch name that came from another computer, such as the one a conflict note names, can
// go into a git command. Git's own rules (git check-ref-format) leave out what would make it a
// pattern or a second refspec; a dash first would make it an option.

// The longest branch name a file system can hold as one ref file.
const LONGEST = 244;

export function isBranchName(name: string): boolean {
  if (!name || name.length > LONGEST || name.startsWith("-") || name === "@") return false;
  // Spaces, control characters, and what git reads as part of a refspec, a revision or a pattern.
  if (/[\s\u0000-\u001f\u007f:?*[\\^~]/.test(name) || name.includes("..") || name.includes("@{")) return false;
  return name.split("/").every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".") && !part.endsWith(".lock"));
}
