import "server-only";
import fs from "node:fs";
import path from "node:path";
import { closeDb, databasePath, db } from "./db";
import { assertNoMaintenance } from "./maintenance";
import { getSetting, setSetting } from "./settings";

const pattern = /^nextquest-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z)\.sqlite3$/;
const retention = 7 * 24 * 60 * 60 * 1000;
export const backupEnabled = () => process.env.NEXTQUEST_APP_BACKUP !== "0";
export const backupDirectory = () => path.resolve(/*turbopackIgnore: true*/ process.env.NEXTQUEST_BACKUP_DIR || path.join(process.env.DATA_DIR || path.join(process.cwd(), "data"), "backups"));
function files(dir: string) {
  try { return fs.readdirSync(dir).filter(name => pattern.test(name)); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; throw e; }
}
export function backupStatus() {
  return { enabled: backupEnabled(), directory: backupDirectory(), count: files(backupDirectory()).length, last: getSetting("backup.last") };
}
export interface BackupInfo { name: string; createdAt: string; size: number; games: number | null }

const backupTime = (name: string) => pattern.exec(name)![1].replace(/T(\d{2})-(\d{2})-(\d{2})/, "T$1:$2:$3");

function openReadOnly(file: string) {
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  return new DatabaseSync(file, { readOnly: true });
}

/** Vorhandene Sicherungen, neueste zuerst. */
export function listBackups(): BackupInfo[] {
  const dir = backupDirectory();
  return files(dir).sort().reverse().map((name) => {
    const file = path.join(dir, name);
    let games: number | null = null;
    try {
      const snapshot = openReadOnly(file);
      try { games = (snapshot.prepare("SELECT COUNT(DISTINCT game_id) AS n FROM ownerships").get() as { n: number }).n; }
      finally { snapshot.close(); }
    } catch { /* beschädigt oder nicht lesbar – wird beim Zurückspielen abgelehnt */ }
    return { name, createdAt: backupTime(name), size: fs.statSync(file).size, games };
  });
}

/** Diese Einstellungen gehören zum gesicherten Stand, alle anderen (Zugänge, Zeitplan) bleiben wie sie sind. */
const RESTORED_SETTINGS = new Set(["goals", "igdb.searchVersion"]);

/**
 * Ersetzt die Datenbank durch eine Sicherung. Vorher wird der jetzige Stand gesichert; klappt irgendetwas nicht,
 * bleibt bzw. kommt der jetzige Stand zurück. Aktuelle Zugänge bleiben erhalten, weil alte Anmeldungen
 * (z. B. bei Epic oder PlayStation) nach einer Erneuerung ungültig sind.
 */
export function restoreBackup(name: unknown) {
  assertNoMaintenance();
  if (typeof name !== "string" || !pattern.test(name)) throw new Error("Unbekannte Sicherung.");
  const source = path.join(backupDirectory(), name);
  if (!fs.existsSync(source)) throw new Error("Diese Sicherung gibt es nicht mehr.");
  const current = databasePath();
  const incoming = `${current}.restore`;
  const previous = `${current}.before-restore`;
  const dropSidecars = (file: string) => { for (const end of ["-wal", "-shm", "-journal"]) fs.rmSync(file + end, { force: true }); };
  try {
    // Zuerst kopieren: createBackup räumt Sicherungen auf, die älter als sieben Tage sind
    fs.copyFileSync(source, incoming);
    if (process.platform !== "win32") fs.chmodSync(incoming, 0o600);
    try {
      const snapshot = openReadOnly(incoming);
      try {
        const check = snapshot.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[];
        if (check.length !== 1 || check[0].integrity_check !== "ok") throw new Error("beschädigt");
        for (const table of ["games", "ownerships", "settings"]) snapshot.prepare(`SELECT COUNT(*) FROM ${table}`).get();
      } finally { snapshot.close(); }
    } catch { throw new Error("Diese Sicherung ist beschädigt und wurde nicht zurückgespielt."); }
    const safety = path.basename(createBackup());
    const settings = db().prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
    closeDb();
    fs.rmSync(previous, { force: true });
    fs.renameSync(current, previous);
    dropSidecars(current);
    try {
      fs.renameSync(incoming, current);
      const keep = db().prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)");
      for (const s of settings) if (!RESTORED_SETTINGS.has(s.key)) keep.run(s.key, s.value);
    } catch (e) {
      try { closeDb(); } catch { /* war nicht offen */ }
      dropSidecars(current);
      fs.renameSync(previous, current);
      throw e;
    }
    fs.rmSync(previous, { force: true });
    const games = (db().prepare("SELECT COUNT(DISTINCT game_id) AS n FROM ownerships").get() as { n: number }).n;
    return { restored: backupTime(name), safety, games };
  } finally {
    fs.rmSync(incoming, { force: true });
    dropSidecars(incoming);
  }
}

export function createBackup(now = new Date()) {
  assertNoMaintenance();
  if (!backupEnabled()) throw new Error("App-Sicherung ist deaktiviert.");
  const dir = backupDirectory();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") fs.chmodSync(dir, 0o700);
  const name = `nextquest-${now.toISOString().replace(/:/g, "-")}.sqlite3`;
  const target = path.join(dir, name);
  if (fs.existsSync(target)) throw new Error("Sicherung existiert bereits.");
  // SQLite creates the file itself; restrict permissions from creation onward.
  const oldMask = process.umask(0o077);
  try {
    db().prepare("VACUUM INTO ?").run(target);
    if (process.platform !== "win32") fs.chmodSync(target, 0o600);
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const snapshot = new DatabaseSync(target, { readOnly: true });
    try {
      const result = snapshot.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[];
      if (result.length !== 1 || result[0].integrity_check !== "ok") throw new Error("Integritätsprüfung der Sicherung fehlgeschlagen.");
    } finally { snapshot.close(); }
  } catch (e) { fs.rmSync(target, { force: true }); throw e; }
  finally { process.umask(oldMask); }
  setSetting("backup.last", now.toISOString());
  for (const file of files(dir)) {
    const stamp = pattern.exec(file)![1].replace(/T(\d{2})-(\d{2})-(\d{2})/, "T$1:$2:$3");
    const time = Date.parse(stamp);
    if (Number.isFinite(time) && time < now.getTime() - retention) fs.rmSync(path.join(dir, file), { force: true });
  }
  return target;
}
