"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/client";
import { cleanSearchTitle } from "@/lib/igdb-match";
import type { GameMeta } from "@/lib/library";
import { formatMinutes } from "@/lib/suggest";
import type { Game } from "@/lib/types";
import { platformsOf } from "./GameCard";
import { IgdbPicker } from "./IgdbPicker";
import { Modal, PlatformPill } from "./ui";

/** Spiele, die IGDB nicht kennt oder anders nennt: gekaufte und viel gespielte zuerst. */
export function unmatchedGames(games: readonly Game[]): Game[] {
  return games
    .filter((g) => g.enrichState === "notfound" && !g.hidden)
    .sort((a, b) => Number(b.owned) - Number(a.owned) || b.playtimeMin - a.playtimeMin || a.title.localeCompare(b.title, "de"));
}

/** Führt nacheinander durch alle nicht gefundenen Spiele: Treffer antippen, dann kommt das nächste. */
export function UnmatchedDialog({
  open,
  games,
  onClose,
  onChanged,
}: {
  open: boolean;
  games: readonly Game[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [handled, setHandled] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useMemo(() => unmatchedGames(games).filter((g) => !handled.has(g.id)), [games, handled]);
  const game = list[0];

  const next = () => {
    setError(null);
    if (game) setHandled((prev) => new Set(prev).add(game.id));
  };
  const save = async (body: { meta: GameMeta } | { hidden: true } | { keepAsIs: true }) => {
    if (!game || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/games/${game.id}`, { method: "PATCH", body });
      next();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setHandled(new Set());
    setError(null);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Spiele von Hand zuordnen"
      footer={
        game ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ghost flex-1" disabled={busy} onClick={() => save({ hidden: true })} title="Zum Beispiel Demos, Testversionen oder Programme">
              Ausblenden
            </button>
            <button type="button" className="btn-ghost flex-1" disabled={busy} onClick={() => save({ keepAsIs: true })} title="Ohne Spieldaten behalten und nicht mehr fragen">
              Passt so
            </button>
            <button type="button" className="btn-ghost flex-1" disabled={busy} onClick={next}>
              Später
            </button>
          </div>
        ) : (
          <button type="button" className="btn-primary w-full" onClick={close}>
            Fertig
          </button>
        )
      }
    >
      {game ? (
        <div className="space-y-4">
          <p className="text-sm text-white/65">
            Noch {list.length} {list.length === 1 ? "Spiel" : "Spiele"} ohne Cover und Spieldauer. Tippe auf den richtigen Treffer.
          </p>
          <div className="card space-y-1.5 p-3">
            <div className="text-base font-semibold break-words">{game.title}</div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-white/55">
              {platformsOf(game).map((p) => <PlatformPill key={p} platform={p} />)}
              {game.playtimeMin > 0 && <span>{formatMinutes(game.playtimeMin)} gespielt</span>}
            </div>
          </div>
          <IgdbPicker key={game.id} initial={cleanSearchTitle(game.title)} onPick={(meta) => save({ meta })} />
          {error && <div role="alert" className="text-sm text-red-300">{error}</div>}
        </div>
      ) : (
        <p className="py-6 text-center text-sm text-white/65">Alles durchgesehen. Übersprungene Spiele findest du hier beim nächsten Mal wieder.</p>
      )}
    </Modal>
  );
}
