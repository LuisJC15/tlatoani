import type { Client } from "pg";

// Recuperar el intento desde datos duraderos. Nunca saltar una revisión pendiente
// para revelar una anterior ni confundir una firma reservada con una confirmación.
export async function latestAttempt(db: Client, market: string, agent: string, operation: "verify" | "reveal") {
  const { rows: [attempt] } = await db.query<{
    id: string; commit_status: "pending" | "confirmed"; commit_tx: string | null;
  }>(`SELECT id, commit_status, commit_tx FROM predictions
      WHERE market_id=$1 AND agent_id=$2 AND commit_status <> 'failed'
      ORDER BY revision DESC LIMIT 1`, [market, agent]);
  if (!attempt) throw new Error("No existe un intento recuperable");
  if (!attempt.commit_tx) throw new Error("Sin firma persistida. Revisar el intento antes de enviar");
  if (operation === "reveal" && attempt.commit_status !== "confirmed") {
    throw new Error("Falta conciliar la firma");
  }
  return attempt.id;
}
