// Isoplan's name and blue, which mark a line as Isoplan's wherever a coding agent shows one: the band
// above Claude Code's prompt, the conflict notice, Codex's footer.

/** What leads Isoplan's first row, in Isoplan blue, so it reads as Isoplan's and not as the last message. */
export const BAND_LABEL = "Isoplan";
/** Isoplan blue: the darker on a light theme, the lighter on any other, an unknown one too. */
export const ISOPLAN_BLUE = { light: "#2e64c8", dark: "#7aa7f5" } as const;
/** The blue for a theme's name (Claude Code's `light`, `light-daltonized`, `dark-ansi`…), the dark theme's when it isn't known. */
export const isoplanBlue = (theme: unknown) => (typeof theme === "string" && theme.startsWith("light") ? ISOPLAN_BLUE.light : ISOPLAN_BLUE.dark);
