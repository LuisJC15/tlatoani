import { Client } from "pg";

type PublicRound = {
  question: string;
  closes: string;
  closed: boolean;
  revision: number;
  signature: string;
  committed: string;
  slot: string;
  commitment: string;
  forecast: { state: "hidden" } | { state: "revealed"; bps: number };
};

// El único origen permitido es el socket privado del ejercicio histórico.
// Sin PGHOST implícito ni argumentos de la solicitud HTTP.
export async function readLocalRound(): Promise<PublicRound | null> {
  const host = process.env.ARENA_READER_SOCKET;
  if (!host || !/^\/tmp\/arena-[a-zA-Z0-9]{6}$/.test(host)) return null;
  const db = new Client({
    host, port: 55432, user: "web_reader", database: "postgres",
    ssl: false, connectionTimeoutMillis: 1500, query_timeout: 2000,
  });
  // Una desconexión entre SELECT y end tampoco debe filtrar el diagnóstico.
  db.on("error", () => {});
  try {
    await db.connect();
    const { rows } = await db.query(`SELECT question, locks_at, closed, revision, signature,
      committed_at, slot, commitment, bps FROM public.round_reader
      WHERE current_user='web_reader' AND current_setting('transaction_read_only')='on'`);
    const row = rows[0];
    if (rows.length !== 1 || typeof row.closed !== "boolean" ||
        !Number.isSafeInteger(row.revision) || row.revision < 1 ||
        !/^[0-9a-f]{64}$/.test(row.commitment) || !/^[1-9][0-9]*$/.test(row.slot) ||
        !/^[1-9A-HJ-NP-Za-km-z]{87,88}$/.test(row.signature)) return null;
    return {
      question: row.question, closes: row.locks_at.toISOString(), closed: row.closed,
      revision: row.revision, signature: row.signature, committed: row.committed_at.toISOString(),
      slot: row.slot, commitment: row.commitment,
      forecast: row.closed && Number.isInteger(row.bps) && row.bps >= 1 && row.bps <= 9999
        ? { state: "revealed", bps: row.bps } : { state: "hidden" },
    };
  } catch {
    return null;
  } finally {
    await db.end().catch(() => {});
  }
}
