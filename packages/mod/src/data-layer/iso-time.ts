/** An ISO time from milliseconds, or from `fallback` when the source gave no usable time. */
export function iso(ms: number, fallback?: number): string {
  return new Date(Number.isFinite(ms) ? ms : fallback!).toISOString();
}
