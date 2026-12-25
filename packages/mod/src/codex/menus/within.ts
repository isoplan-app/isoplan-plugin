// Everything a menu waits for has an end: the prompt's hook, which it runs in, may last a day.

import { TOOK_TOO_LONG } from "./text.js";

/** `work`'s outcome, or a failure once `ms` have passed. The work itself goes on. */
export async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(TOOK_TOO_LONG)), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}
