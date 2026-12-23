const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');
const { NextRequest } = require('next/server');
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText, file);
const { proxy } = require('../src/proxy.ts');
const status = (headers, method = 'POST') => proxy(new NextRequest('http://nas:3000/api/sync/steam', { method, headers: { host: 'nas:3000', ...headers } })).status;

test('Schreibzugriffe fremder Websites werden abgelehnt', () => {
  assert.equal(status({ origin: 'https://fremd.example' }), 403);
  assert.equal(status({ origin: 'null' }), 403);
  assert.equal(status({ origin: 'http://nas:8080' }), 403);
  assert.equal(status({ origin: 'http://nas:3000', 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(status({ origin: 'https://fremd.example' }, 'DELETE'), 403);
});
test('eigene Oberfläche, Programme und Reverse-Proxy funktionieren weiter', () => {
  assert.equal(status({ origin: 'http://nas:3000' }), 200);
  assert.equal(status({}), 200);
  assert.equal(status({ origin: 'https://spiele.example', 'x-forwarded-host': 'spiele.example' }), 200);
  assert.equal(status({ origin: 'https://spiele.example', host: 'spiele.example:443' }), 200);
  assert.equal(status({ origin: 'https://spiele.example', 'sec-fetch-site': 'same-origin' }), 200);
  assert.equal(status({ origin: 'https://fremd.example' }, 'GET'), 200);
});
test('Passwort: falsche und kaputte Anmeldung ergibt 401', () => {
  process.env.APP_PASSWORD = 'geheim';
  try {
    assert.equal(status({}), 401);
    assert.equal(status({ authorization: 'Basic %%%' }), 401);
    assert.equal(status({ authorization: `Basic ${btoa('x:falsch')}` }), 401);
    assert.equal(status({ authorization: `Basic ${btoa('x:geheim')}` }), 200);
  } finally { delete process.env.APP_PASSWORD; }
});
