// Spielt main.cjs mit nachgebautem Electron durch: Ein geladenes Update darf nie ohne Rückfrage installiert werden.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Update: „Später“ installiert nicht, das Menü holt es nach und sichert vorher', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextquest-desktop-'));
  fs.mkdirSync(path.join(dir, 'server')); fs.writeFileSync(path.join(dir, 'server', 'commit.txt'), 'abc');
  process.resourcesPath = dir; process.env.NEXTQUEST_TEST_CONFIG_DIR = dir; process.env.NEXTQUEST_DATA_DIR = path.join(dir, 'data');
  const log = []; let menu = [], answer = 1, checked;
  const ready = new Promise(resolve => { checked = resolve; });
  const updater = Object.assign(new EventEmitter(), { checkForUpdates: async () => checked(), quitAndInstall: () => log.push('install') });
  const app = Object.assign(new EventEmitter(), { isPackaged: true, setPath() {}, getPath: () => dir, requestSingleInstanceLock: () => true, whenReady: async () => {}, getLoginItemSettings: () => ({}), quit() {} });
  class Window extends EventEmitter { webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} }); loadURL() {} isDestroyed() { return false; } show() {} hide() {} }
  class Tray extends EventEmitter { setToolTip() {} setContextMenu(m) { menu = m; } }
  const electron = { app, BrowserWindow: Window, Tray, Menu: { buildFromTemplate: t => t }, shell: {}, session: { defaultSession: { webRequest: { onBeforeSendHeaders() {} } } },
    dialog: { showMessageBox: async o => { log.push(o.title); return { response: answer }; }, showErrorBox: (t, m) => log.push(`${t}: ${m}`) } };
  const mocks = { electron, 'electron-updater': { autoUpdater: updater }, qrcode: {},
    'node:child_process': { spawn: () => ({ exitCode: null, kill: () => log.push('stop') }) },
    'node:net': { createServer: () => ({ once() {}, listen: (_p, _h, cb) => cb(), close: cb => cb() }) } };
  const load = Module._load;
  Module._load = function (name, ...rest) { return mocks[name] ?? load.call(this, name, ...rest); };
  global.fetch = async (url, init) => { if (init?.method === 'POST') log.push('backup'); return Response.json(init?.method === 'POST' ? { id: 1, kind: 'backup' } : { last: { id: 1, errors: {} } }); };
  try { require('./main.cjs'); } finally { Module._load = load; }
  const settle = () => new Promise(resolve => setTimeout(resolve, 50));
  const entry = () => menu.find(item => item.label === 'Update auf 9.9.9 installieren');
  await ready; log.length = 0;
  assert.equal(entry(), undefined);
  updater.emit('update-downloaded', { version: '9.9.9' }); await settle();
  assert.deepEqual(log, ['NextQuest-Update']);
  await entry().click();
  assert.deepEqual(log, ['NextQuest-Update', 'backup', 'stop', 'install']);
});
