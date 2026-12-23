// Kein Abgleich darf eigene Angaben löschen. Netz ersetzt, Datenbank temporär.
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
process.env.DATA_DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'nextquest-safety-'));
const { db } = require('../src/lib/db.ts');
const L = require('../src/lib/library.ts');
const { setSetting } = require('../src/lib/settings.ts');
const { syncGog } = require('../src/lib/gog.ts');
const { syncEpic } = require('../src/lib/epic.ts');
const { syncGamePass } = require('../src/lib/gamepass.ts');
const { enrichBatch, refreshMetadata } = require('../src/lib/igdb.ts');
const { isCandidate } = require('../src/lib/suggest.ts');

const titles = () => L.listGames().map(g => g.title).sort();
const count = () => db().prepare('SELECT COUNT(*) AS n FROM games').get().n;
function own(platform, externalId, title, rated = true) {
  const id = L.upsertOwnership({ platform, externalId, title });
  if (rated) { L.setGameStatus(id, 'completed'); L.setUserReview(id, 'Notiz', 5); }
  return id;
}
function reset(platform) {
  db().exec('DELETE FROM ownerships; DELETE FROM games; DELETE FROM settings');
  if (platform === 'gamepass') { setSetting('gamepass.enabled', '1'); setSetting('gamepass.catalogs', 'pc'); return; }
  for (const key of ['refreshToken', 'accessToken']) setSetting(`${platform}.${key}`, 'fixture-only');
  setSetting(`${platform}.accessExpires`, String(Date.now() + 9e6));
}
const net = handler => { global.fetch = async (url, init) => Response.json(...[handler(String(url), init)].flat()); };

test('GOG: leere, unvollständige und defekte Listen löschen nichts', async () => {
  for (const page of [{ products: [], totalPages: 0 }, {}]) {
    reset('gog'); own('gog', '1', 'A'); own('gog', '2', 'B');
    net(() => page);
    await assert.rejects(syncGog());
    assert.deepEqual(titles(), ['A', 'B']);
  }
  net(() => ({ products: [{ id: 1, title: 'A' }], totalPages: 1, totalProducts: 2 }));
  await syncGog();
  assert.deepEqual(titles(), ['A', 'B']);
});

test('GOG: vollständige Liste entfernt weiterhin, eigene Angaben kommen beim Wiederauftauchen zurück', async () => {
  reset('gog'); own('gog', '1', 'A'); own('gog', '2', 'B'); own('gog', '3', 'C', false);
  net(() => ({ products: [{ id: 1, title: 'A' }], totalPages: 1, totalProducts: 1 }));
  await syncGog();
  assert.deepEqual(titles(), ['A']);
  assert.equal(count(), 2, 'C ohne Angaben ist weg, B bleibt gespeichert');
  L.upsertOwnership({ platform: 'steam', externalId: '9', title: 'B' });
  const b = L.listGames().find(g => g.title === 'B');
  assert.deepEqual([b.completed, b.userNote, b.userRating], [true, 'Notiz', 5]);
});

test('Epic: leere Liste und Katalog-Störung löschen nichts, Rückgabe entfernt', async () => {
  const rec = (n, id) => ({ namespace: n, catalogItemId: id, appName: id });
  const item = title => ({ title, categories: [{ path: 'games' }], keyImages: [] });
  const serve = (records, broken) => net(u => u.includes('library-service') ? { records }
    : u.includes('/namespace/n1/') ? { a: item('A') } : broken ? [{}, { status: 500 }] : { b: item('B') });
  reset('epic'); own('epic', 'n1:a', 'A'); own('epic', 'n2:b', 'B');
  serve([], false); await assert.rejects(syncEpic()); assert.deepEqual(titles(), ['A', 'B']);
  serve([rec('n1', 'a'), rec('n2', 'b')], true); await syncEpic(); assert.deepEqual(titles(), ['A', 'B']);
  serve([rec('n1', 'a')], false); await syncEpic(); assert.deepEqual(titles(), ['A']);
});

test('Game Pass: Abgang mit eigenen Angaben bleibt als ehemals sichtbar, wird aber nicht vorgeschlagen', async () => {
  const [A, B, C] = ['AAAAAAAAAAAA', 'BBBBBBBBBBBB', 'CCCCCCCCCCCC'];
  const names = { [A]: 'A', [B]: 'B', [C]: 'C' };
  const serve = (ids, details = ids) => net(u => u.includes('sigls') ? [[{ siglId: 'x' }, ...ids.map(id => ({ id }))]]
    : { Products: details.map(id => ({ ProductId: id, LocalizedProperties: [{ ProductTitle: names[id], Images: [] }] })) });
  reset('gamepass'); own('gamepass', A, 'A'); own('gamepass', B, 'B', false); own('gamepass', C, 'C', false);
  serve([]); await assert.rejects(syncGamePass()); assert.deepEqual(titles(), ['A', 'B', 'C']);
  serve([A, B, C], []); await assert.rejects(syncGamePass()); assert.deepEqual(titles(), ['A', 'B', 'C']);
  serve([A, B, C], [B]); await syncGamePass(); assert.deepEqual(titles(), ['A', 'B', 'C'], 'fehlende Store-Details sind kein Abgang');
  serve([B]); await syncGamePass(); assert.deepEqual(titles(), ['A', 'B']);
  let a = L.listGames().find(g => g.title === 'A');
  assert.deepEqual([a.completed, a.userNote, a.inGamePass, a.owned, a.ownerships[0].former], [true, 'Notiz', false, false, true]);
  assert.equal(isCandidate({ ...a, completed: false, status: 'wanted' }, true), false);
  serve([A, B]); await syncGamePass();
  a = L.listGames().find(g => g.title === 'A');
  assert.deepEqual([a.inGamePass, a.ownerships[0].former], [true, false]);
  serve([B]); await syncGamePass();
  L.upsertOwnership({ platform: 'steam', externalId: '5', title: 'A' }); await syncGamePass();
  a = L.listGames().find(g => g.title === 'A');
  assert.deepEqual(a.ownerships.map(o => o.platform), ['steam'], 'gekauft: kein ehemaliger Eintrag mehr nötig');
});

test('ausdrückliches Entfernen löscht das Spiel samt Angaben, auch bei Demo-Daten', () => {
  reset('gog'); own('gog', '1', 'A');
  L.deleteOwnership(db().prepare('SELECT id FROM ownerships').get().id);
  assert.equal(count(), 0);
  const id = L.upsertOwnership({ platform: 'steam', externalId: 'demo', title: 'D', source: 'demo' });
  L.setUserReview(id, 'x', 3); L.deleteBySource('demo');
  assert.equal(count(), 0);
});

test('Abgetrennte Spiele bleiben nach dem Neuladen der Metadaten getrennt', async () => {
  reset('gog');
  for (const [k, v] of [['clientId', 'x'], ['clientSecret', 'x'], ['token', 'x'], ['tokenExpires', String(Date.now() + 9e8)]]) setSetting(`igdb.${k}`, v);
  const id = own('gog', '1', 'Prey'); own('epic', '2', 'Prey');
  L.applyMeta(id, { igdbId: 7, title: 'Prey' }, 'done');
  L.splitOwnership(db().prepare("SELECT id FROM ownerships WHERE platform = 'epic'").get().id);
  net(u => u.includes('multiquery') ? [[{ name: 'q0', result: [{ id: 7, name: 'Prey' }] }]] : u.endsWith('/games') ? [[{ id: 7, name: 'Prey' }]] : [[]]);
  refreshMetadata(); await enrichBatch(40);
  assert.equal(count(), 2);
});
