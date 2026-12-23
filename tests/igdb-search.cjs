// Namenssuche bei IGDB, unplausible Spieldauern und schlanke Übertragung. Netz ersetzt, Datenbank temporär.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const ts = require('typescript');
const realLoad = Module._load;
Module._load = function (name, parent, main) {
  if (name === 'server-only') return {};
  return realLoad.call(this, name, parent, main);
};
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText, file);
process.env.DATA_DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'nextquest-igdb-'));
const { db } = require('../src/lib/db.ts');
const L = require('../src/lib/library.ts');
const { getSetting, setSetting } = require('../src/lib/settings.ts');
const { enrichBatch } = require('../src/lib/igdb.ts');
const { cleanSearchTitle, pickMatch } = require('../src/lib/igdb-match.ts');
const { plausibleTtb } = require('../src/lib/duration.ts');
const { computeLibraryStatistics, getContinueGames } = require('../src/lib/stats.ts');
const { countPileOfShame } = require('../src/lib/goals.ts');

const CATALOG = [
  { id: 1, name: 'Pentiment', total_rating_count: 90 },
  { id: 2, name: 'Prey', total_rating_count: 300 },
  { id: 3, name: 'Prey', total_rating_count: 900 },
  { id: 4, name: "Death's Gambit: Afterlife", total_rating_count: 40 },
  { id: 5, name: 'Dying Light 2: Stay Human', total_rating_count: 500 },
];
let calls = [];
/** Verhält sich wie IGDB: `name ~` vergleicht den ganzen Titel, `search` geht nur einzeln, in Multiquery bleibt es leer. */
function igdb({ broken } = {}) {
  calls = [];
  global.fetch = async (url, init) => {
    const body = String(init?.body ?? '');
    calls.push(body);
    if (String(url).endsWith('/multiquery')) return Response.json([]);
    if (!String(url).endsWith('/games')) return Response.json([]);
    if (broken && body.includes(broken)) return Response.json([{ title: 'Syntax Error' }], { status: 400 });
    const names = [...body.matchAll(/name ~ "((?:[^"\\]|\\.)*)"/g)].map(m => m[1].toLowerCase());
    if (names.length) return Response.json(CATALOG.filter(g => names.includes(g.name.toLowerCase())));
    const term = body.match(/search "((?:[^"\\]|\\.)*)"/)?.[1].toLowerCase().split(/[^a-z0-9]+/)[0];
    return Response.json(term ? CATALOG.filter(g => g.name.toLowerCase().includes(term)) : []);
  };
}
function reset(version = '2') {
  db().exec('DELETE FROM ownerships; DELETE FROM games; DELETE FROM settings');
  for (const [k, v] of [['clientId', 'x'], ['clientSecret', 'x'], ['token', 'x'], ['tokenExpires', String(Date.now() + 9e8)]]) setSetting(`igdb.${k}`, v);
  if (version) setSetting('igdb.searchVersion', version);
}
const add = (platform, externalId, title) => L.upsertOwnership({ platform, externalId, title });
const game = title => L.listGames().find(g => g.ownerships.some(o => o.title === title));

test('Spiele ohne Steam-Nummer werden über den Namen gefunden', async () => {
  reset(); igdb();
  add('gamepass', 'a', 'Pentiment (PC)'); add('epic', 'b', "Death’s Gambit - Afterlife™"); add('gog', 'c', 'Prey'); add('xbox', 'd', 'Dying Light 2'); add('xbox', 'e', 'Minecraft Preview');
  const r = await enrichBatch(40);
  assert.deepEqual([r.processed, r.matched, r.remaining], [5, 3, 0]);
  assert.equal(game('Pentiment (PC)').igdbId, 1);
  assert.equal(game("Death’s Gambit - Afterlife™").igdbId, 4);
  assert.equal(game('Prey').igdbId, 3, 'bei gleichem Namen das bekanntere Spiel');
  assert.equal(game('Dying Light 2').enrichState, 'notfound', 'nur ungefähre Treffer werden nicht übernommen');
  assert.ok(calls.every(c => !c.includes('query games')), 'keine Multiquery');
});

test('ein unverträglicher Titel bricht den Lauf nicht ab, eine Störung schon', async () => {
  reset(); igdb({ broken: 'Kaputt' });
  add('gog', 'a', 'Kaputt'); add('gog', 'b', 'Pentiment');
  await enrichBatch(40);
  assert.deepEqual([game('Kaputt').enrichState, game('Pentiment').igdbId], ['notfound', 1]);
  reset(); add('gog', 'a', 'Pentiment');
  global.fetch = async () => new Response('Too Many Requests', { status: 429 });
  await assert.rejects(enrichBatch(40));
  assert.equal(game('Pentiment').enrichState, 'pending', 'bleibt für den nächsten Lauf offen');
});

test('bisher nicht gefundene Spiele werden nach dem Update genau einmal neu gesucht', async () => {
  reset(null); igdb(); add('gog', 'a', 'Pentiment'); add('gog', 'b', 'Gibt es nicht');
  db().exec("UPDATE games SET enrich_state = 'notfound'");
  assert.equal((await enrichBatch(40)).processed, 2);
  assert.equal(getSetting('igdb.searchVersion'), '2');
  assert.equal((await enrichBatch(40)).processed, 0);
});

test('Zusammenlegen behält eigene Angaben und Ziele', async () => {
  reset(); igdb();
  const a = add('steam', '1', 'Pentiment'); L.applyMeta(a, { igdbId: 1 }, 'done');
  const b = add('gog', '2', 'Pentiment: Sonderfassung'); L.setUserReview(b, 'Notiz', 4);
  setSetting('goals', JSON.stringify([{ id: 'z', kind: 'complete_game', title: 'Z', targetCount: 1, gameId: b, startDate: '2026-01-01', deadline: '2026-12-31', createdAt: '2026-01-01' }]));
  L.applyMeta(b, { igdbId: 1 }, 'done');
  const [g] = L.listGames();
  assert.deepEqual([g.id, g.userNote, g.userRating, g.copies], [a, 'Notiz', 4, 2]);
  assert.equal(JSON.parse(getSetting('goals'))[0].gameId, a);
});

test('Suchtitel und Trefferwahl', () => {
  assert.equal(cleanSearchTitle('Fallout 76 (PC)'), 'Fallout 76');
  assert.equal(cleanSearchTitle('BioShock Infinite Complete Edition'), 'BioShock Infinite');
  assert.equal(cleanSearchTitle('Edition'), 'Edition');
  assert.equal(pickMatch('BioShock Infinite: Complete Edition', [{ name: 'BioShock Infinite' }]).name, 'BioShock Infinite');
  assert.equal(pickMatch('™', [{ name: '™' }]), null);
});

test('unsinnige Spieldauern fallen weg, echte bleiben', () => {
  const t = (h, n, c) => plausibleTtb({ ttbHastily: h, ttbNormally: n, ttbCompletely: c }).ttbNormally;
  assert.equal(t(9 * 60, 33501 * 60, 40 * 60), null);
  assert.equal(t(33340 * 60, 33340 * 60, 33352 * 60), null);
  assert.equal(t(null, 877 * 60, 200 * 60), null);
  assert.equal(t(35 * 60, 60 * 60, 120 * 60), 3600);
  assert.equal(t(null, 600, null), 600);
});

test('Statistik: Pile of Shame ohne Abo-Katalog, Restzeit ohne Endlosspiele, Abgebrochenes nicht unter Weiterspielen', () => {
  reset();
  const id = add('steam', '1', 'Eigen'); L.applyMeta(id, { ttbNormally: 600 });
  const endless = add('steam', '2', 'Endlos'); L.applyMeta(endless, { ttbNormally: 1500 * 60 });
  add('gamepass', '3', 'Nur Abo');
  const quit = L.upsertOwnership({ platform: 'steam', externalId: '4', title: 'Abgebrochen', playtimeMin: 50, lastPlayed: '2026-12-01T00:00:00Z' });
  L.setGameStatus(quit, 'abandoned');
  const games = L.listGames(), k = computeLibraryStatistics(games).kpis;
  assert.deepEqual([k.total, k.pileOfShameCount, k.openCount, k.remainingTtbMin], [4, 2, 2, 600]);
  assert.equal(countPileOfShame(games), 2);
  assert.deepEqual(getContinueGames(games), []);
});

test('Sammlung geht ohne Beschreibungen raus, Details liefern den Text nach', async () => {
  reset();
  const id = add('steam', '1', 'Eigen'); L.applyMeta(id, { summary: 'Lang '.repeat(400) });
  for (const [n, v] of [['RPG', 1000], ['Selten', 5]]) db().prepare('INSERT INTO steam_tags VALUES (?, ?, ?)').run(id, n, v);
  const [slim] = L.listGamesSlim();
  assert.equal(slim.summary, null);
  assert.deepEqual(slim.steamTags.map(t => t.name), ['RPG']);
  assert.match(L.gameSummary(id).summary, /^Lang/);
  assert.throws(() => L.gameSummary(999), /nicht gefunden/);
});
