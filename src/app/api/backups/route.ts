import { connection } from "next/server";
import { handle } from "@/lib/api";
import { listBackups, restoreBackup } from "@/lib/backup";
import { assertIdle } from "@/lib/jobs";

export async function GET() {
  await connection();
  return handle(() => ({ backups: listBackups() }));
}

/** Spielt eine vorhandene Sicherung zurück; der jetzige Stand wird vorher gesichert. */
export async function POST(req: Request) {
  return handle(async () => {
    const { restore } = (await req.json()) as { restore?: unknown };
    assertIdle();
    return restoreBackup(restore);
  });
}
