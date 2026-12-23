import { handle } from "@/lib/api";
import { db, tx } from "@/lib/db";
import { applyMeta, gameSummary, setCompleted, setCompletedOn, setGameStatus, setHidden, setUserReview, type GameMeta } from "@/lib/library";

/** Beschreibung eines Spiels – die Sammlung selbst wird ohne diese langen Texte übertragen. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(() => gameSummary(Number(id)));
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json()) as { completed?: boolean; completedOn?: unknown; meta?: GameMeta; sessionPref?: unknown; status?: import("@/lib/game-status").GameStatus; userNote?: unknown; userRating?: unknown; hidden?: unknown; keepAsIs?: unknown };
  return handle(() => tx(() => {
    const gameId = Number(id);
    if (body.sessionPref !== undefined) {
      if (body.sessionPref !== null && !["short", "medium", "long"].includes(body.sessionPref as string)) {
        throw new Error("Ungültige Session-Länge");
      }
      db().prepare("UPDATE games SET session_pref = ? WHERE id = ?").run(body.sessionPref as string | null, gameId);
    }
    if (typeof body.completed === "boolean") setCompleted(gameId, body.completed);
    if (body.status !== undefined) setGameStatus(gameId, body.status);
    if (body.completedOn !== undefined) setCompletedOn(gameId, body.completedOn);
    if (body.hidden !== undefined) setHidden(gameId, body.hidden);
    // Nicht in IGDB gefunden, aber so in Ordnung: nicht mehr suchen und nicht mehr nachfragen
    if (body.keepAsIs === true) db().prepare("UPDATE games SET enrich_state = 'manual' WHERE id = ? AND enrich_state = 'notfound'").run(gameId);
    setUserReview(gameId, body.userNote, body.userRating);
    if (body.meta) {
      const target = applyMeta(gameId, body.meta!, "done");
      return { id: target };
    }
    return { id: gameId };
  }));
}
