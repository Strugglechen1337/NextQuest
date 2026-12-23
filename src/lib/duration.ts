type Ttb = { ttbHastily: number | null; ttbNormally: number | null; ttbCompletely: number | null };

/** Darüber gibt es praktisch kein „durchgespielt“ mehr (Online- und Endlosspiele). */
export const ENDLESS_MINUTES = 300 * 60;

/**
 * IGDB-Spieldauern stammen von Nutzern und enthalten vereinzelt Unsinn (z. B. 33.501 Std für Garry's Mod).
 * Verworfen wird, was über 10.000 Std liegt oder mehr als doppelt so lang ist wie „100 %“.
 */
export function plausibleTtb(t: Ttb): Ttb {
  const cap = (v: number | null) => (v !== null && v > 0 && v <= 10_000 * 60 ? v : null);
  const ttbCompletely = cap(t.ttbCompletely);
  const fits = (v: number | null) => (v !== null && ttbCompletely !== null && v > ttbCompletely * 2 ? null : v);
  return { ttbHastily: fits(cap(t.ttbHastily)), ttbNormally: fits(cap(t.ttbNormally)), ttbCompletely };
}
