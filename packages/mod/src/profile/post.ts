// One request from this computer to Isoplan accounts (Contract D section 1), beside pairing.ts's
// postJson, which carries no key.

export interface Answer {
  status: number;
  body: Record<string, unknown>;
}

/** Posts to `<origin>/computer/v1/<route>`, with the key when there is one. Rejects when accounts can't be reached. */
export type ProfilePost = (origin: string, route: string, body: object, key?: string) => Promise<Answer>;

const TIMEOUT_MS = 15000;

/** A sender over `fetchIt`. A redirect is refused, so a code or a key never follows one to another address. */
export const profilePost =
  (fetchIt: typeof fetch = fetch): ProfilePost =>
  async (origin, route, body, key) => {
    const response = await fetchIt(`${origin}/computer/v1/${route}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(key && { authorization: `Bearer ${key}` }) },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const value: unknown = await response.json().catch(() => null);
    return { status: response.status, body: value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {} };
  };

/** An error's code, such as code-gone, or "" when the answer carries none: only its fixed shape is ever logged. */
export const errorCode = ({ body }: Answer) => (typeof body.error === "string" && /^[a-z][a-z-]{0,39}$/.test(body.error) ? body.error : "");
