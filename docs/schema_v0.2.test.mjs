// Pruebas del esquema v0.2 contra PostgreSQL (PGlite: PostgreSQL compilado a WASM).
// Uso:  pnpm install  &&  pnpm test:db-schema
// Cada línea indica si la operación DEBE pasar o DEBE rechazarse y si ocurrió así.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";

const db = new PGlite();
await db.exec(readFileSync(new URL("./arena_schema_v0.2.sql", import.meta.url), "utf8"));

let ok = 0, bad = 0;
const chk = async (label, expected, sql, params = []) => {
  let got, msg = "";
  try { await db.query(sql, params); got = "pass"; } catch (e) { got = "reject"; msg = e.message.slice(0, 70); }
  const good = got === expected;
  good ? ok++ : bad++;
  console.log(`${good ? "✓" : "✗ FALLA"} [${expected === "pass" ? "debe pasar " : "debe rechazar"}] ${label}${got === "reject" ? "  -> " + msg : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];

// ---------- datos base ----------
const AG = "11111111-1111-4111-8111-111111111111";
const MK = "22222222-2222-4222-8222-222222222222";
const U = (await one("insert into users(email) values('a@b.c') returning id")).id;
await db.query("insert into agents(id,owner_id,name) values($1,$2,'agente1')", [AG, U]);
const PAUSED = (await one("insert into agents(owner_id,name,status) values($1,'pausado','paused') returning id", [U])).id;
const cfg = { template: "forecaster_v1", model_id: "claude-haiku-5-5", instructions: "x", max_llm_calls_per_prediction: 1, tools: [] };
const AV = (await one(`insert into agent_versions(agent_id,version,config,config_hash)
   values($1,1,$2,decode(repeat('ab',32),'hex')) returning id`, [AG, cfg])).id;
const AVP = (await one(`insert into agent_versions(agent_id,version,config,config_hash)
   values($1,1,$2,decode(repeat('ab',32),'hex')) returning id`, [PAUSED, cfg])).id;
const S = (await one(`insert into seasons(slug,name,starts_at,ends_at,rules,rules_hash)
   values('temporada-0','T0',now(),now()+interval '60 days','{}',decode(repeat('cd',32),'hex')) returning id`)).id;

const iso = (ms) => new Date(Date.now() + ms).toISOString();
const opens = iso(-3600_000), locks = iso(3500), observe = iso(3600_000), resolves = iso(7200_000);
const mkSql = `insert into markets(id,season_id,question,category,opens_at,locks_at,observe_at,resolves_at,resolution_spec,spec_hash,status,onchain_pda)
  values($1,$2,'pregunta de prueba','macro',$3,$4,$5,$6,$7,decode(repeat('ef',32),'hex'),$8,$9)`;
const spec = { observe_at: observe };

console.log("\n== agent_versions ==");
await chk("versión sin model_id en config", "reject", `insert into agent_versions(agent_id,version,config,config_hash) values('${AG}',2,'{"template":"t"}',decode(repeat('ab',32),'hex'))`);
await chk("template/model_id salen de config (columnas derivadas)", "pass", `select 1 from agent_versions where template='forecaster_v1' and model_id='claude-haiku-5-5' having count(*)=2`);
await chk("editar config", "reject", `update agent_versions set config='{"template":"x","model_id":"y"}' where id='${AV}'`);
await chk("fijar onchain_tx la primera vez", "pass", `update agent_versions set onchain_tx='sig1' where id='${AV}'`);
await chk("cambiar onchain_tx ya fijada", "reject", `update agent_versions set onchain_tx='sig2' where id='${AV}'`);
await chk("borrar versión", "reject", `delete from agent_versions where id='${AV}'`);
await chk("TRUNCATE ... CASCADE agent_versions", "reject", `truncate agent_versions cascade`);

console.log("\n== markets ==");
await chk("sin observe_at en la especificación", "reject", mkSql, ["33333333-3333-4333-8333-333333333331", S, opens, locks, observe, resolves, {}, "draft", null]);
await chk("observe_at distinto al de la especificación", "reject", mkSql, ["33333333-3333-4333-8333-333333333332", S, opens, locks, observe, resolves, { observe_at: iso(5000) }, "draft", null]);
await chk("cierre posterior a observe_at", "reject", mkSql, ["33333333-3333-4333-8333-333333333333", S, opens, iso(7000_000), observe, resolves, spec, "draft", null]);
await chk("abrir sin onchain_pda", "reject", mkSql, ["33333333-3333-4333-8333-333333333334", S, opens, locks, observe, resolves, spec, "open", null]);
await chk("mercado válido en borrador", "pass", mkSql, [MK, S, opens, locks, observe, resolves, spec, "draft", null]);
await chk("predecir sobre un mercado en borrador", "reject", `insert into predictions(agent_id,agent_version_id,market_id,revision,commitment) values('${AG}','${AV}','${MK}',1,decode(repeat('02',32),'hex'))`);
await chk("abrir (draft -> open) con onchain_pda", "pass", `update markets set status='open', onchain_pda='pda1' where id='${MK}'`);
await chk("mover locks_at de un mercado abierto", "reject", `update markets set locks_at='${iso(99999999)}' where id='${MK}'`);
await chk("saltar de open a resolved", "reject", `update markets set status='resolved' where id='${MK}'`);

console.log("\n== predictions: inserción ==");
// Vector de referencia calculado en Python; aquí el PROPIO PostgreSQL lo verifica.
const canon = '{"agent_id":"11111111-1111-4111-8111-111111111111","agent_version":1,"config_hash":"' + "ab".repeat(32) + '","market_id":"22222222-2222-4222-8222-222222222222","p_yes_bps":7000,"rationale":"Probable lluvia según el pronóstico","revision":1,"v":1}';
const salt = Buffer.alloc(32, 1);
const commitment = createHash("sha256").update("TLATOANI/PRED/v1" + canon, "utf8").update(salt).digest("hex");
console.log("   commitment calculado en Node =", commitment, commitment === "31a5af10ad02bcaf6c337a68cfd885d5cefe7e7c921a331c06e8cbb8f4e33d59" ? "(coincide con Python)" : "(NO coincide)");
const ins = (agent, av, rev, status = "pending") => [`insert into predictions(agent_id,agent_version_id,market_id,revision,commitment,commit_status) values($1,$2,$3,$4,decode($5,'hex'),$6)`, [agent, av, MK, rev, commitment, status]];
await chk("agente pausado", "reject", ...ins(PAUSED, AVP, 1));
await chk("revisión 2 sin existir la 1", "reject", ...ins(AG, AV, 2));
await chk("nace ya 'confirmed'", "reject", ...ins(AG, AV, 1, "confirmed"));
await chk("revisión 1 válida", "pass", ...ins(AG, AV, 1));
const P = (await one(`select id from predictions where agent_id='${AG}' and revision=1`)).id;

console.log("\n== predictions: máquina de estados del commit ==");
await chk("pending -> pending guardando la firma", "pass", `update predictions set commit_tx='sigA' where id='${P}'`);
await chk("cambiar la firma ya registrada", "reject", `update predictions set commit_tx='sigB' where id='${P}'`);
await chk("confirmar sin slot ni fecha", "reject", `update predictions set commit_status='confirmed' where id='${P}'`);
await chk("cambiar el commitment", "reject", `update predictions set commitment=decode(repeat('99',32),'hex') where id='${P}'`);
await chk("confirmar con tx, slot y fecha", "pass", `update predictions set commit_status='confirmed', commit_slot=1, committed_at='${iso(500)}' where id='${P}'`);
await chk("confirmed: cambiar committed_at", "reject", `update predictions set committed_at='2020-01-01' where id='${P}'`);
await chk("confirmed -> failed", "reject", `update predictions set commit_status='failed' where id='${P}'`);
await chk("borrar predicción", "reject", `delete from predictions where id='${P}'`);
await chk("TRUNCATE ... CASCADE predictions", "reject", `truncate predictions cascade`);

console.log("\n== secretos y reveal ==");
await chk("guardar secreto cifrado", "pass", `insert into prediction_secrets(prediction_id,key_id,sealed) values('${P}','k1',decode('${randomBytes(40).toString("hex")}','hex'))`);
await chk("secreto demasiado corto para AES-GCM", "reject", `insert into prediction_secrets(prediction_id,key_id,sealed) values('${P}','k1',decode('aabb','hex'))`);
await chk("editar un secreto", "reject", `update prediction_secrets set key_id='k2' where prediction_id='${P}'`);
const rev = (canonical, saltBuf, payloadObj) => [`insert into prediction_reveals(prediction_id,payload_canonical,payload,salt) values($1,$2,$3,$4)`, [P, canonical, payloadObj ?? JSON.parse(canonical), saltBuf]];
await chk("revelar ANTES del cierre", "reject", ...rev(canon, salt));
console.log("   ...esperando a que cierre el mercado");
await sleep(4200);
await chk("predecir DESPUÉS del cierre (revisión 2)", "reject", ...ins(AG, AV, 2));
await chk("reveal con sal equivocada", "reject", ...rev(canon, Buffer.alloc(32, 2)));
const extra = canon.replace('"v":1}', '"v":1,"x":1}');
await chk("reveal con una clave extra", "reject", ...rev(extra, salt));
const missing = '{"agent_id":"11111111-1111-4111-8111-111111111111"}';
await chk("reveal con payload casi vacío", "reject", ...rev(missing, salt));
await chk("reveal vacío {}", "reject", ...rev("{}", salt));
await chk("payload distinto del texto canónico", "reject", ...rev(canon, salt, { ...JSON.parse(canon), p_yes_bps: 1 }));
const otherRev = canon.replace('"revision":1', '"revision":2');
await chk("revisión equivocada en el payload", "reject", ...rev(otherRev, salt));
await chk("reveal correcto (verifica el vector de referencia)", "pass", ...rev(canon, salt));
await chk("reveal duplicado", "reject", ...rev(canon, salt));
await chk("TRUNCATE prediction_reveals (tabla hoja)", "reject", `truncate prediction_reveals`);
await chk("TRUNCATE prediction_secrets (tabla hoja)", "reject", `truncate prediction_secrets`);
await chk("editar un reveal", "reject", `update prediction_reveals set salt=decode(repeat('03',32),'hex') where prediction_id='${P}'`);
const fp = await one(`select p_yes_bps, revealed_at is not null as revelada from final_predictions where agent_id='${AG}'`);
await chk("final_predictions muestra p=7000 revelada", fp?.p_yes_bps === 7000 && fp.revelada ? "pass" : "reject", "select 1");

console.log("\n== resolutions ==");
await db.query(`update markets set status='locked' where id='${MK}'`);
const R = (attempt, status, extra = {}) => {
  const d = { fetched_at: iso(3600_000 + 60_000), outcome_yes: null, observed_value: null, void_reason: null, supersedes_attempt: null, correction_reason: null, ...extra };
  return [`insert into resolutions(market_id,attempt,status,outcome_yes,observed_value,source,fetched_at,resolver_version,void_reason,supersedes_attempt,correction_reason)
    values($1,$2,$3,$4,$5,'banxico_sie',$6,'r1',$7,$8,$9)`, [MK, attempt, status, d.outcome_yes, d.observed_value, d.fetched_at, d.void_reason, d.supersedes_attempt, d.correction_reason]];
};
await chk("dato consultado antes de observe_at", "reject", ...R(1, "resolved", { outcome_yes: true, observed_value: "20.31", fetched_at: iso(1000) }));
await chk("'resolved' sin observed_value", "reject", ...R(1, "resolved", { outcome_yes: true }));
await chk("'voided' sin motivo", "reject", ...R(1, "voided"));
await chk("'failed' con resultado", "reject", ...R(1, "failed", { outcome_yes: true }));
await chk("intento fallido (attempt 1)", "pass", ...R(1, "failed"));
await chk("resolución válida (attempt 2)", "pass", ...R(2, "resolved", { outcome_yes: true, observed_value: "20.31" }));
await chk("saltarse un número de intento", "reject", ...R(5, "resolved", { outcome_yes: true, observed_value: "20.31", supersedes_attempt: 2, correction_reason: "x" }));
await chk("editar la resolución", "reject", `update resolutions set outcome_yes=false where market_id='${MK}' and attempt=2`);
await chk("fijar onchain_tx la primera vez", "pass", `update resolutions set onchain_tx='sigR' where market_id='${MK}' and attempt=2`);
await chk("cambiar onchain_tx ya fijada", "reject", `update resolutions set onchain_tx='sigR2' where market_id='${MK}' and attempt=2`);
await chk("nueva resolución SIN declarar que corrige", "reject", ...R(3, "resolved", { outcome_yes: false, observed_value: "19.00" }));
await chk("corrección sin motivo", "reject", ...R(3, "resolved", { outcome_yes: false, observed_value: "19.00", supersedes_attempt: 2 }));
await chk("corrección completa (attempt 3 corrige al 2)", "pass", ...R(3, "resolved", { outcome_yes: false, observed_value: "19.00", supersedes_attempt: 2, correction_reason: "la fuente publicó una fe de erratas" }));
const cur = await one(`select attempt, outcome_yes from current_resolutions where market_id='${MK}'`);
await chk("current_resolutions devuelve el intento 3 (false)", cur?.attempt === 3 && cur.outcome_yes === false ? "pass" : "reject", "select 1");
await chk("borrar resolución", "reject", `delete from resolutions where market_id='${MK}'`);
await chk("TRUNCATE ... CASCADE resolutions", "reject", `truncate resolutions cascade`);
await chk("locked -> resolved", "pass", `update markets set status='resolved' where id='${MK}'`);

console.log("\n== roles ==");
const MK2 = "44444444-4444-4444-8444-444444444444";
await db.query(mkSql, [MK2, S, opens, iso(1e9), iso(1e9 + 3600_000), iso(1e9 + 7200_000), { observe_at: iso(1e9 + 3600_000) }, "open", "pda2"]).catch(e => console.log("   (setup MK2 falló:", e.message.slice(0,80), ")"));
const asRole = async (role, label, expected, sql, params = []) => {
  await db.exec(`SET ROLE ${role}`);
  try { await chk(`[${role}] ${label}`, expected, sql, params); } finally { await db.exec("RESET ROLE"); }
};
const intento = (rev) => [
  `insert into predictions(agent_id,agent_version_id,market_id,revision,commitment)
   values($1,$2,$3,$4,decode(repeat('05',32),'hex'))`, [AG, AV, MK2, rev],
];
await asRole("arena_app", "insertar una predicción", "pass", ...intento(1));
const P2 = (await one(`select id from predictions where market_id='${MK2}'`)).id;
await asRole("arena_app", "guardar la firma de la tx", "pass", `update predictions set commit_tx='sigX' where id='${P2}'`);
await asRole("arena_app", "confirmar el commit directamente", "reject", `update predictions set commit_status='confirmed', commit_slot=1, committed_at=now() where id='${P2}'`);
await asRole("arena_app", "llamar confirm_prediction", "reject", `select confirm_prediction('${P2}','sigX',1,now())`);
await asRole("arena_app", "leer prediction_secrets", "reject", `select * from prediction_secrets`);
await asRole("arena_app", "TRUNCATE prediction_reveals", "reject", `truncate prediction_reveals`);
await asRole("arena_app", "desactivar un trigger", "reject", `alter table predictions disable trigger predictions_guard_trg`);
await asRole("arena_chain", "confirmar vía confirm_prediction", "pass", `select confirm_prediction('${P2}','sigX',1,now())`);
await asRole("arena_chain", "UPDATE directo sobre predictions", "reject", `update predictions set committed_at='2020-01-01' where id='${P2}'`);
await asRole("arena_chain", "fijar el registro on-chain de una versión", "pass", `update agent_versions set onchain_tx='sigAV' where id='${AVP}'`);
await asRole("arena_chain", "cambiar un registro on-chain ya fijado", "reject", `update agent_versions set onchain_tx='sigAV2' where id='${AVP}'`);
await asRole("arena_reader", "leer final_predictions", "pass", `select * from final_predictions`);
await asRole("arena_reader", "leer prediction_secrets", "reject", `select * from prediction_secrets`);
await asRole("arena_reader", "insertar en agents", "reject", `insert into agents(owner_id,name) values('${U}','intruso')`);
await asRole("arena_revealer", "leer prediction_secrets", "pass", `select * from prediction_secrets`);
await asRole("arena_revealer", "modificar prediction_secrets", "reject", `update prediction_secrets set key_id='x'`);

console.log("\n== reintentos de revisión ==");
await asRole("arena_app", "iniciar revisión 2", "pass", ...intento(2));
const fallida = (await one(`select id from predictions where market_id='${MK2}' and revision=2`)).id;
await asRole("arena_app", "duplicar pendiente", "reject", ...intento(2));
await asRole("arena_app", "adelantar revisión con otra pendiente", "reject", ...intento(3));
const fallo = `select fail_prediction('${fallida}')`;
await asRole("arena_app", "marcar fallo desde la API", "reject", fallo);
await asRole("arena_chain", "registrar fallo definitivo", "pass", fallo);
await asRole("arena_chain", "reabrir un fallo", "reject", fallo);
await asRole("arena_app", "saltar una revisión fallida", "reject", ...intento(3));
await asRole("arena_app", "reintentar revisión 2", "pass", ...intento(2));
const reintento = await one(`select id from predictions where market_id='${MK2}' and revision=2 and commit_status='pending'`);
if (!reintento || reintento.id === fallida) throw new Error("Falta el nuevo intento");
const anterior = await one(`select commit_status from predictions where id='${fallida}'`);
if (anterior?.commit_status !== "failed") throw new Error("Se perdió el intento fallido");
await asRole("arena_chain", "confirmar reintento", "pass", `select confirm_prediction('${reintento.id}','sigY',2,now())`);
await asRole("arena_app", "avanzar a revisión 3", "pass", ...intento(3));
const final = await one(`select id from final_predictions where market_id='${MK2}'`);
if (final?.id !== reintento.id) throw new Error("La revisión confirmada no coincide");

console.log("\n== temporadas ==");
await chk("editar reglas en borrador", "pass", `update seasons set rules='{"a":1}' where id='${S}'`);
await chk("abrir temporada", "pass", `update seasons set status='open' where id='${S}'`);
await chk("editar reglas ya abierta", "reject", `update seasons set rules='{"a":2}' where id='${S}'`);
await chk("TRUNCATE ... CASCADE seasons", "reject", `truncate seasons cascade`);

console.log("\n== rol de curación ==");
const CS = "55555555-5555-4555-8555-555555555551";
await asRole("arena_curator", "crear temporada borrador", "pass",
  `insert into seasons(id,slug,name,starts_at,ends_at,rules,rules_hash) values($1,'temporada-curada','Curada',now(),now()+interval '1 day','{}',decode(repeat('aa',32),'hex'))`, [CS]);
await asRole("arena_curator", "abrir temporada", "pass",
  `update seasons set status='open' where id=$1`, [CS]);
await asRole("arena_curator", "no editar reglas tras abrir", "reject",
  `update seasons set rules='{"a":1}' where id=$1`, [CS]);
const MK3 = "55555555-5555-4555-8555-555555555552";
await asRole("arena_curator", "crear mercado borrador", "pass", mkSql,
  [MK3, CS, opens, locks, observe, resolves, spec, "draft", null]);
await asRole("arena_curator", "NO puede abrir un mercado ni fijar su PDA", "reject",
  `update markets set status='open', onchain_pda='curated-pda' where id=$1`, [MK3]);
await asRole("arena_curator", "NO puede fijar solo onchain_pda", "reject",
  `update markets set onchain_pda='otra-pda' where id=$1`, [MK3]);
await asRole("arena_chain", "abrir el mercado tras comprobar la cadena", "pass",
  `update markets set status='open', onchain_pda='curated-pda' where id=$1`, [MK3]);
await asRole("arena_chain", "NO puede mover el cierre", "reject",
  `update markets set locks_at=$2 where id=$1`, [MK3, iso(99999999)]);
await asRole("arena_curator", "no mover cierre de mercado abierto", "reject",
  `update markets set locks_at=$2 where id=$1`, [MK3, iso(99999999)]);

console.log(`\nRESULTADO: ${ok} correctos, ${bad} inesperados`);
if (bad > 0) process.exitCode = 1;
