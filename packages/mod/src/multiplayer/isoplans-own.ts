// Whether Isoplan wrote a prompt, rather than the session's person. In a session run from the floor
// (`claude -p`) nothing else tells: Claude Code names no origin there. All that Isoplan starts a turn with
// begins with its name, but for two notes about a conflict (isoplan-app#490): the office's own, which its
// server writes (live.ts there), and the one that follows that note (conflicts/notes-for-agents.ts).

const ISOPLANS = /^\s*(?:Isoplan:|Possible conflict: |Isoplan has compared the two since: )/;

export const isIsoplansOwn = (text: string): boolean => ISOPLANS.test(text);
