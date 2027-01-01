// Whether a session's footer is Isoplan's and on a screen now: Codex reads it about once a second while it
// is, and never for a person who has a footer of their own.

import type { Config } from "../../data-layer/config.js";
import type { Thread } from "../thread/thread.js";

export const isFooterOnScreen = ({ readAt }: Pick<Thread, "readAt">, { footerFreshSeconds }: Pick<Config, "footerFreshSeconds">, now = Date.now()): boolean => readAt !== null && now - readAt <= footerFreshSeconds * 1000;
