import { Client } from "pg";
import { verifyPrediction } from "./verify.ts";

async function main() {
  const id = process.argv[2];
  if (!id || process.argv.length !== 3 || !process.env.PGHOST || !process.env.PGUSER || !process.env.PGDATABASE) {
    throw new Error("Indica PGHOST, PGUSER, PGDATABASE y un UUID de predicción");
  }
  const db = new Client({ connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  await db.connect();
  try {
    await db.query("SET search_path = pg_catalog, public, pg_temp");
    const role = await db.query(`SELECT 1 FROM pg_roles WHERE rolname=session_user
      AND NOT rolsuper AND NOT pg_has_role(session_user,
        (SELECT relowner FROM pg_class WHERE oid='public.predictions'::regclass), 'MEMBER')
      AND NOT has_table_privilege(session_user,'public.prediction_secrets','SELECT')`);
    if (!role.rowCount) throw new Error("Usa un login dedicado de arena_chain");
    await db.query("SET ROLE arena_chain");
    console.log(JSON.stringify(await verifyPrediction(db, id)));
  } finally {
    await db.end();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
