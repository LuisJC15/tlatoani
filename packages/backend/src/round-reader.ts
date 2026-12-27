import { Client } from "pg";

type Detail = {
  question: string;
  closes: string;
  closed: boolean;
  revision: number;
  commitment: string;
  forecast: { state: "hidden" } | { state: "revealed"; bps: number };
};
type PublicRound = { code: string; catalog: string[]; network?: {checked:string;slot:string} | null } & (
  | { source: "unverified" }
  | (Detail & { source: "fixture" })
  | (Detail & { source: "archive"; signature: string; committed: string; slot: string })
);

function validCode(code: unknown): code is string {
  return typeof code === "string" && (code === "local" || /^[0-9]{3}$/.test(code));
}

export async function readLocalRound(code: unknown = "001"): Promise<PublicRound | null> {
  const host = process.env.ARENA_READER_SOCKET;
  if (!validCode(code) || !host || !/^\/tmp\/arena-[a-zA-Z0-9]{6}$/.test(host)) return null;
  const db = new Client({
    host, port: 55432, user: "web_reader", database: "postgres",
    ssl: false, connectionTimeoutMillis: 1500, query_timeout: 2000,
  });
  db.on("error", () => {});
  try {
    await db.connect();
    // Un solo snapshot. El catálogo no incluye valores ni firmas de otras rondas.
    const { rows } = await db.query(`SELECT code, source, question, locks_at, closed, revision,
      signature, committed_at, slot, commitment, bps, to_jsonb(r)->'network' AS network,
      ARRAY(SELECT code FROM public.reader_catalog ORDER BY code) AS catalog
      FROM public.round_reader r WHERE code=$1
      AND current_user='web_reader' AND current_setting('transaction_read_only')='on'`, [code]);
    const row = rows[0];
    if (rows.length !== 1 || row.code !== code || !Array.isArray(row.catalog)
        || !row.catalog.every(validCode) || !row.catalog.includes(code)) return null;
    const index: Pick<PublicRound,"code"|"catalog"|"network"> = {code, catalog:row.catalog};
    if (row.network != null) {
      const {checked,slot} = row.network;
      index.network = checked && /^[1-9][0-9]*$/.test(slot)
        ? {checked:new Date(checked).toISOString(),slot} : null;
    }
    if (row.source === "unverified") return {...index, source:"unverified"};
    if (typeof row.closed !== "boolean" || typeof row.question !== "string" ||
        !Number.isSafeInteger(row.revision) || row.revision < 1 ||
        !/^[0-9a-f]{64}$/.test(row.commitment)) return null;
    const detail: Detail = {
      question:row.question, closes:row.locks_at.toISOString(), closed:row.closed,
      revision:row.revision, commitment:row.commitment,
      forecast: index.network !== null && row.closed && Number.isInteger(row.bps) && row.bps >= 1 && row.bps <= 9999
        ? { state:"revealed", bps:row.bps } : { state:"hidden" },
    };
    if (code === "local" && row.source === "fixture") return {...index,...detail,source:"fixture"};
    if (code === "local" || row.source !== "archive" || !/^[1-9][0-9]*$/.test(row.slot) ||
        !/^[1-9A-HJ-NP-Za-km-z]{87,88}$/.test(row.signature)) return null;
    return {...index,...detail,source:"archive",signature:row.signature,
      committed:row.committed_at.toISOString(),slot:row.slot};
  } catch {
    return null;
  } finally {
    await db.end().catch(() => {});
  }
}
