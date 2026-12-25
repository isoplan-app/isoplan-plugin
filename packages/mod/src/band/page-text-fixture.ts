// A numbered list's page as a test reads it.

import { PART_GAP, type NumberedPage } from "./numbered-list.js";

/** The page as plain text, a line for each row. */
export const pageText = (page: NumberedPage) => page.rows.map((row) => row.map((part) => part.text).join(PART_GAP)).join("\n");
