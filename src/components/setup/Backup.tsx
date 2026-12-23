"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { BackupInfo } from "@/lib/backup";
import type { JobsStatus } from "@/lib/job-types";
import { Modal, Notice } from "../ui";
import { Step, fmtDate, type Msg } from "./parts";

export function Backup({ reload }: { reload: () => Promise<void> }) {
  const [status, setStatus] = useState<JobsStatus | null>(null);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [chosen, setChosen] = useState<BackupInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = () => api<JobsStatus>("/api/jobs").then(s => { if (live) setStatus(s); }, e => { if (live) setError(e.message); });
    void load();
    const timer = setInterval(load, 2000);
    return () => { live = false; clearInterval(timer); };
  }, []);
  const loadBackups = useCallback(() => api<{ backups: BackupInfo[] }>("/api/backups").then(r => setBackups(r.backups), e => setError(e.message)), []);
  const last = status?.backup.last;
  useEffect(() => { void loadBackups(); }, [loadBackups, last]);

  const start = async () => {
    try { await api("/api/jobs", { body: { kind: "backup" } }); setStatus(await api<JobsStatus>("/api/jobs")); setError(""); }
    catch (e) { setError((e as Error).message); }
  };
  const restore = async () => {
    if (!chosen || busy) return;
    setBusy(true);
    try {
      const r = await api<{ restored: string; games: number }>("/api/backups", { body: { restore: chosen.name } });
      setMsg({ kind: "ok", text: `Stand vom ${fmtDate(r.restored)} ist wieder da (${r.games} Spiele). Der Stand von eben liegt als neueste Sicherung in der Liste.` });
      await Promise.all([loadBackups(), reload()]);
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
      setChosen(null);
    }
  };

  return <Step n="↓" title="Sicherung" subtitle="SQLite-Sicherungen werden sieben Tage aufbewahrt">
    {status && <>
      <p className="text-sm break-words text-white/65">Letzte Sicherung: {status.backup.last ? fmtDate(status.backup.last) : "Noch keine"}<br />Anzahl: {status.backup.count}<br />Speicherort: <code className="[overflow-wrap:anywhere]">{status.backup.directory}</code></p>
      {status.backup.enabled ? <button type="button" className="btn-primary" disabled={!!status.running || busy} onClick={start}>Jetzt sichern</button> : <p className="text-sm text-white/65">App-Sicherung ist deaktiviert.</p>}
      {status.last?.kind === "backup" && Object.entries(status.last.errors).map(([key, message]) => <p key={key} className="text-sm text-red-300">{message}</p>)}
      {status.backup.enabled && backups.length > 0 && <div className="space-y-2">
        <h3 className="text-sm font-semibold">Sicherung zurückspielen</h3>
        <ul className="divide-y divide-white/5 rounded-xl border border-white/10">
          {backups.map(b => <li key={b.name} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1">{fmtDate(b.createdAt)}<span className="block text-xs text-white/50">{b.games === null ? "nicht lesbar" : `${b.games.toLocaleString("de-DE")} Spiele`} · {(b.size / 1048576).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB</span></span>
            <button type="button" className="btn-ghost px-3 text-xs" disabled={b.games === null || !!status.running || busy} onClick={() => { setMsg(null); setChosen(b); }} aria-label={`Sicherung vom ${fmtDate(b.createdAt)} zurückspielen`}>Zurückspielen</button>
          </li>)}
        </ul>
      </div>}
    </>}
    {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    <Modal open={!!chosen} onClose={() => { if (!busy) setChosen(null); }} title="Sicherung zurückspielen?" footer={<div className="flex gap-2">
      <button type="button" className="btn-ghost flex-1" disabled={busy} onClick={() => setChosen(null)}>Abbrechen</button>
      <button type="button" className="btn-danger flex-1" disabled={busy} onClick={restore}>{busy ? "Läuft…" : "Zurückspielen"}</button>
    </div>}>
      <div className="space-y-3 text-sm leading-relaxed text-white/75">
        <p>Deine Sammlung wird auf den Stand vom <b>{fmtDate(chosen?.createdAt)}</b> zurückgesetzt ({chosen?.games} Spiele).</p>
        <p>Status, Notizen, Bewertungen und Ziele, die du danach geändert hast, sind dann weg. Der jetzige Stand wird vorher gesichert, du kannst also wieder zurück.</p>
        <p>Deine Zugänge zu Steam, Xbox und Co. bleiben, wie sie sind.</p>
      </div>
    </Modal>
  </Step>;
}
