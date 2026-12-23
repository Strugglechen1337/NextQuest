// Ausblenden, Mehrfachauswahl, Game-Pass-Hinweis, Zuordnen von Hand und Zurückspielen von Sicherungen.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const ts = require('typescript');
const realLoad = Module._load;
Module._load = function (name, parent, main) { return name === 'server-only' ? {} : realLoad.call(this, name, parent, main); };
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText, file);
const dir = process.env.DATA_DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'nextquest-tools-'));
const { db, closeDb } = require('../src/lib/db.ts');
const L = require('../src/lib/library.ts');
const { getSetting, setSetting } = require('../src/lib/settings.ts');
const { createBackup, listBackups, restoreBackup } = require('../src/lib/backup.ts');
const { computeLibraryStatistics, getContinueGames, getLeavingGames } = require('../src/lib/stats.ts');
const { countPileOfShame } = require('../src/lib/goals.ts');
const reset = () => db().exec('DELETE FROM ownerships; DELETE FROM games; DELETE FROM settings');
const add = (platform, externalId, title, extra = {}) => L.upsertOwnership({ platform, externalId, title, ...extra });
const game = id => L.listGames().find(g => g.id === id);

test('ausgeblendete Spiele zählen nirgends mit, bleiben aber erhalten', () => {
  reset();
  const a = add('steam', '1', 'Sichtbar'), b = add('steam', '2', 'Demo', { playtimeMin: 90, lastPlayed: '2026-12-01T00:00:00Z' });
  L.setHidden(b, true);
  const games = L.listGames();
  assert.deepEqual([games.length, L.stats(games).total, computeLibraryStatistics(games).kpis.total, computeLibraryStatistics(games).kpis.totalPlaytimeMin, countPileOfShame(games)], [2, 1, 1, 0, 1]);
  assert.deepEqual(getContinueGames(games), []);
  add('steam', '2', 'Demo', { playtimeMin: 95 });
  assert.equal(game(b).hidden, true, 'der nächste Abgleich blendet nicht wieder ein');
  L.setHidden(b, false);
  assert.equal(L.stats(L.listGames()).total, 2);
  assert.throws(() => L.setHidden(a, 'ja'));
});

test('ausgeblendetes Spiel bleibt nach Verlassen und Rückkehr in den Game Pass ausgeblendet', () => {
  reset();
  const id = add('gamepass', 'x', 'Abo'); L.setHidden(id, true);
  L.pruneOwnerships('gamepass', new Set());
  assert.equal(add('gamepass', 'x', 'Abo'), id);
  assert.equal(game(id).hidden, true);
});

test('verwaiste Spiele ohne eigene Angaben werden weiter aufgeräumt', () => {
  reset();
  const id = add('gog', 'x', 'Weg');
  L.pruneOwnerships('gog', new Set());
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM games WHERE id = ?').get(id).n, 0);
});

test('beim Zusammenlegen gewinnt das sichtbare Exemplar', () => {
  reset();
  const a = add('steam', '1', 'A'), b = add('gog', '2', 'B'), c = add('epic', '3', 'C');
  L.setHidden(b, true); L.mergeGames(b, a); assert.equal(game(a).hidden, false);
  L.setHidden(a, true); L.setHidden(c, true); L.mergeGames(c, a); assert.equal(game(a).hidden, true);
});

test('Mehrfachauswahl ändert alle oder keins und lässt Notizen in Ruhe', () => {
  reset();
  const ids = ['1', '2', '3'].map(n => add('steam', n, `Spiel ${n}`));
  L.setUserReview(ids[0], 'Notiz', 5);
  assert.equal(L.updateGames([ids[0], ids[1], ids[1]], { status: 'completed' }), 2);
  assert.deepEqual(ids.map(id => game(id).completed), [true, true, false]);
  assert.equal(game(ids[0]).userNote, 'Notiz');
  assert.throws(() => L.updateGames(ids, { hidden: true, status: 'quatsch' }));
  assert.throws(() => L.updateGames(ids, { status: 'open', hidden: 'ja' }));
  assert.deepEqual(ids.map(id => [game(id).status, game(id).hidden]), [['completed', false], ['completed', false], ['open', false]], 'nichts halb geändert');
  for (const bad of [[], 'alle', [0], [1.5], null]) assert.throws(() => L.updateGames(bad, { hidden: true }));
  assert.throws(() => L.updateGames(ids, {}));
});

test('„Verlässt bald den Game Pass“: nur offene Abo-Spiele, angefangene zuerst', () => {
  reset();
  const leave = (n, t, extra) => { const id = add('gamepass', n, t, { leavingSoon: true, ...extra }); return id; };
  const good = leave('1', 'Gut bewertet'); L.applyMeta(good, { rating: 95 });
  const started = leave('2', 'Angefangen', { playtimeMin: 30 });
  const playing = leave('3', 'Spiele ich'); L.setGameStatus(playing, 'playing');
  const done = leave('4', 'Fertig'); L.setGameStatus(done, 'completed');
  const quit = leave('5', 'Abgebrochen'); L.setGameStatus(quit, 'abandoned');
  L.setHidden(leave('6', 'Versteckt'), true);
  leave('7', 'Gekauft'); add('steam', '7', 'Gekauft');
  add('gamepass', '8', 'Bleibt');
  assert.deepEqual(getLeavingGames(L.listGames()).map(g => g.id), [playing, started, good]);
});

test('Sicherung zurückspielen: Stand kehrt zurück, Zugänge bleiben aktuell, jetziger Stand wird gesichert', () => {
  reset();
  const id = add('steam', '1', 'Spiel'); L.setGameStatus(id, 'playing');
  setSetting('epic.refreshToken', 'alt'); setSetting('goals', '[]'); setSetting('gog.refreshToken', 'nur-in-sicherung');
  const name = path.basename(createBackup(new Date(Date.now() - 6e4)));
  L.setGameStatus(id, 'abandoned'); add('steam', '2', 'Später dazu');
  setSetting('epic.refreshToken', 'neu'); setSetting('goals', 'neuer-stand'); db().prepare("DELETE FROM settings WHERE key = 'gog.refreshToken'").run();
  const r = restoreBackup(name);
  assert.deepEqual([r.games, game(id).status, L.listGames().length], [1, 'playing', 1]);
  assert.deepEqual([getSetting('epic.refreshToken'), getSetting('goals'), getSetting('gog.refreshToken')], ['neu', '[]', 'nur-in-sicherung']);
  assert.deepEqual(fs.readdirSync(dir).filter(f => /restore/.test(f)), [], 'keine Reste');
  const list = listBackups();
  assert.deepEqual(list.map(b => [b.name, b.games]), [[r.safety, 2], [name, 1]]);
  restoreBackup(r.safety);
  assert.equal(L.listGames().length, 2, 'der Stand vor dem Zurückspielen ist wieder herstellbar');
});

test('Sicherung älter als sieben Tage lässt sich trotz Aufräumen zurückspielen', () => {
  reset(); add('steam', '1', 'Alt');
  const file = createBackup();
  const old = 'nextquest-2026-01-01T00-00-00.000Z.sqlite3';
  fs.renameSync(file, path.join(path.dirname(file), old));
  add('steam', '2', 'Neu');
  assert.equal(restoreBackup(old).games, 1);
});

test('ungültige, beschädigte oder fremde Sicherungen ändern nichts', () => {
  reset(); add('steam', '1', 'Bleibt');
  const backups = path.join(dir, 'backups');
  const broken = 'nextquest-2026-12-20T00-00-00.000Z.sqlite3', foreign = 'nextquest-2026-12-21T00-00-00.000Z.sqlite3';
  fs.writeFileSync(path.join(backups, broken), 'kein SQLite');
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const f = new DatabaseSync(path.join(backups, foreign)); f.exec('CREATE TABLE x (y)'); f.close();
  assert.equal(listBackups().find(b => b.name === broken).games, null);
  for (const bad of [broken, foreign, '../nextquest.db', `../backups/${broken}`, 'nextquest-2020-01-01T00-00-00.000Z.sqlite3', null, 5]) assert.throws(() => restoreBackup(bad));
  assert.deepEqual(L.listGames().map(g => g.title), ['Bleibt']);
  assert.deepEqual(fs.readdirSync(dir).filter(x => /restore/.test(x)), []);
});

test.after(() => { closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });
