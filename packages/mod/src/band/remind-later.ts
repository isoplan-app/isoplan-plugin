// The handover menu's remind-me-later choices, from config.json's minutes and tomorrow's hour.

/** The most remind-me-later choices the menu lists, Back aside. */
export const MAX_CHOICES = 4;

/** One remind-me-later choice: its label, and when it ends for a press at `now` (ms). */
export interface RemindLaterChoice {
  label: string;
  until(now: number): number;
}

/** config.json's choices, at most MAX_CHOICES of them: each of `minutes` from the press, then tomorrow at `tomorrowHour`, local time. */
export function remindLaterChoices(minutes: readonly number[], tomorrowHour: number): RemindLaterChoice[] {
  const after = minutes.filter((m) => Number.isFinite(m) && m > 0).map((m) => ({ label: durationLabel(m), until: (now: number) => now + m * 60000 }));
  const tomorrow = {
    label: `Tomorrow ${Math.floor(tomorrowHour)}:${String(Math.round((tomorrowHour % 1) * 60)).padStart(2, "0")}`,
    until: (now: number) => {
      const at = new Date(now);
      at.setDate(at.getDate() + 1);
      at.setHours(Math.floor(tomorrowHour), Math.round((tomorrowHour % 1) * 60), 0, 0);
      return at.getTime();
    },
  };
  return [...after.slice(0, MAX_CHOICES - 1), tomorrow];
}

// 15 min, 1 hour, 4 hours; under a minute (a short test duration) in seconds.
function durationLabel(minutes: number): string {
  if (minutes < 1) return `${Math.round(minutes * 60)} sec`;
  if (minutes % 60 === 0) return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
  return `${minutes} min`;
}
