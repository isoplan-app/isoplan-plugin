// Whether Isoplan's app on this computer answers. One that has gone is known at once, since nothing is at
// its pipe any more. One that hangs still lets itself be connected to, so all that says it is an answer
// that doesn't come: to each hook of the agent, which Codex holds the agent up for. So what the app
// answers at once is timed here, whoever asks it, for the hooks to stop waiting (events.ts) and for the
// footer to say so.

export interface AppSilence {
  /** Something is asked of it that it answers at once. Call what this gives back when that is over: `gone` with no app there, `called-off` when it wasn't waited for. */
  asked(): (how: "answered" | "gone" | "called-off") => void;
  /** It let one of them wait for too long, and has answered none since. */
  isSilent(): boolean;
}

export interface AppSilenceOptions {
  /** How long it may take: under PROOF_WAIT_MS (pipe/pipe.ts), after which a connection to it is given up. */
  afterMs: number;
  changed(isSilent: boolean): void;
  log(text: string): void;
}

export function createAppSilence({ afterMs, changed, log }: AppSilenceOptions): AppSilence {
  let isSilent = false;
  const set = (is: boolean) => {
    if (is === isSilent) return;
    isSilent = is;
    log(is ? "Isoplan's app isn't answering, though it is there: no hook waits for it until it does" : "Isoplan's app answers again");
    changed(is);
  };
  return {
    asked() {
      let isLate = false;
      const timer = setTimeout(() => set((isLate = true)), afterMs).unref();
      return (how) => {
        clearTimeout(timer);
        // A connection given up after so long says nothing of an app that has gone.
        if (how === "answered" || (how === "gone" && !isLate)) set(false);
      };
    },
    isSilent: () => isSilent,
  };
}
