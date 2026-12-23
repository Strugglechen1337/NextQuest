const fs = require("node:fs");
const assert = require("node:assert/strict");
const test = require("node:test");
const ts = require("typescript");
require.extensions[".ts"] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, f);
const { parseStoreInput, matchGames, identify } = require("../src/lib/check.ts");
const norm = s => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const game = (title, platform, externalId) => ({ title, igdbId: 42, ownerships: [{ title, platform, externalId }] });
test("erkennt Store-Links und lehnt fremde Hosts ab", () => {
  assert.equal(parseStoreInput("https://store.steampowered.com/app/123/game").id, "123");
  assert.equal(parseStoreInput("https://www.xbox.com/de-de/games/store/foo/BWVBNCMF22ZK").id, "BWVBNCMF22ZK");
  assert.equal(parseStoreInput("https://store.playstation.com/de-de/concept/123").id, "concept:123");
  assert.equal(parseStoreInput("https://www.gog.com/de/game/the_witcher_3").title, "the witcher 3");
  assert.equal(parseStoreInput("https://store.epicgames.com/de/p/alan-wake-2").title, "alan wake 2");
  assert.equal(parseStoreInput("https://store.steampowered.com.evil.test/app/123").platform, undefined);
});
test("gleicht IDs, römische Zahlen und ähnliche Titel ab", () => {
  const games = [game("Portal II", "steam", "620"), game("Portal 2: Extra", "gog", "p2")];
  assert.equal(matchGames(games, { title: "Portal 2" }, norm).exact.length, 1);
  assert.equal(matchGames(games, { title: "Portal 2" }, norm).similar.length, 1);
  assert.equal(matchGames(games, { title: "620", platform: "steam", id: "620" }, norm).exact.length, 1);
  assert.equal(matchGames(games, { title: "unrelated" }, norm, 42).exact.length, 2);
});
test("findet Titel auch ohne den genauen Anfang", () => {
  const titles = ["Chrono Trigger", "The Witcher 3: Wild Hunt", "Assassin's Creed", "Assassin's Creed Mirage", "Grand Theft Auto V", "Final Fantasy", "Final Fantasy VII Remake", "Marvel's Spider-Man 2", "Portal", "Portal 2", "Halo", "Call of Duty", "Code Vein"];
  const games = titles.map((t, i) => ({ ...game(t, "steam", String(i)), igdbId: i + 1 }));
  const { normalizeTitle } = require("../src/lib/normalize-title.ts");
  const search = (q) => { const r = matchGames(games, parseStoreInput(q), normalizeTitle); return { exact: r.exact.map(g => g.title), similar: r.similar.map(g => g.title) }; };
  for (const q of ["Chrono", "Trigger", "Chron", "Chrono Triger", "Chrnoo Trigger", "Chrono Trigger Limited Edition"]) assert.deepEqual(search(q), { exact: [], similar: ["Chrono Trigger"] }, q);
  assert.deepEqual(search("chronotrigger").exact, ["Chrono Trigger"]);
  assert.deepEqual(search("Witcher 3").similar, ["The Witcher 3: Wild Hunt"]);
  assert.deepEqual(search("Assassins Creed"), { exact: ["Assassin's Creed"], similar: ["Assassin's Creed Mirage"] });
  assert.deepEqual(search("Spiderman").similar, ["Marvel's Spider-Man 2"]);
  for (const q of ["GTA 5", "GTA5", "gta"]) assert.deepEqual(search(q).similar, ["Grand Theft Auto V"], q);
  assert.deepEqual(search("FF7").similar, ["Final Fantasy VII Remake"]);
  assert.equal(search("CoD").similar[0], "Call of Duty");
});
test("unterstellt keine falschen Zahlen und keine Tippfehler neben echten Treffern", () => {
  const games = ["Portal", "Portal 2", "Halo", "Doom", "Room"].map((t, i) => ({ ...game(t, "steam", String(i)), igdbId: i + 1 }));
  const titles = (q) => matchGames(games, parseStoreInput(q), norm).similar.map(g => g.title);
  assert.deepEqual(titles("Portal 3"), []);
  assert.deepEqual(titles("Halo 2"), []);
  assert.deepEqual(titles("Doom"), []);
  assert.deepEqual(titles("Stardew Valley"), []);
  // Store-Link, dessen Titel nicht ermittelt werden konnte
  assert.deepEqual(titles("https://store.steampowered.com/app/22222"), []);
});
test("erkennt Spiele, die in einer eigenen Sammlung stecken", () => {
  const { normalizeTitle } = require("../src/lib/normalize-title.ts");
  const hits = [{ id: 1, name: "Halo 2", bundles: [90] }, { id: 2, name: "Halo 2: Anniversary", bundles: [91] }, { id: 3, name: "Halo 2 Remastered", bundles: [91, 92] }, { id: 4, name: "Halo 3", bundles: [93] }];
  assert.deepEqual(identify(hits, "Halo 2", normalizeTitle), { id: 1, bundles: [90, 91, 92] });
  assert.deepEqual(identify(hits, "Halo", normalizeTitle), { id: null, bundles: [] });
  const games = [{ ...game("Halo: The Master Chief Collection", "xbox", "a"), igdbId: 91 }, { ...game("Halo Wars 2", "xbox", "b"), igdbId: 5 }, { ...game("Halo 3", "xbox", "c"), igdbId: 4 }];
  const r = matchGames(games, { title: "Halo 2" }, normalizeTitle, 1, [90, 91, 92]);
  assert.deepEqual(r.exact, []);
  assert.deepEqual(r.inside.map(g => g.title), ["Halo: The Master Chief Collection"]);
  assert.deepEqual(r.similar.map(g => g.title), ["Halo Wars 2"]);
  // Ohne IGDB-Angaben darf nichts als enthalten gelten
  assert.deepEqual(matchGames([{ ...games[0], igdbId: null }], { title: "Halo 2" }, normalizeTitle).inside, []);
});
