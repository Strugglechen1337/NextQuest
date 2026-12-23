import type { Game } from "./types";

export interface StoreInput { title: string; platform?: string; id?: string; kind?: string }
export function parseStoreInput(input: string): StoreInput {
  const text = input.trim();
  let url: URL;
  try { url = new URL(text); } catch { return { title: text }; }
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean).map(p => { try { return decodeURIComponent(p); } catch { return p; } });
  const after = (part: string) => { const i = parts.indexOf(part); return i < 0 ? undefined : parts[i + 1]; };
  if (host === "store.steampowered.com" && /^\d+$/.test(after("app") ?? "")) return { title: after("app")!, platform: "steam", id: after("app"), kind: "steam" };
  if (["www.xbox.com", "xbox.com", "www.microsoft.com", "microsoft.com", "apps.microsoft.com"].includes(host)) {
    const id = parts.find(p => /^[a-z0-9]{12}$/i.test(p));
    if (id) return { title: id, platform: "xbox", id: id.toUpperCase(), kind: "microsoft" };
  }
  if (host === "store.playstation.com") {
    const id = after("concept") ?? after("product");
    if (id) return { title: id, platform: "playstation", id: after("concept") ? `concept:${id}` : id, kind: after("concept") ? "ps-concept" : "ps-product" };
  }
  if (["www.gog.com", "gog.com", "store.epicgames.com"].includes(host)) {
    const slug = host.includes("gog.com") ? after("game") : after("p") ?? after("product");
    if (slug) return { title: slug.replace(/[-_]+/g, " "), platform: host.includes("gog.com") ? "gog" : "epic", id: slug };
  }
  return { title: text };
}

const roman: Record<string, string> = { i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };
export function comparable(title: string, normalize: (s: string) => string): string {
  // Apostrophe fallen weg, damit „Assassins Creed“ und „Assassin's Creed“ gleich sind
  const plain = title.replace(/(?<=\p{L})['’‘`´](?=\p{L})/gu, "");
  // Besteht der Titel nur aus Zusätzen wie „Gold“, bleibt er stehen statt leer zu werden
  const base = normalize(plain) || plain.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
  return base.split(" ").map(w => roman[w] ?? w).join(" ").trim();
}

const FILLER = new Set(["the", "a", "an", "of", "and", "der", "die", "das", "und"]);
const digitsOf = (s: string) => s.replace(/\D+/g, " ").trim();
const compact = (s: string) => s.replace(/ /g, "");

/** Anzahl Tippfehler (vertauscht, vergessen, zu viel, falsch); bricht oberhalb von `max` ab. */
function typos(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > max) return max + 1;
    before = prev; prev = row;
  }
  return prev[b.length];
}
const allowedTypos = (length: number) => length >= 8 ? 2 : length >= 4 ? 1 : 0;
/** Zahlen müssen immer stimmen: „Portal 3“ ist kein Tippfehler von „Portal 2“. */
const misspelt = (a: string, b: string) => {
  const max = allowedTypos(Math.min(a.length, b.length));
  return max > 0 && digitsOf(a) === digitsOf(b) && typos(a, b, max) <= max;
};

/** Kürzel wie „GTA 5“, „FF7“ oder „BotW“: Anfangsbuchstaben aufeinanderfolgender Wörter, danach der Rest der Eingabe. */
function abbreviates(q: string[], name: string[]): boolean {
  const [, letters, digits] = q[0].match(/^([a-z]{2,6})(\d*)$/) ?? [];
  if (!letters) return false;
  const rest = [...(digits ? [digits] : []), ...q.slice(1)];
  // Zwei Buchstaben sind nur zusammen mit einer Zahl eindeutig genug
  if (letters.length === 2 && !/^\d+$/.test(rest[0] ?? "")) return false;
  const starts = letters.length >= 4 ? name.map((_, i) => i) : name[0] === "the" ? [0, 1] : [0];
  return starts.some(start => {
    if (letters.split("").some((l, i) => name[start + i]?.[0] !== l)) return false;
    const after = name.slice(start + letters.length);
    return rest.every(w => after.some(n => n === w || (w.length >= 3 && n.startsWith(w))));
  });
}

/** Wie gut passt ein Titel zur Eingabe? 0 = gar nicht, 1 = nur mit Tippfehlern, 2 = Teil der Eingabe, darüber echte Treffer. */
function similarity(q: string, name: string): number {
  if (name.startsWith(`${q} `)) return 9;
  if (` ${name} `.includes(` ${q} `)) return 8;
  const all = q.split(" "), words = name.split(" ");
  const wanted = all.some(w => !FILLER.has(w)) ? all.filter(w => !FILLER.has(w)) : all;
  const beginsWith = (w: string) => words.some(n => n === w || (w.length >= 3 && !/^\d+$/.test(w) && n.startsWith(w)));
  if (wanted.every(w => words.includes(w))) return 7;
  if (abbreviates(all, words)) return 6;
  if (wanted.every(beginsWith)) return 5;
  const cq = compact(q), cn = compact(name);
  const inside = cq.length >= 5 ? cn.indexOf(cq) : -1;
  if (inside >= 0 && !(/\d$/.test(cq) && /\d/.test(cn[inside + cq.length] ?? ""))) return 4;
  if (wanted.every(w => beginsWith(w) || (w.length >= 4 && words.some(n => n.includes(w))))) return 3;
  // Eingabe ist länger als der Titel, z. B. „Chrono Trigger Limited Edition“; „Halo 2“ meint aber nicht „Halo“
  const at = ` ${q} `.indexOf(` ${name} `);
  if (name.length >= 3 && (at === 0 || (at > 0 && words.length > 1))) {
    const next = q.slice(at + name.length).trim().split(" ")[0];
    if (!/^\d+$/.test(next) || next === "1") return 2;
  }
  if (misspelt(cq, cn) || wanted.every(w => beginsWith(w) || words.some(n => misspelt(w, n)))) return 1;
  return 0;
}

export interface IgdbHit { id: number; name: string; bundles?: number[] }
export interface IgdbIdentity { id: number | null; bundles: number[] }
/** Wählt aus IGDB-Treffern das gemeinte Spiel und sammelt, in welchen Sammlungen es oder seine Neuauflage steckt. */
export function identify(hits: IgdbHit[], title: string, normalize: (s: string) => string): IgdbIdentity {
  const target = comparable(title, normalize);
  if (!target) return { id: null, bundles: [] };
  const same = hits.filter(h => comparable(h.name, normalize).replace(/ (remastered|remaster|remake|hd)$/, "") === target);
  return {
    id: same.find(h => comparable(h.name, normalize) === target)?.id ?? null,
    bundles: Array.from(new Set(same.flatMap(h => h.bundles ?? []))),
  };
}

/** Mehr Vorschläge helfen niemandem und machen die Antwort nur groß */
const MAX_SIMILAR = 100;

export function matchGames(games: Game[], input: StoreInput, normalize: (s: string) => string, igdbId?: number | null, bundles: number[] = []) {
  const q = comparable(input.title, normalize), cq = compact(q);
  // Ein Store-Link ohne ermittelten Titel besteht nur aus seiner Nummer, damit lässt sich nichts Ähnliches suchen
  const searchable = q.length >= 2 && !(input.kind && input.title === input.id?.replace(/^concept:/, ""));
  const exact: Game[] = [], inside: Game[] = [], found: { game: Game; score: number; name: string }[] = [];
  for (const game of games) {
    const names = Array.from(new Set([game.title, ...game.ownerships.map(o => o.title)])).map(n => comparable(n, normalize)).filter(Boolean);
    const idMatch = input.id && game.ownerships.some(o => (o.platform === input.platform || (input.platform === "xbox" && o.platform === "gamepass")) && o.externalId.toLowerCase() === input.id!.toLowerCase());
    if (idMatch || (igdbId && game.igdbId === igdbId) || (q && names.some(n => n === q || (cq.length >= 4 && compact(n) === cq)))) { exact.push(game); continue; }
    if (game.igdbId && bundles.includes(game.igdbId)) { inside.push(game); continue; }
    if (!searchable) continue;
    const score = Math.max(0, ...names.map(n => similarity(q, n)));
    if (score) found.push({ game, score, name: names[0] ?? "" });
  }
  // Tippfehler nur unterstellen, wenn es sonst keinen echten Treffer gibt
  const real = exact.length > 0 || inside.length > 0 || found.some(f => f.score > 2);
  const similar = found.filter(f => !real || f.score > 1)
    .sort((a, b) => b.score - a.score || Number(b.game.owned ?? false) - Number(a.game.owned ?? false) || a.name.localeCompare(b.name, "de", { numeric: true }))
    .slice(0, MAX_SIMILAR).map(f => f.game);
  return { exact, inside, similar };
}
