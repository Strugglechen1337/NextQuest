import { normalizeTitle } from "./normalize-title";

/** Titel für die Suche: ohne Markenzeichen, Plattform-Zusätze und „… Edition“. */
export function cleanSearchTitle(title: string): string {
  const cleaned = title
    .replace(/[™®©]/g, "")
    .replace(/[’‘`´]/g, "'")
    .replace(/\((pc|windows|windows 10|xbox series x\|s|xbox one)\)/gi, " ")
    .replace(/\bfor windows( 10)?\b/gi, " ")
    .replace(/\b((game of the year|goty|definitive|deluxe|complete|ultimate|standard|gold|digital|enhanced|director'?s cut|anniversary|premium|windows|pc) )?edition\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/[\s:–-]+$/, "")
    .trim();
  return cleaned || title;
}

/** Wählt unter gleichnamigen Treffern: erst die exakte Schreibweise, dann das meistbewertete Spiel. */
export function pickMatch<T extends { name: string; total_rating_count?: number }>(title: string, games: readonly T[]): T | null {
  const norm = normalizeTitle(title);
  if (!norm) return null;
  const same = (g: T) => (g.name.toLowerCase() === title.trim().toLowerCase() ? 1 : 0);
  return (
    games
      .filter((g) => normalizeTitle(g.name) === norm)
      .sort((a, b) => same(b) - same(a) || (b.total_rating_count ?? 0) - (a.total_rating_count ?? 0))[0] ?? null
  );
}
