// Work that starts many processes, a few pieces at a time (isoplan-app#490). One command may change a hundred
// files that others changed too, and to compare each takes git a dozen processes on both computers: all at
// once, the agent's next command would wait for seconds.

/** Begins each piece once fewer than `most` of the earlier ones are under way. */
export function createFewAtOnce(most: number): <T>(work: () => Promise<T>) => Promise<T> {
  let going = 0;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (going < most) going++;
    else await new Promise<void>((begin) => waiting.push(begin));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else going--;
    }
  };
}
