// The words of the offer to make a profile (isoplan-app#531), once, below everything else Isoplan
// shows above the prompt (hooks/profile-offer.ts).

/** What it says, with how many sessions this computer has counted. */
export const profileOfferText = (sessions: number) => `${sessions.toLocaleString("en-US")} ${sessions === 1 ? "session" : "sessions"} with your coding agents so far. See them add up on a profile.`;
/** Its first choice: the person's profile page, in the browser. The floor's menu says the same. */
export const PROFILE_LABEL = "Your profile";
/** On the terminal, under its two choices once they are open. */
export const profileKeys = "↑/↓ choose · Enter select · Esc close";
/** In the transcript, when the browser didn't open. */
export const profileNotOpenedText = (why: string, url: string) => `Isoplan: your profile page couldn't be opened in your browser (${why}). It is at ${url}`;
