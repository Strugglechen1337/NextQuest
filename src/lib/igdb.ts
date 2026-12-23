import "server-only";
import { db, tx } from "./db";
import { applyMeta, type GameMeta } from "./library";
import { cleanSearchTitle, pickMatch } from "./igdb-match";
import { getSetting, setSetting } from "./settings";

const API = "https://api.igdb.com/v4";
const GAME_FIELDS =
  "fields id,name,cover.image_id,total_rating,total_rating_count,genres.name,themes.name,keywords.name,game_modes.name,first_release_date,summary";

export function igdbConfigured() {
  return !!(getSetting("igdb.clientId") && getSetting("igdb.clientSecret"));
}

async function fetchToken(clientId: string, clientSecret: string) {
  const res = await fetch(
    `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}&grant_type=client_credentials`,
    { method: "POST", cache: "no-store" },
  );
  if (!res.ok) throw new Error("Twitch lehnt Client-ID oder Client-Secret ab. Bitte prüfen.");
  const data = (await res.json()) as { access_token: string; expires_in: number };
  return data;
}

async function token(): Promise<{ clientId: string; token: string }> {
  const clientId = getSetting("igdb.clientId");
  const secret = getSetting("igdb.clientSecret");
  if (!clientId || !secret) throw new Error("IGDB ist noch nicht eingerichtet.");
  const cached = getSetting("igdb.token");
  const expires = Number(getSetting("igdb.tokenExpires") ?? 0);
  if (cached && expires > Date.now() + 60_000) return { clientId, token: cached };
  const t = await fetchToken(clientId, secret);
  setSetting("igdb.token", t.access_token);
  setSetting("igdb.tokenExpires", String(Date.now() + t.expires_in * 1000));
  return { clientId, token: t.access_token };
}

class IgdbError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

let lastCall = 0;
async function query<T>(endpoint: string, body: string, auth?: { clientId: string; token: string }): Promise<T> {
  const a = auth ?? (await token());
  // IGDB erlaubt 4 Anfragen pro Sekunde
  const wait = lastCall + 260 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  const res = await fetch(`${API}/${endpoint}`, {
    method: "POST",
    headers: { "Client-ID": a.clientId, Authorization: `Bearer ${a.token}`, Accept: "application/json" },
    body,
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 401) {
    setSetting("igdb.token", null);
    throw new Error("IGDB-Anmeldung abgelaufen – bitte erneut versuchen.");
  }
  if (!res.ok) throw new IgdbError(res.status, `IGDB-Fehler ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json() as Promise<T>;
}

export async function testIgdb(clientId: string, clientSecret: string) {
  const t = await fetchToken(clientId, clientSecret);
  const games = await query<{ name: string }[]>(
    "games",
    'search "The Witcher 3"; fields name; limit 1;',
    { clientId, token: t.access_token },
  );
  return { ok: true, sample: games[0]?.name ?? null };
}

interface IgdbGame {
  id: number;
  name: string;
  cover?: { image_id: string };
  total_rating?: number;
  total_rating_count?: number;
  genres?: { name: string }[];
  themes?: { name: string }[];
  keywords?: { name: string }[];
  game_modes?: { name: string }[];
  first_release_date?: number;
  summary?: string;
}

function toMeta(g: IgdbGame): GameMeta {
  return {
    igdbId: g.id,
    title: g.name,
    coverUrl: g.cover ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.cover.image_id}.jpg` : null,
    rating: g.total_rating ?? null,
    ratingCount: g.total_rating_count ?? null,
    genres: [...(g.genres ?? []), ...(g.themes ?? [])].map((x) => x.name),
    keywords: (g.keywords ?? []).map((x) => x.name),
    modes: (g.game_modes ?? []).map((x) => x.name),
    ttbHastily: null,
    ttbNormally: null,
    ttbCompletely: null,
    releaseYear: g.first_release_date ? new Date(g.first_release_date * 1000).getFullYear() : null,
    summary: g.summary ?? null,
  };
}

function escape(s: string) {
  return s.replace(/[™®©]/g, "").replace(/\\/g, "").replace(/"/g, '\\"').trim();
}

export async function searchIgdb(q: string, limit = 8): Promise<GameMeta[]> {
  const games = await query<IgdbGame[]>(
    "games",
    `search "${escape(q)}"; ${GAME_FIELDS}; where version_parent = null; limit ${limit};`,
  );
  const metas = games.map(toMeta);
  await addTimeToBeat(metas);
  return metas;
}

async function addTimeToBeat(metas: GameMeta[]) {
  const ids = metas.map((m) => m.igdbId).filter((x): x is number => !!x);
  if (!ids.length) return;
  const rows = await query<{ game_id: number; hastily?: number; normally?: number; completely?: number }[]>(
    "game_time_to_beats",
    `fields game_id,hastily,normally,completely; where game_id = (${ids.join(",")}); limit 500;`,
  );
  const byId = new Map(rows.map((r) => [r.game_id, r]));
  const min = (s?: number) => (s ? Math.round(s / 60) : null);
  for (const m of metas) {
    const r = m.igdbId ? byId.get(m.igdbId) : undefined;
    if (!r) continue;
    m.ttbHastily = min(r.hastily);
    m.ttbNormally = min(r.normally);
    m.ttbCompletely = min(r.completely);
  }
}

async function steamToIgdb(appIds: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!appIds.length) return map;
  const uids = appIds.map((a) => `"${a}"`).join(",");
  let rows: { game: number; uid: string }[];
  try {
    rows = await query("external_games", `fields game,uid; where external_game_source = 1 & uid = (${uids}); limit 500;`);
  } catch {
    rows = await query("external_games", `fields game,uid; where category = 1 & uid = (${uids}); limit 500;`);
  }
  for (const r of rows) map.set(r.uid, r.game);
  return map;
}

/** Steam-AppIDs für bereits zugeordnete Spiele anderer Plattformen. */
export async function igdbToSteam(ids: number[]): Promise<Map<number, string[]>> {
  const map = new Map<number, string[]>();
  if (!ids.length) return map;
  let rows: { game: number; uid: string }[];
  const fields = `fields game,uid; where game = (${ids.join(",")}) & `;
  try {
    rows = await query("external_games", `${fields}external_game_source = 1; limit 500;`);
  } catch {
    rows = await query("external_games", `${fields}category = 1; limit 500;`);
  }
  for (const row of rows) {
    if (!/^\d+$/.test(row.uid)) continue;
    map.set(row.game, [...(map.get(row.game) ?? []), row.uid]);
  }
  return map;
}

interface PendingRow {
  id: number;
  title: string;
  steam_app: string | null;
  igdb_id: number | null;
}

/**
 * Sucht Spiele über den Namen. Zuerst alle auf einmal über den genauen Titel, der Rest einzeln über die
 * Volltextsuche: In einer Multiquery liefert IGDB für `search` immer eine leere Liste.
 * Übernommen wird nur, was nach dem Vereinheitlichen gleich heißt – ein falscher Treffer würde Spiele zusammenlegen.
 */
async function findByName(rows: PendingRow[]): Promise<Map<number, IgdbGame>> {
  const out = new Map<number, IgdbGame>();
  // Ein einzelner unverträglicher Titel (400) darf den ganzen Lauf nicht abbrechen
  const lookup = async (body: string) => {
    try {
      return await query<IgdbGame[]>("games", body);
    } catch (e) {
      if (e instanceof IgdbError && e.status === 400) return [];
      throw e;
    }
  };
  if (!rows.length) return out;
  const names = rows.map((r) => `name ~ "${escape(cleanSearchTitle(r.title))}"`).join(" | ");
  const exact = await lookup(`${GAME_FIELDS}; where version_parent = null & (${names}); limit 500;`);
  for (const r of rows) {
    const hit =
      pickMatch(r.title, exact) ??
      pickMatch(r.title, await lookup(`search "${escape(cleanSearchTitle(r.title))}"; ${GAME_FIELDS}; where version_parent = null; limit 20;`));
    if (hit) out.set(r.id, hit);
  }
  return out;
}

/** Erhöhen, wenn sich die Suche verbessert: Bisher nicht gefundene Spiele werden dann einmal neu gesucht. */
const SEARCH_VERSION = "2";

/** Reichert bis zu `limit` Spiele mit IGDB-Daten an. Gibt zurück, wie viele noch offen sind. */
export async function enrichBatch(limit = 40) {
  if (getSetting("igdb.searchVersion") !== SEARCH_VERSION) {
    resetNotFound();
    setSetting("igdb.searchVersion", SEARCH_VERSION);
  }
  const pending = db()
    .prepare(
      `SELECT g.id, g.title, g.igdb_id,
        (SELECT external_id FROM ownerships o WHERE o.game_id = g.id AND o.platform = 'steam' LIMIT 1) AS steam_app
       FROM games g WHERE g.enrich_state = 'pending' ORDER BY g.id LIMIT ?`,
    )
    .all(limit) as unknown as PendingRow[];

  const found = new Map<number, number>(); // gameId -> igdbId

  // Vorhandene (auch manuell gewählte) Zuordnungen immer beibehalten.
  for (const p of pending) if (p.igdb_id) found.set(p.id, p.igdb_id);

  // 1) Steam-Spiele über die Steam-AppID zuordnen (zuverlässiger als der Name)
  const steamMap = await steamToIgdb(pending.filter((p) => !p.igdb_id && p.steam_app).map((p) => p.steam_app!));
  for (const p of pending) if (!p.igdb_id && p.steam_app && steamMap.has(p.steam_app)) found.set(p.id, steamMap.get(p.steam_app)!);

  // 2) Rest per Namenssuche
  const byName = await findByName(pending.filter((p) => !found.has(p.id)));

  // 3) Details für die über Steam gefundenen IDs laden
  const steamIds = [...new Set(found.values())];
  const details = new Map<number, IgdbGame>();
  for (let i = 0; i < steamIds.length; i += 400) {
    const ids = steamIds.slice(i, i + 400);
    const rows = await query<IgdbGame[]>("games", `${GAME_FIELDS}; where id = (${ids.join(",")}); limit 500;`);
    for (const g of rows) details.set(g.id, g);
  }

  const metas = new Map<number, GameMeta>();
  for (const p of pending) {
    const g = found.has(p.id) ? details.get(found.get(p.id)!) : byName.get(p.id);
    if (g) metas.set(p.id, toMeta(g));
  }
  await addTimeToBeat([...metas.values()]);

  tx(() => {
    for (const p of pending) {
      const m = metas.get(p.id);
      if (m) {
        applyMeta(p.id, m, "done");
      } else {
        db().prepare("UPDATE games SET enrich_state = 'notfound' WHERE id = ?").run(p.id);
      }
    }
  });

  const left = db().prepare("SELECT COUNT(*) AS n FROM games WHERE enrich_state = 'pending'").get() as { n: number };
  return { processed: pending.length, matched: metas.size, remaining: left.n };
}

/** Von Hand abgetrennte Spiele („manual“) bleiben außen vor, sonst würde die Namenssuche sie wieder zusammenlegen. */
export function refreshMetadata() {
  db().prepare("UPDATE games SET enrich_state = 'pending' WHERE enrich_state != 'manual'").run();
}

export function resetNotFound() {
  db().prepare("UPDATE games SET enrich_state = 'pending' WHERE enrich_state = 'notfound'").run();
}
/** Explicit Wikipedia/Wikidata links for a known IGDB identity, without title search. */
export async function igdbWikipediaLinks(id: number): Promise<string[]> {
  if (!igdbConfigured()) return [];
  const rows = await query<{ url?: string }[]>("websites", `fields url; where game = ${id}; limit 100;`);
  return rows.flatMap(row => {
    try {
      const url = new URL(row.url ?? "");
      return /^([a-z-]+\.wikipedia\.org|www\.wikidata\.org)$/.test(url.hostname) ? [url.href] : [];
    } catch { return []; }
  });
}
