# Correcciones al esquema SQL: de v0.1 a v0.2

**Estado:** especificación integrada en el repositorio; la ejecución local de sus pruebas se reporta por separado.
**Base:** la auditoría inicial del proyecto y las decisiones de corrección descritas aquí.
**Archivos que acompañan este documento:**

- `arena_schema_v0.2.sql`: el esquema completo con todas las correcciones.
- `schema_v0.2.test.mjs`: pruebas del esquema ejecutadas con PGlite.

**Pruebas:** el script `schema_v0.2.test.mjs` carga el esquema en PGlite (PostgreSQL compilado a WASM). La ejecución local integrada terminó con 89 casos correctos y 0 inesperados. Las limitaciones están en el §8.

---

## 1. Resumen de decisiones

| # | Tema | Qué proponía el plan | Mi decisión |
|---|---|---|---|
| 1 | Secretos en claro (auditoría #1) | Posponer hasta decidir el modelo de claves | **Adopto ya:** tablas separadas, secreto cifrado y roles |
| 2 | Estado del commit (plan §1) | Guard con transiciones | **Adopto con cambios:** permite guardar la firma en `pending`, estados terminales claros |
| 3 | Resoluciones (plan §2) | Append-only con `is_final` | **Cambio el modelo:** sin `is_final`, correcciones explícitas |
| 4 | Payload coherente (plan §3) | Trigger al insertar, sin verificar el hash | **Muevo la validación al reveal y verifico el commitment en SQL** |
| 5 | `observe_at` en SQL (plan §4) | `CHECK` sobre el JSON | **Adopto con cambios:** columna real `NOT NULL` |
| 6 | Esquemas de fila y DTO (plan §5) | Crear `database.ts` y `dto.ts` | **Pospongo**; resuelvo la divergencia con columnas derivadas |
| 7 | Pruebas (plan §6) | Escribirlas al implementar | **Adopto; ya están escritas y pasan** |
| 8 | Mercados, temporadas, `onchain_*`, `TRUNCATE`, roles | No contemplados | **Añado** (hallazgos nuevos, §3.7 y §3.8) |

## 2. Principios que guían los cambios

1. **Lo secreto no vive junto a lo público.** Ningún dato que revele una predicción antes del cierre queda en claro en una tabla de lectura general.
2. **Se protegen las transiciones, no solo los estados.** No basta con que `confirmed` sea válido; hay que impedir *cómo* se llega a él y que se salga de él.
3. **En SQL, `NULL` no es falso.** Un `CHECK` cuyo resultado es `NULL` **pasa**, y un `IF` cuya condición es `NULL` **no entra**. Por eso uso `IS DISTINCT FROM`, `NOT NULL` y comprobaciones de presencia de claves.
4. **Un trigger no protege contra el dueño de la tabla.** Quien puede ejecutar `ALTER TABLE ... DISABLE TRIGGER` lo desactiva. La aplicación no debe conectarse como dueño.
5. **Si la base de datos puede verificar algo, que lo verifique.** En particular, el hash del commitment.

---

## 3. Cambios, uno por uno

### 3.1 Secretos fuera de `predictions` (auditoría #1)

**Qué decía el plan:** posponer el cifrado hasta decidir el modelo de claves y el flujo de reveal.

**Qué hago:** `predictions` pasa a guardar solo metadatos y el compromiso. Desaparecen de ella `p_yes_bps`, `payload`, `salt` y `revealed_at`. Los secretos van a dos tablas:

- `prediction_secrets`: payload y sal **cifrados** (AES-256-GCM, en la aplicación). La clave no vive en la base de datos; `key_id` permite rotarla.
- `prediction_reveals`: solo existe **después del cierre**. Guarda el payload en claro, la sal y `p_yes_bps` como columna derivada del payload.

**Por qué:**

- El plan dejaba intacta la columna `p_yes_bps`, que revela la predicción directamente aunque se cifre la sal. El plan incluso la declaraba inmutable, o sea que la protegía donde estaba.
- Posponer esta decisión obliga a reescribir después los triggers de los puntos 2 y 3, que dependen de qué columnas existen. Mejor decidirlo primero.
- `p_yes_bps` como columna generada evita que la columna y el payload puedan discrepar.

```sql
CREATE TABLE prediction_secrets (
  prediction_id uuid PRIMARY KEY REFERENCES predictions(id),
  key_id        text NOT NULL,
  sealed        bytea NOT NULL CHECK (octet_length(sealed) >= 29),
  created_at    timestamptz NOT NULL DEFAULT now()
);
```

```sql
CREATE TABLE prediction_reveals (
  prediction_id     uuid PRIMARY KEY REFERENCES predictions(id),
  payload_canonical text  NOT NULL,
  payload           jsonb NOT NULL,
  salt              bytea NOT NULL CHECK (octet_length(salt) = 32),
  p_yes_bps         smallint GENERATED ALWAYS AS ((payload->>'p_yes_bps')::smallint) STORED
                    NOT NULL CHECK (p_yes_bps BETWEEN 1 AND 9999),
  revealed_at       timestamptz NOT NULL DEFAULT now()
);
```

**Qué NO protege esto:** a un operador con acceso a la clave de cifrado. En la Fase 1 la plataforma firma por los agentes, así que sigue siendo parte de lo que hay que confiar. Esta medida cubre filtraciones, copias de seguridad, soporte y accesos indebidos a la base de datos. Debe quedar escrito en `docs/threat-model.md`.

**Qué se guarda cifrado (aplicación):** el par `{payload_canonical, salt}`. El `payload_canonical` es **exactamente** la cadena que produce `canonicalize(payload)` en TypeScript, porque son los bytes que se hashearon.

---

### 3.2 Máquina de estados del commit (plan §1)

**Qué decía el plan:** reemplazar `predictions_guard()` para impedir cambios tras confirmar.

**Qué resultado dio en la prueba:** bloquea bien lo importante (cambiar `committed_at`, pasar de `confirmed` a `failed`, revelar antes del cierre), **pero** rechaza `pending → pending`, así que no se puede guardar la firma de la transacción cuando se envía, solo al confirmar. Y exige que un commit fallido no tenga firma, cuando para auditoría conviene conservarla.

**Qué hago:**

```
pending ──(fijar la firma, una sola vez)──> pending
pending ──(tx + slot + fecha)─────────────> confirmed   (terminal)
pending ───────────────────────────────────> failed      (terminal, puede conservar la firma)
```

Además, al **insertar** se comprueba: agente activo, versión vigente del agente, mercado abierto y dentro de plazo, revisión consecutiva y commit todavía pendiente. Esto cubre el punto de la auditoría sobre revisiones nuevas posteriores al cierre.

```sql
CREATE TABLE predictions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id         uuid NOT NULL REFERENCES agents(id),
  agent_version_id uuid NOT NULL REFERENCES agent_versions(id),
  market_id        uuid NOT NULL REFERENCES markets(id),
  revision         integer NOT NULL CHECK (revision >= 1),
  commitment       bytea NOT NULL CHECK (octet_length(commitment) = 32),
  commit_status    commit_status NOT NULL DEFAULT 'pending',
  commit_tx        text,            -- firma de la tx; puede guardarse al enviarla
  commit_slot      bigint,
  committed_at     timestamptz,     -- block time de Solana
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, market_id, revision),
  CHECK (commit_status <> 'confirmed'
         OR (commit_tx IS NOT NULL AND commit_slot IS NOT NULL AND committed_at IS NOT NULL)),
  CHECK (commit_status = 'confirmed' OR (commit_slot IS NULL AND committed_at IS NULL))
);
```

```sql
CREATE FUNCTION predictions_before_insert() RETURNS trigger AS $$
DECLARE
  a  agents%ROWTYPE;
  av agent_versions%ROWTYPE;
  m  markets%ROWTYPE;
  prev integer;
BEGIN
  SELECT * INTO STRICT a  FROM agents         WHERE id = NEW.agent_id;
  SELECT * INTO STRICT av FROM agent_versions WHERE id = NEW.agent_version_id;
  SELECT * INTO STRICT m  FROM markets        WHERE id = NEW.market_id;

  IF a.status <> 'active' THEN
    RAISE EXCEPTION 'el agente no está activo';
  END IF;
  IF av.agent_id <> NEW.agent_id OR av.version <> a.current_version THEN
    RAISE EXCEPTION 'la versión no es la vigente de este agente';
  END IF;
  IF m.status <> 'open' OR now() < m.opens_at OR now() >= m.locks_at THEN
    RAISE EXCEPTION 'el mercado no admite predicciones en este momento';
  END IF;
  IF NEW.commit_status <> 'pending' THEN
    RAISE EXCEPTION 'una predicción nace con commit pendiente';
  END IF;

  SELECT COALESCE(max(revision), 0) INTO prev
  FROM predictions WHERE agent_id = NEW.agent_id AND market_id = NEW.market_id;
  IF NEW.revision <> prev + 1 THEN
    RAISE EXCEPTION 'la revisión debe ser consecutiva (esperada %)', prev + 1;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
```

```sql
CREATE FUNCTION predictions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'predictions es append-only';
  END IF;

  IF (to_jsonb(NEW) - 'commit_status' - 'commit_tx' - 'commit_slot' - 'committed_at')
     IS DISTINCT FROM
     (to_jsonb(OLD) - 'commit_status' - 'commit_tx' - 'commit_slot' - 'committed_at') THEN
    RAISE EXCEPTION 'el contenido de una predicción es inmutable';
  END IF;

  IF OLD.commit_status <> 'pending' THEN
    IF NEW.commit_status IS DISTINCT FROM OLD.commit_status
       OR NEW.commit_tx IS DISTINCT FROM OLD.commit_tx
       OR NEW.commit_slot IS DISTINCT FROM OLD.commit_slot
       OR NEW.committed_at IS DISTINCT FROM OLD.committed_at THEN
      RAISE EXCEPTION 'los datos de confirmación son inmutables';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.commit_tx IS NOT NULL AND NEW.commit_tx IS DISTINCT FROM OLD.commit_tx THEN
    RAISE EXCEPTION 'la firma de la transacción ya fue registrada';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
```

**Por qué `to_jsonb(NEW) - columnas`:** comparar la fila completa menos las columnas que sí pueden cambiar protege automáticamente cualquier columna futura. Con la lista manual del plan, una columna nueva quedaba sin proteger por omisión.

**Quién escribe `committed_at`:** ver §3.8. No debe escribirlo el cliente; la base de datos no puede verificar la cadena, así que lo hace un servicio verificador mediante una función con permisos restringidos.

---

### 3.3 Reveal verificado por PostgreSQL (plan §3)

**Qué decía el plan:** un trigger al insertar la predicción que compara el payload con las columnas, y una nota: *"no se debe afirmar que SQL verifica el commitment"*.

**Qué resultado dio en la prueba:** un payload vacío `{}` **pasa** el trigger. Al comparar `payload->>'agent_id' <> valor` con una clave ausente el resultado es `NULL`, y `IF NULL` no lanza el error. El `CHECK` de la v0.1 (que escribí yo) tenía el mismo defecto.

**Qué hago:**

1. La validación se hace **al revelar**, que es cuando existe el payload en claro (al insertar la predicción ya no hay payload).
2. Se exigen exactamente las 8 claves esperadas y se compara con `IS DISTINCT FROM`.
3. **PostgreSQL recalcula el commitment.** Es posible porque se guarda `payload_canonical` (los bytes exactos que se hashearon) y PostgreSQL trae `sha256()`. La nota del plan tenía razón para el JSON como `jsonb` (que reordena claves y normaliza espacios), pero con el texto canónico guardado sí se puede verificar. Lo comprobé con el vector de referencia compartido: el mismo hash que calculan Python, TypeScript y ahora PostgreSQL (`31a5af10…e33d59`).
4. No se puede revelar antes de `locks_at`, y solo un commit `confirmed`.

```sql
CREATE FUNCTION prediction_reveals_validate() RETURNS trigger AS $$
DECLARE
  p  predictions%ROWTYPE;
  m  markets%ROWTYPE;
  av agent_versions%ROWTYPE;
BEGIN
  SELECT * INTO STRICT p  FROM predictions    WHERE id = NEW.prediction_id;
  SELECT * INTO STRICT m  FROM markets        WHERE id = p.market_id;
  SELECT * INTO STRICT av FROM agent_versions WHERE id = p.agent_version_id;

  IF p.commit_status <> 'confirmed' THEN
    RAISE EXCEPTION 'solo se puede revelar un commit confirmado';
  END IF;
  IF now() < m.locks_at THEN
    RAISE EXCEPTION 'no se puede revelar antes del cierre del mercado';
  END IF;
  IF NEW.payload IS DISTINCT FROM NEW.payload_canonical::jsonb THEN
    RAISE EXCEPTION 'payload y payload_canonical no coinciden';
  END IF;
  IF NOT (NEW.payload ?& ARRAY['v','agent_id','market_id','revision','p_yes_bps',
                               'agent_version','config_hash','rationale'])
     OR (SELECT count(*) FROM jsonb_object_keys(NEW.payload)) <> 8 THEN
    RAISE EXCEPTION 'el payload debe tener exactamente las 8 claves esperadas';
  END IF;
  IF NEW.payload->>'v'             IS DISTINCT FROM '1'
  OR NEW.payload->>'agent_id'      IS DISTINCT FROM p.agent_id::text
  OR NEW.payload->>'market_id'     IS DISTINCT FROM p.market_id::text
  OR NEW.payload->>'revision'      IS DISTINCT FROM p.revision::text
  OR NEW.payload->>'agent_version' IS DISTINCT FROM av.version::text
  OR NEW.payload->>'config_hash'   IS DISTINCT FROM encode(av.config_hash, 'hex') THEN
    RAISE EXCEPTION 'el payload no coincide con la predicción comprometida';
  END IF;
  IF sha256(convert_to('TLATOANI/PRED/v1' || NEW.payload_canonical, 'UTF8') || NEW.salt)
     IS DISTINCT FROM p.commitment THEN
    RAISE EXCEPTION 'el hash del payload revelado no coincide con el commitment';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
```

La vista de predicciones vigentes primero elige la última revisión confirmada **antes del cierre** y después le une el reveal. Si se hiciera al revés, una revisión nueva aún sin revelar haría que la vista cayera en una revisión anterior.

```sql
CREATE VIEW final_predictions AS
SELECT fp.*, r.p_yes_bps, r.revealed_at
FROM (
  SELECT DISTINCT ON (p.agent_id, p.market_id) p.*
  FROM predictions p
  JOIN markets m ON m.id = p.market_id
  WHERE p.commit_status = 'confirmed'
    AND p.committed_at < m.locks_at
  ORDER BY p.agent_id, p.market_id, p.revision DESC
) fp
LEFT JOIN prediction_reveals r ON r.prediction_id = fp.id;
```

---

### 3.4 Resoluciones: finalidad derivada y correcciones (plan §2)

**Qué decía el plan:** impedir `UPDATE` y `DELETE`, y conservar el índice único de "una sola final".

**Qué resultado dio en la prueba:** el segundo intento marcado como final se rechaza (índice único) y el primero no se puede editar (trigger). **No existe forma de corregir un resultado erróneo.** El propio plan lo admite en una nota, pero como está escrito es un callejón sin salida. Además, el trigger bloquea también rellenar `onchain_tx`, que solo se conoce después de registrar el resultado en la cadena.

**Qué hago:**

- Elimino `is_final`. **La resolución vigente es el último intento válido** (`resolved` o `voided`); los anteriores quedan como historial.
- Una corrección es un intento nuevo que declara qué intento corrige (`supersedes_attempt`) y por qué (`correction_reason`), ambos obligatorios y juntos.
- `onchain_tx` puede fijarse **una sola vez**.
- Se añaden los `CHECK` que zod ya tenía y SQL no: `resolved` exige `observed_value`, `voided` exige `void_reason`, `failed` no puede corregir nada.
- El dato debe haberse consultado **después** de `observe_at`.
- `prediction_scores` guarda `resolution_id`, para saber qué puntuaciones recalcular si hay una corrección.

```sql
CREATE TABLE resolutions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  market_id          uuid NOT NULL REFERENCES markets(id),
  attempt            integer NOT NULL CHECK (attempt >= 1),
  status             resolution_status NOT NULL,
  outcome_yes        boolean,
  observed_value     numeric,
  source             text NOT NULL,
  source_url         text,
  fetched_at         timestamptz NOT NULL,
  raw_payload        jsonb,
  raw_payload_sha256 bytea CHECK (raw_payload_sha256 IS NULL OR octet_length(raw_payload_sha256) = 32),
  resolver_version   text NOT NULL,
  void_reason        text,
  supersedes_attempt integer,
  correction_reason  text,
  onchain_tx         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (market_id, attempt),
  CHECK ((status = 'resolved') = (outcome_yes IS NOT NULL)),
  CHECK (status <> 'resolved' OR observed_value IS NOT NULL),
  CHECK (status <> 'voided' OR void_reason IS NOT NULL),
  CHECK (status <> 'failed' OR supersedes_attempt IS NULL),
  CHECK ((supersedes_attempt IS NULL) = (correction_reason IS NULL)),
  CHECK (supersedes_attempt IS NULL OR supersedes_attempt < attempt)
);
```

```sql
CREATE FUNCTION resolutions_before_insert() RETURNS trigger AS $$
DECLARE
  m          markets%ROWTYPE;
  prev       integer;
  prev_valid integer;
BEGIN
  SELECT * INTO STRICT m FROM markets WHERE id = NEW.market_id;

  IF NEW.fetched_at < m.observe_at THEN
    RAISE EXCEPTION 'el dato se consultó antes del momento observado';
  END IF;

  SELECT COALESCE(max(attempt), 0) INTO prev FROM resolutions WHERE market_id = NEW.market_id;
  IF NEW.attempt <> prev + 1 THEN
    RAISE EXCEPTION 'el intento debe ser consecutivo (esperado %)', prev + 1;
  END IF;

  SELECT max(attempt) INTO prev_valid
  FROM resolutions WHERE market_id = NEW.market_id AND status IN ('resolved', 'voided');

  IF NEW.status IN ('resolved', 'voided') THEN
    IF prev_valid IS NOT NULL AND NEW.supersedes_attempt IS DISTINCT FROM prev_valid THEN
      RAISE EXCEPTION 'una nueva resolución debe declarar que corrige el intento vigente (%)', prev_valid;
    END IF;
    IF prev_valid IS NULL AND NEW.supersedes_attempt IS NOT NULL THEN
      RAISE EXCEPTION 'no hay ninguna resolución que corregir';
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
```

```sql
CREATE VIEW current_resolutions AS
SELECT DISTINCT ON (market_id) *
FROM resolutions
WHERE status IN ('resolved', 'voided')
ORDER BY market_id, attempt DESC;
```

---

### 3.5 Mercados: `observe_at` como columna real (plan §4)

**Qué decía el plan:** reemplazar el `CHECK` por uno que lea `resolution_spec->>'observe_at'`.

**Qué resultado dio en la prueba:** rechaza `locks_at` posterior a `observe_at`, pero un mercado **sin** `observe_at` en la especificación pasa: el resultado es `NULL` y los `CHECK` aceptan `NULL`.

**Qué hago:** `observe_at` pasa a ser una columna `NOT NULL`, el `CHECK` de orden trabaja sobre columnas, y un segundo `CHECK` obliga a que coincida con la especificación (con `IS NOT DISTINCT FROM`, que sí falla si falta). También se exige que un mercado no abra sin `onchain_pda`, porque la cadena debe conocer su cierre.

```sql
CREATE TABLE markets (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id       uuid NOT NULL REFERENCES seasons(id),
  question        text NOT NULL,
  description     text,
  category        text NOT NULL,
  template        text,
  template_params jsonb,
  opens_at        timestamptz NOT NULL,
  locks_at        timestamptz NOT NULL,
  observe_at      timestamptz NOT NULL,
  resolves_at     timestamptz NOT NULL,
  resolution_spec jsonb NOT NULL,
  spec_hash       bytea NOT NULL CHECK (octet_length(spec_hash) = 32),
  status          market_status NOT NULL DEFAULT 'draft',
  onchain_pda     text UNIQUE,
  onchain_tx      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (opens_at < locks_at AND locks_at <= observe_at AND observe_at <= resolves_at),
  CHECK (observe_at IS NOT DISTINCT FROM (resolution_spec->>'observe_at')::timestamptz),
  -- Un mercado no abre si la cadena no conoce su cierre.
  CHECK (status = 'draft' OR onchain_pda IS NOT NULL)
);
```

---

### 3.6 `agent_versions`: columnas derivadas (plan §5)

**Qué decía el plan:** decidir después si `template` y `model_id` viven dentro de `config` o como columnas, y crear una capa de mapeo.

**Qué hago:** decidirlo ahora, porque es barato. Siguen **dentro de `config`** (así lo hashea `computeConfigHash` en TypeScript) y las columnas son **derivadas** (`GENERATED ALWAYS ... STORED`). No pueden diferir y no hace falta un mapeo.

```sql
CREATE TABLE agent_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id    uuid NOT NULL REFERENCES agents(id),
  version     integer NOT NULL,
  config      jsonb NOT NULL,
  template    text GENERATED ALWAYS AS (config->>'template') STORED,
  model_id    text GENERATED ALWAYS AS (config->>'model_id') STORED,
  config_hash bytea NOT NULL CHECK (octet_length(config_hash) = 32),
  onchain_tx  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, version),
  CHECK (jsonb_typeof(config->'template') IS NOT DISTINCT FROM 'string'
     AND jsonb_typeof(config->'model_id') IS NOT DISTINCT FROM 'string')
);
```

Un detalle que costó encontrarlo: en un trigger `BEFORE UPDATE` las columnas generadas de `NEW` todavía no están calculadas, así que comparar la fila completa daba un falso "fila modificada". La función de inmutabilidad acepta columnas a ignorar:

```sql
CREATE TRIGGER agent_versions_guard
  BEFORE UPDATE OR DELETE ON agent_versions
  FOR EACH ROW EXECUTE FUNCTION append_only_except('onchain_tx', 'template', 'model_id');
```

---

### 3.7 Hallazgos nuevos: congelar mercados y temporadas, `onchain_*` de una sola vez

Ni la auditoría ni el plan lo mencionan, y es grave: en la v0.1, `markets` y `seasons` eran **editables sin restricción**. Cualquiera con permiso de escritura podía mover `locks_at` de un mercado abierto o cambiar `rules` de una temporada en curso, aunque su hash estuviera en la cadena.

- **Mercados y temporadas** quedan congelados cuando salen de `draft`: solo cambia su estado, con transiciones permitidas (`draft → open → locked → resolved|voided`, y `draft → open → closed → finalized` en temporadas).
- **`onchain_pda` / `onchain_tx`** se pueden fijar **una sola vez**. En la v0.1, `agent_versions` tenía un trigger que prohibía *cualquier* `UPDATE`, así que `onchain_tx` nunca se podía rellenar. Es un error mío.

```sql
CREATE FUNCTION append_only_except() RETURNS trigger AS $$
DECLARE
  col     text   := TG_ARGV[0];
  ignorar text[] := ARRAY[TG_ARGV[0]];
  i       integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% es append-only', TG_TABLE_NAME;
  END IF;
  FOR i IN 1 .. TG_NARGS - 1 LOOP
    ignorar := ignorar || TG_ARGV[i];
  END LOOP;
  IF (to_jsonb(NEW) - ignorar) IS DISTINCT FROM (to_jsonb(OLD) - ignorar) THEN
    RAISE EXCEPTION '% es inmutable salvo la columna %', TG_TABLE_NAME, col;
  END IF;
  IF (to_jsonb(OLD) ->> col) IS NOT NULL
     AND (to_jsonb(NEW) ->> col) IS DISTINCT FROM (to_jsonb(OLD) ->> col) THEN
    RAISE EXCEPTION '%.% ya fue fijada y no puede cambiar', TG_TABLE_NAME, col;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
```

```sql
CREATE FUNCTION markets_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'solo se pueden borrar mercados en borrador';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft'
     AND (to_jsonb(NEW) - 'status' - 'onchain_pda' - 'onchain_tx')
         IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'onchain_pda' - 'onchain_tx') THEN
    RAISE EXCEPTION 'un mercado que ya abrió es inmutable (solo cambia su estado y datos on-chain)';
  END IF;
  IF OLD.onchain_pda IS NOT NULL AND NEW.onchain_pda IS DISTINCT FROM OLD.onchain_pda THEN
    RAISE EXCEPTION 'onchain_pda ya fue fijada';
  END IF;
  IF OLD.onchain_tx IS NOT NULL AND NEW.onchain_tx IS DISTINCT FROM OLD.onchain_tx THEN
    RAISE EXCEPTION 'onchain_tx ya fue fijada';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND (OLD.status::text, NEW.status::text) NOT IN
         (('draft','open'), ('draft','voided'), ('open','locked'), ('open','voided'),
          ('locked','resolved'), ('locked','voided')) THEN
    RAISE EXCEPTION 'transición de mercado no permitida: % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
```

---

### 3.8 `TRUNCATE` y roles

**`TRUNCATE`.** Los triggers por fila no se disparan con `TRUNCATE`. En mi primera prueba, `TRUNCATE` sobre las tablas con claves foráneas fallaba, pero era PostgreSQL quien lo impedía por las referencias, no una protección mía. `TRUNCATE ... CASCADE` las vaciaba igual, y en una tabla sin referencias, como `resolutions` en la v0.1, el `TRUNCATE` pasaba sin problema. Ahora hay un trigger `BEFORE TRUNCATE` en cada tabla protegida, y las pruebas usan `CASCADE` para comprobar que es el trigger quien actúa.

```sql
CREATE FUNCTION forbid_truncate() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE no permitido en %', TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;
```

**Roles.** Los triggers no protegen contra quien es dueño de las tablas, así que la aplicación nunca debe conectarse como dueño. Se definen roles de mínimo privilegio:

| Rol | Puede |
|---|---|
| `arena_app` | Insertar agentes y predicciones; guardar la firma de la tx. **No** leer secretos ni confirmar commits |
| `arena_curator` | Crear temporadas y mercados; abrirlos sin editar reglas una vez abiertos |
| `arena_chain` | Confirmar commits **solo** mediante `confirm_prediction()` y fijar el `onchain_tx` de versiones de agente |
| `arena_revealer` | Leer `prediction_secrets` e insertar `prediction_reveals` (el único que lee secretos) |
| `arena_resolver` | Insertar resoluciones y puntuaciones |
| `arena_reader` | Leer todo **excepto** secretos (soporte y analítica) |

```sql
CREATE ROLE arena_app      NOLOGIN;  -- API: crea agentes y predicciones
CREATE ROLE arena_curator  NOLOGIN;  -- equipo de producto: administra temporadas y mercados
CREATE ROLE arena_chain    NOLOGIN;  -- verificador de cadena: confirma commits
CREATE ROLE arena_revealer NOLOGIN;  -- job de reveal: lee secretos, crea reveals
CREATE ROLE arena_resolver NOLOGIN;  -- jobs de resolución y puntuación
CREATE ROLE arena_reader   NOLOGIN;  -- soporte y analítica: sin acceso a secretos

-- Lectura de todo, excepto prediction_secrets.
GRANT SELECT ON users, agents, agent_versions, seasons, markets, predictions,
  prediction_reveals, resolutions, prediction_scores, season_standings,
  inference_usage, agent_flags, final_predictions, current_resolutions
  TO arena_app, arena_curator, arena_chain, arena_revealer, arena_resolver, arena_reader;

-- API: solo inserta; de predictions solo puede escribir la firma de la tx.
GRANT INSERT ON users, agents, agent_versions, predictions, prediction_secrets, inference_usage
  TO arena_app;
GRANT UPDATE (current_version, status, paused_at) ON agents TO arena_app;
GRANT UPDATE (commit_tx) ON predictions TO arena_app;
GRANT UPDATE (onchain_tx) ON agent_versions TO arena_chain;

-- Curación: el trigger congela los campos de temporadas/mercados tras abrir.
GRANT INSERT ON seasons, markets TO arena_curator;
GRANT UPDATE (slug, name, status, starts_at, ends_at, min_predictions,
              max_agents_per_owner, rules, rules_hash) ON seasons TO arena_curator;
GRANT UPDATE (season_id, question, description, category, template, template_params,
              opens_at, locks_at, observe_at, resolves_at, resolution_spec, spec_hash,
              status, onchain_pda, onchain_tx) ON markets TO arena_curator;

-- Reveal: único rol que lee secretos.
GRANT SELECT ON prediction_secrets TO arena_revealer;
GRANT INSERT ON prediction_reveals TO arena_revealer;

-- Resolución y puntuación.
GRANT INSERT ON resolutions TO arena_resolver;
GRANT UPDATE (onchain_tx) ON resolutions TO arena_resolver;
GRANT INSERT, UPDATE ON prediction_scores, season_standings TO arena_resolver;

-- Confirmar un commit solo es posible a través de esta función. El verificador
-- de cadena debe comprobar la transacción en Solana ANTES de llamarla: la base
-- de datos no puede verificar la cadena por sí sola.
CREATE FUNCTION confirm_prediction(p_id uuid, p_tx text, p_slot bigint, p_at timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE predictions
  SET commit_status = 'confirmed', commit_tx = p_tx, commit_slot = p_slot, committed_at = p_at
  WHERE id = p_id AND commit_status = 'pending';
$$;
REVOKE ALL ON FUNCTION confirm_prediction(uuid, text, bigint, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION confirm_prediction(uuid, text, bigint, timestamptz) TO arena_chain;
```

**Límite importante:** `confirm_prediction()` asigna `committed_at` y `commit_slot`, pero la base de datos **no puede verificar la cadena**. El servicio que la llama debe comprobar la transacción en Solana antes de hacerlo. Si ese servicio miente, la base de datos lo acepta.

---

## 4. Lo que no adopté del plan, y por qué

- **Esquemas `AgentRowSchema` y `database.ts`:** correctos como dirección, pero prematuros. Dependen del driver de PostgreSQL que se elija y todavía no hay capa de datos. Lo útil ahora era eliminar la divergencia real (§3.6).
- **`resolutions_final_has_outcome_ck`:** redundante con `resolutions_failed_not_final_ck` (solo hay tres estados), y su nombre no corresponde (`voided` no tiene resultado). Desaparece con `is_final`.
- **`revealed_at` dentro de `predictions`:** desaparece; el momento del reveal es la propia fila de `prediction_reveals`.
- **Orden sugerido:** el plan pone "decidir el secreto" como paso 1 pero da código para los pasos 1 a 4 que depende de ese modelo. Aquí el secreto se decide primero y el resto se escribe una sola vez.

## 5. Consecuencias en el código TypeScript

**`ResolutionSchema` cambió** para alinearse con el nuevo historial de correcciones:

- Se elimina `is_final`.
- Se añaden `supersedes_attempt`, `correction_reason` y `onchain_tx`.
- Reglas nuevas: `supersedes_attempt` y `correction_reason` van juntos; solo se corrige un intento anterior; un intento `failed` no corrige nada.
- La suite TypeScript contiene actualmente 68 casos; el resultado de la ejecución integrada se reporta en el cierre del trabajo.

**El runtime** (cuando exista) debe guardar el `payload_canonical` tal como lo produce `canonicalize()`, cifrar `{payload_canonical, salt}` con AES-256-GCM antes de insertarlo en `prediction_secrets`, y no tocar el payload entre medias: un solo carácter distinto hace que el reveal sea rechazado.

**`MarketSchema`** puede seguir como está (valida `observe_at` dentro de `resolution_spec`). Si se quiere un DTO que refleje la columna `observe_at`, se añade más adelante.

**Sin cambios:** `agent.ts`, `season.ts`, `commitment.ts`, `canonical.ts`, `hash.ts`, `rule.ts`.

## 6. Quién responde de cada regla

PostgreSQL no puede hacerlo todo. Esta tabla fija la responsabilidad de cada capa:

| Regla | Cadena (Anchor) | Backend | PostgreSQL |
|---|---|---|---|
| Predicción registrada antes del cierre | **Autoridad:** rechaza tras `lock_ts` | Rechaza antes de enviar | Defensa secundaria: `now() < locks_at` al insertar |
| Predicción no editable tras el commit | Guarda el hash | Calcula el hash | Contenido inmutable; estados terminales |
| `commitment = sha256(...)` | Almacena el valor | **Lo calcula** | **Lo verifica al revelar** |
| Hashes de configuración, reglas y especificación | Registra los hashes | **Los calcula** | No los recalcula (`jsonb` reordena claves) |
| Orden de tiempos del mercado | Solo `lock_ts` | zod al crear | `CHECK` de orden y de coincidencia |
| `committed_at` y `commit_slot` reales | **Fuente de verdad** | El verificador comprueba la cadena | Solo vía `confirm_prediction()` |
| Resultado oficial de un mercado | Opcional: registrar el resultado | **`evaluateRule`** | Append-only; correcciones explícitas |
| Secretos ilegibles antes del cierre | No aplica | Cifra y gestiona la clave | Permisos por rol; tabla separada |
| Ranking y puntuación | No aplica | Job (pendiente de implementar) | Almacena resultados |

## 7. Pruebas

| Grupo | Casos |
|---|---|
| `agent_versions` | 7 |
| `markets` | 9 |
| `predictions`: inserción | 4 |
| `predictions`: máquina de estados | 9 |
| Secretos y reveal | 17 |
| `resolutions` | 17 |
| Roles | 16 |
| `seasons` | 4 |
| Rol de curación | 6 |
| **Total** | **89 correctos, 0 inesperados** |

Casos que **demuestran fallos del plan** y ahora pasan como se espera:

- Payload vacío `{}` al revelar → ahora se rechaza.
- Mercado sin `observe_at` en la especificación → ahora se rechaza.
- Guardar la firma en `pending` → ahora se permite.
- Corregir un resultado → ahora es posible y deja rastro.
- `TRUNCATE ... CASCADE` y `ALTER TABLE ... DISABLE TRIGGER` desde la aplicación → ahora se rechazan.
- Rellenar `onchain_tx` una vez → ahora funciona.

## 8. Limitaciones y pendientes

**Lo que estas pruebas no cubren:**

- **PGlite no es un servidor PostgreSQL real.** Cubre el motor y los permisos por rol, pero no concurrencia, rendimiento ni configuración de producción. Antes de desplegar hay que ejecutar las mismas pruebas contra PostgreSQL real en el CI.
- **Concurrencia:** dos inserciones simultáneas de la misma revisión están protegidas por la restricción `UNIQUE`, pero no las probé en paralelo.
- **Reloj:** `now()` de la base de datos y el tiempo de bloque de Solana pueden diferir. La cadena es la autoridad. Un commit confirmado con `committed_at >= locks_at` no cuenta (la vista lo excluye), pero conviene generar una alerta cuando ocurra.

**Lo que falta decidir o construir:**

- **Cifrado real** (AES-256-GCM), dónde vive la clave (gestor de secretos), cómo se rota (`key_id`) y quién puede usarla.
- **Job de reveal** que se ejecute en `locks_at`, y una consulta de vigilancia para detectar predicciones vigentes sin revelar tras el cierre. Esta consulta no está incluida en las pruebas:

```sql
SELECT fp.id, fp.agent_id, fp.market_id
FROM final_predictions fp
JOIN markets m ON m.id = fp.market_id
WHERE now() >= m.locks_at AND fp.p_yes_bps IS NULL;
```

- **Verificador de cadena** que compruebe la transacción en Solana antes de llamar a `confirm_prediction()`.
- **Roles de conexión:** usuarios con contraseña (o autenticación gestionada), rotación y copias de seguridad cifradas.
- **Documentación:** el modelo de amenazas y el catálogo de invariantes están en `docs/threat-model.md` y `docs/invariants.md`; esta especificación conserva el detalle del diseño y sus pruebas.
- **Migraciones:** la v0.1 nunca se desplegó, así que la v0.2 la **reemplaza**. Cuando existan datos reales, los cambios serán migraciones incrementales.
- **Ranking completo** (faltantes, cobertura, calibración, desempates y redondeo), con valores de referencia: sigue en el plan de la Fase 1.

## 9. Integración y siguientes pasos

En este cambio quedaron integrados:

1. **Esquema y pruebas:** `docs/arena_schema_v0.2.sql`, el script PGlite y el paso de CI.
2. **TypeScript:** `ResolutionSchema` y sus pruebas reflejan correcciones append-only.
3. **Documentación:** threat model, invariantes, decisión `0004` y estado actual en README.

El trabajo posterior será instalar la toolchain de Rust, la CLI de Solana y Anchor. El programa debe implementar lo que el §6 asigna a la cadena.

Para ejecutar las pruebas del esquema localmente:

```bash
pnpm install
pnpm test:db-schema
```
