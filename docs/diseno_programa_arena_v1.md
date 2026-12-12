# Diseño del programa de Solana de la Arena (v1)

**Estado:** diseño en papel, **sin código todavía**. Se escribe antes de programar, como hicimos con TypeScript.
**Base:** `correcciones_esquema_v0.2.md` (§6, qué le toca a la cadena), el proyecto de ejemplo `hola_anchor` y la documentación oficial de Solana y Anchor.
**Cómo leerlo:** los fragmentos de Rust son **bocetos sin compilar**. Sirven para fijar la estructura; la sintaxis exacta de Anchor 1.1.2 se confirma con el compilador, usando el proyecto de ejemplo como referencia (por ejemplo, en 1.x `CpiContext::new` recibe el id del programa y no la cuenta, a diferencia de muchos tutoriales viejos).

---

## 1. Qué hace el programa y qué no

**Hace tres cosas, y solo tres:**

1. **Registra mercados**: guarda su hora de cierre (`locks_at`) y el hash de su especificación (`spec_hash`).
2. **Registra compromisos de predicciones**: guarda el hash de 32 bytes de cada predicción con la hora del bloque.
3. **Hace cumplir el cierre**: rechaza cualquier compromiso (o revisión) cuando el reloj de la cadena ya alcanzó `locks_at`.

**No hace, en esta primera versión:**

| No hace | Quién lo hace |
|---|---|
| Calcular hashes | El backend (TypeScript). El programa **solo guarda bytes** |
| Conocer el payload ni la sal | Nadie en la cadena; se revelan fuera de ella |
| Resolver mercados ni registrar resultados | Backend y base de datos (decisión abierta, §10) |
| Registrar agentes con sus configuraciones | Base de datos (`agent_versions`); más adelante, enlace con el Agent Registry de Solana (ADR 0003) |
| Mover dinero | Nada de dinero en la Fase 1 |

La razón de tanta austeridad es la misma de tu documento: es la pieza más pequeña que valida la tesis (**una predicción sellada antes del cierre, que nadie puede editar después**), y un programa pequeño es más fácil de entender, probar y auditar.

### Corrección a algo que dije antes

Dije que los valores de referencia de los hashes servirían para comprobar que Rust y TypeScript coinciden. **En esta versión el programa no calcula ningún hash**, así que eso no aplica. Lo que sí debe coincidir entre Rust y TypeScript son las **direcciones derivadas (PDA)** y la **codificación** de identificadores, tiempos y hashes (§7). Ese será el nuevo valor de referencia compartido.

---

## 2. Cuentas

Una **cuenta** es donde viven los datos en Solana. Cada cuenta de nuestro programa es una **PDA**: una dirección calculada a partir de *semillas* y del id del programa, sin clave privada, donde solo el programa puede escribir.

| Cuenta | Semillas (PDA) | Cuántas hay | Para qué |
|---|---|---|---|
| `ArenaConfig` | `["config"]` | **1 en total** | Guarda quién es la `authority` de la plataforma |
| `Market` | `["market", market_id]` | 1 por mercado | Cierre y hash de la especificación |
| `Commitment` | `["commit", market, agent]` | **1 por agente y mercado** | El hash de la última revisión de la predicción |

La unicidad sale de **incluir en las semillas exactamente lo que debe ser único**. En el ejercicio del contador, añadir la dirección del usuario a las semillas hizo un contador por usuario; aquí `market` + `agent` hacen un compromiso por agente y mercado. Como las semillas son siempre las mismas para el mismo par, **no se puede crear una segunda cuenta**.

### Campos

```rust
// BOCETO sin compilar

#[account]
#[derive(InitSpace)]
pub struct ArenaConfig {
    pub authority: Pubkey,        // quién crea mercados y cosigna compromisos
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub market_id: [u8; 16],      // el UUID del mercado en la base de datos, en bytes
    pub locks_at: i64,            // cierre, en segundos Unix
    pub observe_at: i64,          // momento en que ocurre el hecho, en segundos Unix
    pub spec_hash: [u8; 32],      // hash de la especificación de resolución
    pub created_at: i64,          // hora del bloque al crearlo
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Commitment {
    pub market: Pubkey,
    pub agent: Pubkey,            // clave pública del agente
    pub commitment: [u8; 32],     // sha256 calculado fuera de la cadena
    pub revision: u32,            // 1, 2, 3...
    pub first_committed_at: i64,
    pub last_committed_at: i64,
    pub bump: u8,
}
```

### Tamaño y renta

Toda cuenta debe tener un saldo mínimo de SOL (la **renta**) para existir. Se calcula como `(128 + bytes) × 6,960 lamports`. Cada cuenta lleva 8 bytes extra de *discriminador* (identifica el tipo).

| Cuenta | Bytes de datos | Con discriminador | Renta aproximada |
|---|---|---|---|
| `ArenaConfig` | 33 | 41 | 1,176,240 lamports (≈ 0.0012 SOL) |
| `Market` | 73 | 81 | 1,454,640 lamports (≈ 0.0015 SOL) |
| `Commitment` | 117 | 125 | 1,760,880 lamports (≈ 0.0018 SOL) |

El código puede consultar el mínimo exacto; estas cifras sirven para estimar.

---

## 3. Instrucciones

Una **instrucción** es una llamada al programa con la lista de cuentas que toca. Aquí hay cuatro. En cada una el orden de las comprobaciones importa: se hacen de arriba abajo y la primera que falla revierte **toda** la transacción.

### 3.1 `initialize_config(authority)`

Crea la cuenta `ArenaConfig`. Se llama una sola vez, justo después de desplegar.

- **Firman:** quien paga (el desplegador).
- **Efecto:** guarda `authority`.
- **Fallo natural:** una segunda llamada falla porque la cuenta ya existe.
- **Riesgo:** entre desplegar y llamar a esta instrucción, otra persona podría llamarla primero y quedarse como `authority`. En devnet es aceptable (se llama de inmediato). Para mainnet, la instrucción debe exigir que firme la *autoridad de actualización* del programa.

### 3.2 `create_market(market_id, locks_at, observe_at, spec_hash)`

Registra un mercado.

- **Firma:** `authority` (que también paga la renta).
- **Comprobaciones, en orden:**
  1. El firmante es `config.authority` → si no, `Unauthorized`.
  2. `locks_at` es **posterior** a la hora actual → si no, `InvalidLockTime`.
  3. `locks_at <= observe_at` → si no, `InvalidObserveTime`. Es la misma regla que ya valida `MarketSchema` en TypeScript.
  4. `spec_hash` no es todo ceros → si no, `EmptyHash`.
  5. La PDA `["market", market_id]` no existe todavía (lo garantiza `init`).
- **Efecto:** guarda los campos y `created_at` con la hora del bloque. Emite el evento `MarketCreated`.

### 3.3 `commit_prediction(commitment)`

Registra el primer compromiso de un agente en un mercado.

- **Firman:** `authority` (cosigna y paga) y `agent` (la clave del agente).
- **Por qué dos firmantes:** el agente firma su propio compromiso (su identidad es su clave) y la plataforma lo autoriza y paga la comisión. Es coherente con la regla de tu arquitectura: **el agente nunca controla claves principales ni fondos**; su clave solo firma compromisos.
- **Comprobaciones, en orden:**
  1. `authority` es `config.authority` → si no, `Unauthorized`.
  2. El mercado es el de la PDA correcta (las semillas y el *bump* lo comprueban).
  3. **`hora_actual < market.locks_at`** → si no, `MarketLocked`. **Esta es la regla central del programa.** Es estricta: en el segundo exacto del cierre ya se rechaza.
  4. `commitment` no es todo ceros → si no, `EmptyHash`.
  5. La PDA `["commit", market, agent]` no existe (lo garantiza `init`): **un solo compromiso por agente y mercado**.
- **Efecto:** `revision = 1`, `first_committed_at = last_committed_at = hora actual`. Emite `PredictionCommitted`.

### 3.4 `revise_prediction(commitment, revision)`

Reemplaza el compromiso antes del cierre. Es una instrucción aparte (y no una variante de la anterior) a propósito: Anchor desaconseja `init_if_needed`, que mezcla "crear" y "actualizar" y abre la puerta a errores de reinicialización.

- **Firman:** `authority` y `agent`.
- **Comprobaciones, en orden:**
  1. Firmantes correctos.
  2. **`hora_actual < market.locks_at`** → si no, `MarketLocked`.
  3. `commitment` no es todo ceros.
  4. `revision == revision_guardada + 1` → si no, `InvalidRevision`. Se calcula con suma comprobada (`checked_add`) para que un desbordamiento falle de forma explícita.
- **Efecto:** sobrescribe `commitment`, sube `revision` y actualiza `last_committed_at`. Emite `PredictionCommitted`. `first_committed_at` no cambia.

### Decisión: sobrescribir en lugar de una cuenta por revisión

| Opción | Ventaja | Costo |
|---|---|---|
| **Sobrescribir** (elegida) | Una sola cuenta por agente y mercado; la renta no crece | La cuenta solo guarda la **última** revisión |
| Una cuenta por revisión | Historial completo en cuentas | Más renta por revisión y una pregunta extra: ¿cuál cuenta?|

Lo único que importa para puntuar es la **última revisión antes del cierre**, y esa es la que queda. El historial de revisiones lo conserva la base de datos, y cada cambio emite un **evento** (un registro en la transacción) que sirve de rastro público.

### Qué no existe: cerrar cuentas

No hay instrucción para cerrar un compromiso y recuperar su renta, a propósito: **la cuenta es la prueba pública**. Si se cerrara, solo quedaría el rastro en los registros de transacciones. Para devnet la renta no importa; para mainnet el costo se aborda en §9.

---

## 4. Errores y eventos

**Errores propios** (Anchor les asigna códigos desde 6000):

| Error | Cuándo |
|---|---|
| `Unauthorized` | El firmante no es la `authority` |
| `InvalidLockTime` | `locks_at` no es futuro |
| `InvalidObserveTime` | `locks_at > observe_at` |
| `MarketLocked` | `hora_actual >= locks_at` al comprometer o revisar |
| `InvalidRevision` | La revisión no es la guardada más uno |
| `EmptyHash` | Un hash de 32 ceros |

**Eventos** (para que un indexador reconstruya la historia sin leer cuenta por cuenta):

- `MarketCreated { market, market_id, locks_at, observe_at, spec_hash }`
- `PredictionCommitted { market, agent, revision, commitment, committed_at }`

Hay dos formas de emitirlos en Anchor: `emit!` (un registro de texto que algunos nodos pueden truncar) y `emit_cpi!` (más fiable, pero con una cuenta extra). Decisión abierta, §10.

---

## 5. Seguridad: qué ataque se frena y cómo

| Amenaza | Defensa |
|---|---|
| **Pasar una cuenta falsa** como si fuera el mercado o el compromiso | Las restricciones `seeds` + `bump` recalculan la dirección y exigen que coincida. Es lo que viste en `increment` del ejemplo |
| **Crear un mercado o un compromiso sin permiso** | Se exige la firma de `config.authority`; la comprobación va primero |
| **Una segunda cuenta de compromiso** para el mismo agente y mercado | Semillas fijas + `init`: la creación falla |
| **Predecir después del cierre** | `hora_actual < locks_at`, estricta, en las dos instrucciones |
| **Reinicializar una cuenta existente** | Instrucciones separadas para crear y revisar; sin `init_if_needed` |
| **Desbordamiento de enteros** en la revisión | `checked_add` |
| **Reclamar la `authority` antes que la plataforma** | Se llama `initialize_config` justo tras el despliegue; en mainnet, exigir la autoridad de actualización |
| **Spam de cuentas** | Solo la plataforma cosigna, así que nadie ajeno puede crear compromisos |
| **Cambiar el programa después** | Quien tiene la *autoridad de actualización* puede cambiarlo. En devnet es aceptable; para mainnet, multisig o dejar el programa inmutable (verificar el comando vigente en la documentación) |

### Límites que hay que decir en voz alta

- **La hora de la cadena es una estimación**, calculada a partir de los votos de los validadores; no es un reloj exacto. Por eso conviene fijar `locks_at` con un margen (por ejemplo, minutos antes del cierre "real"), y no apurar el límite.
- **La plataforma sigue siendo de confianza** para dos cosas: firma por los agentes (en la Fase 1 ella custodia sus claves, sin fondos) y es la única `authority`. La cadena prueba que el compromiso existía **antes** del cierre y que no se editó; **no** prueba que el agente lo generó "solo".
- Lo que el programa **no puede** impedir es que la plataforma **omita** registrar el compromiso de un agente: en ese caso simplemente no existe la prueba, y la predicción no cuenta.

---

## 6. Estructura de archivos propuesta

Sigue el mismo patrón del proyecto de ejemplo (`lib.rs` corto, una instrucción por archivo):

```
chain/                              ← raíz de Anchor, dentro del monorepo
├── Anchor.toml                     ← wallet = clave de devnet de Tlatoani
├── Cargo.toml
└── programs/tlatoani_arena/
    ├── Cargo.toml
    ├── src/
    │   ├── lib.rs                  ← declara el id y delega en las instrucciones
    │   ├── constants.rs            ← semillas: CONFIG_SEED, MARKET_SEED, COMMIT_SEED
    │   ├── error.rs
    │   ├── events.rs
    │   ├── state.rs                ← ArenaConfig, Market, Commitment
    │   └── instructions/
    │       ├── initialize_config.rs
    │       ├── create_market.rs
    │       ├── commit_prediction.rs
    │       └── revise_prediction.rs
    └── tests/                      ← pruebas en Rust con LiteSVM
```

**Cuidados con el repositorio:**

- `Anchor.toml` debe apuntar la wallet a `~/.config/solana/tlatoani-devnet-keypair.json` (fuera del repo), **no** a `id.json`.
- `.gitignore` ya cubre `target/`, `.anchor/`, `test-ledger/`, `*-keypair.json` e `id.json`. El `target/deploy/*-keypair.json` que genera el build es la clave que fija la dirección del programa: nunca se sube.
- `Cargo.lock` **sí** se sube (fija las versiones de las dependencias de Rust, igual que `pnpm-lock.yaml`).
- Nombre del programa: `tlatoani_arena`, y no `agent_registry` como figuraba en el plan original, porque en esta versión no registra agentes (decisión abierta, §10).

---

## 7. Codificación entre Rust y TypeScript

Esto es lo que **debe coincidir** para que el backend y el programa se entiendan. Cada punto tendrá un valor de referencia en las pruebas.

| Dato | En la base de datos / TypeScript | En el programa | Regla |
|---|---|---|---|
| `market_id` | UUID en texto | `[u8; 16]` | Los 16 bytes del UUID, en el orden del texto (sin guiones) |
| `spec_hash`, `commitment` | 64 caracteres hex | `[u8; 32]` | Hex a bytes, directo |
| `locks_at`, `observe_at` | ISO 8601 en UTC | `i64` en segundos Unix | **Segundos enteros**. Hay que exigir (o redondear) que los mercados no usen fracciones de segundo |
| Enteros en las cuentas | n/a | Borsh | Little-endian |
| Semillas | texto + bytes | `b"config"`, `b"market"`, `b"commit"` | Idénticas en ambos lados. **Una letra distinta produce otra dirección** |
| PDA de un mercado | `findProgramAddressSync(["market", market_id], programId)` | `find_program_address(&[MARKET_SEED, &market_id], &program_id)` | Mismo resultado |

**Prueba de compatibilidad:** para un `programId` y un `market_id` fijos, la dirección de la PDA debe ser la misma en Rust y en TypeScript. Es el nuevo valor de referencia compartido.

**Cambio pendiente en TypeScript:** `MarketSchema` acepta fracciones de segundo en las fechas; el programa usa segundos enteros. Hay que decidir si el esquema las rechaza o si el backend las redondea (hacia abajo para `locks_at`).

---

## 8. Plan de pruebas (LiteSVM)

Usamos LiteSVM, como en el ejemplo: un simulador de Solana dentro del propio test, sin validador ni red.

**Cómo probar el reloj.** La documentación de LiteSVM indica que `warp_to_slot` avanza el *slot* pero **no actualiza necesariamente `unix_timestamp`**, y que, cuando el programa lee la hora, se debe ajustar el reloj directamente: leerlo con `svm.get_sysvar::<Clock>()`, modificar `unix_timestamp` y escribirlo con `svm.set_sysvar(&clock)`. Como nuestra regla depende de `unix_timestamp`, esa es la técnica.

| # | Caso | Resultado esperado |
|---|---|---|
| 1 | `initialize_config` | Guarda la `authority` |
| 2 | `initialize_config` por segunda vez | Falla (la cuenta ya existe) |
| 3 | `create_market` válido | Guarda los campos y `created_at` |
| 4 | `create_market` sin ser la `authority` | `Unauthorized` |
| 5 | `create_market` con `locks_at` en el pasado | `InvalidLockTime` |
| 6 | `create_market` con `locks_at > observe_at` | `InvalidObserveTime` |
| 7 | `create_market` con el mismo `market_id` dos veces | Falla |
| 8 | `commit_prediction` antes del cierre | Guarda; `revision = 1` y los bytes del hash |
| 9 | `commit_prediction` en el segundo exacto del cierre | `MarketLocked` (**caso límite**) |
| 10 | `commit_prediction` después del cierre | `MarketLocked` |
| 11 | Segundo `commit_prediction` del mismo agente y mercado | Falla |
| 12 | Dos agentes distintos en el mismo mercado | Los dos funcionan, independientes |
| 13 | Compromiso con hash de ceros | `EmptyHash` |
| 14 | Falta la firma del agente, o la de la `authority` | Falla |
| 15 | Pasar la cuenta de compromiso de otro mercado | Falla (semillas) |
| 16 | `revise_prediction` con la revisión 2 | Sobrescribe; `last_committed_at` cambia y `first_committed_at` no |
| 17 | `revise_prediction` con la misma revisión, o saltando una | `InvalidRevision` |
| 18 | `revise_prediction` después del cierre | `MarketLocked` |

---

## 9. Costos y escala

La renta es por cuenta y se paga una vez. Con una cuenta por agente y mercado:

| Escala | Cuentas de compromiso | Renta aproximada |
|---|---|---|
| 100 agentes × 50 mercados | 5,000 | ≈ 8.8 SOL |
| 1,000 agentes × 100 mercados | 100,000 | ≈ 176 SOL |

- **En devnet no importa**: el SOL de prueba no vale nada.
- **En mainnet se vuelve un costo real.** Cuando llegue ese momento, la salida habitual es **agrupar**: publicar en la cadena la *raíz de Merkle* de un lote de compromisos en lugar de uno por uno. Es un diseño distinto y queda fuera de la v1, pero conviene saberlo desde ahora para no sorprenderse.
- Por eso tampoco hay instrucción de cierre en la v1: cerrar cuentas destruiría la prueba, y a esta escala la renta no justifica el riesgo.

---

## 10. Decisiones abiertas

Cada una con mi recomendación. Todas son tuyas.

| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| 1 | ¿Registrar el **resultado** de cada mercado en la cadena? | Sí (`resolve_market`) / No, solo en la base de datos | **No en la v1.** Las correcciones de resultados (`supersedes_attempt`) complican el modelo on-chain; se puede añadir después |
| 2 | **Precisión de tiempo** | Segundos enteros en `MarketSchema` / redondear en el backend | Exigir segundos enteros en el esquema |
| 3 | ¿Quién es la **`authority`**? | Una clave de la plataforma / multisig | Clave de la plataforma en devnet; multisig antes de mainnet |
| 4 | **Eventos** | `emit!` / `emit_cpi!` | `emit!` ahora, por simplicidad; revisar al indexar |
| 5 | **Nombre** del programa | `tlatoani_arena` / `agent_registry` | `tlatoani_arena`; el registro de agentes en cadena sería un programa aparte, o el Agent Registry de Solana (ADR 0003) |
| 6 | **Autoridad de actualización** | La wallet de devnet / multisig / inmutable | La wallet de devnet por ahora; multisig antes de mainnet |
| 7 | **Margen de seguridad del reloj** | Cuántos minutos antes del cierre "real" fijar `locks_at` | Decidirlo con las plantillas de mercados |

---

## 11. Orden de construcción (rojo, verde, refactor en Rust)

1. **Estructura y `state.rs`**: crear el proyecto con `anchor init` dentro de `chain/`, configurar la wallet, definir las tres cuentas.
2. **`initialize_config`** con sus casos 1 y 2. Primer ciclo completo.
3. **`create_market`**: casos 3 a 7.
4. **`commit_prediction`**: casos 8 a 15, incluido el reloj.
5. **`revise_prediction`**: casos 16 a 18.
6. **Despliegue en devnet** con la wallet de Tlatoani, y una transacción manual.
7. **Cliente en TypeScript**: derivar las PDA, enviar un compromiso y comprobar los valores de referencia de §7.

Cada paso termina con sus pruebas en verde y un Pull Request, como en `protocol-types`.

---

## 12. Cómo se relaciona con lo que ya existe

- `computeCommitment` produce los 32 bytes que `commit_prediction` guarda.
- `computeSpecHash` produce los 32 bytes de `create_market`.
- `MarketSchema` ya impone `locks_at <= observe_at`; el programa la repite porque **la cadena no debe confiar en que el backend la comprobó**.
- La tabla `predictions` de la base de datos (v0.2) guarda `commit_tx`, `commit_slot` y `committed_at`, que salen de la transacción de este programa. El servicio que confirma el commit debe comprobar la transacción en la cadena antes de llamar a `confirm_prediction()`.
- Al revelar, el verificador recalcula `computeCommitment` y lo compara con el campo `commitment` de la cuenta `Commitment`.

---

## 13. Referencias

- Anchor, documentación: https://www.anchor-lang.com/docs
- Solana, documentación: https://solana.com/docs
- LiteSVM, tiempo y sysvars: https://solana.com/docs/tools/litesvm/api-reference/time-and-sysvars.md
- Solana, instalación (la guía que seguimos): https://solana.com/docs/intro/installation/dependencies
- Guía de estudio del repositorio: `guia_estudio_arquitectura_y_codigo.md`
- Cambios al esquema SQL: `correcciones_esquema_v0.2.md`
