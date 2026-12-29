// When a handover comes back, as a person says it: the time, with the day only when that isn't today.

const DAY_MS = 86_400_000;
const dayOf = (at: number) => new Date(at).toDateString();

export function whenText(at: number, now = Date.now()): string {
  const time = new Date(at).toLocaleTimeString([], { timeStyle: "short" });
  if (dayOf(at) === dayOf(now)) return `at ${time}`;
  // Noon, so that a day of 23 or 25 hours changes nothing.
  const tomorrow = new Date(new Date(now).setHours(12) + DAY_MS);
  return dayOf(at) === dayOf(tomorrow.getTime()) ? `tomorrow at ${time}` : `on ${new Date(at).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })} at ${time}`;
}
