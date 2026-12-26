import { createPrivateKey, createPublicKey } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { latestAttempt } from "./resume.ts";
import { verifyPrediction } from "./verify.ts";
import { storePrediction } from "./custody.ts";
import { revealPrediction } from "./reveal.ts";

// Adaptador local. El revelador recibe un directorio privado de claves versionadas.
function loadPrivateKey(keyId: string) {
  const file = join(process.env.ARENA_KEY_DIR!,keyId + ".pem");
  console.error(JSON.stringify({ event: "reveal_key_requested", keyId, at: new Date().toISOString() }));
  const fd = openSync(file,constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error("Permisos de clave inválidos");
    const pem = readFileSync(fd);
    try {
      return createPrivateKey(pem);
    } finally {
      pem.fill(0);
    }
  } finally {
    closeSync(fd);
  }
}

const roles = { verify: "arena_chain", store: "arena_app", reveal: "arena_revealer" } as const;
const [, , command, target, market, agent] = process.argv;
const latest = target === "--latest";
async function main() {
  if (!command || !Object.hasOwn(roles,command) || process.argv.length !== (command === "store" ? 3 : latest ? 6 : 4)
      || !process.env.PGHOST || !process.env.PGUSER || !process.env.PGDATABASE) {
    throw new Error("Indica operación, PGHOST, PGUSER, PGDATABASE y UUID del intento o --latest <mercado> <agente> salvo para store");
  }
  const role = roles[command as keyof typeof roles];
  const db = new Client({ connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  await db.connect();
  try {
    await db.query("SET search_path = pg_catalog, public, pg_temp");
    const allowed = await db.query(`SELECT 1 FROM pg_roles WHERE rolname=session_user
      AND NOT rolsuper AND NOT pg_has_role(session_user,
        (SELECT relowner FROM pg_class WHERE oid='public.predictions'::regclass), 'MEMBER')
      AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.rolname LIKE 'arena_%'
        AND r.rolname <> $1 AND pg_has_role(session_user,r.oid,'MEMBER'))
      AND ($1='arena_revealer' OR NOT has_table_privilege(session_user,'public.prediction_secrets','SELECT'))`, [role]);
    if (!allowed.rowCount) throw new Error("Usa un login dedicado de " + role);
    await db.query("SET ROLE " + role);
    if (command === "store") {
      const key = readFileSync(process.env.ARENA_PUBLIC_KEY!,"utf8");
      if (!key.startsWith("-----BEGIN PUBLIC KEY-----")) throw new Error("Falta clave pública");
      return await storePrediction(db, JSON.parse(readFileSync(0,"utf8")), createPublicKey(key));
    }
    if (command !== "verify" && command !== "reveal") throw new Error("Operación inválida");
    const id = latest ? await latestAttempt(db, market!, agent!, command) : target!;
    if (command === "reveal") {
      return await revealPrediction(db, id, loadPrivateKey);
    }
    return await verifyPrediction(db, id);
  } finally {
    await db.end();
  }
}

main().then(result => console.log(JSON.stringify(result))).catch(error => {
  if (error.context?.statusCode === 429) {
    console.error("Devnet RPC 429. Reintentar más tarde");
    process.exitCode = 1;
    return;
  }
  // Nunca registrar errores de descifrado, validación de payload o parámetros SQL.
  console.error(command === "verify" ? error.message : "Operación de custodia o revelación rechazada");
  process.exitCode = 1;
});
