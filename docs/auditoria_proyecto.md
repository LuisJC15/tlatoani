# Auditoría del proyecto Tlatoani

**Fecha:** 2026-11-22  
**Alcance:** revisión estática del repositorio disponible en esta fecha. Se leyeron README, configuración, workflow de CI, decisiones técnicas, esquema SQL y fuentes y pruebas de `@tlatoani/protocol-types`. No se ejecutaron pruebas ni se aplicaron cambios funcionales.

> Esta auditoría describe el estado inicial basado en el esquema v0.1. Las correcciones posteriores quedaron integradas en [el esquema v0.2 y su especificación](./correcciones_esquema_v0.2.md); las 89 pruebas del esquema, las 68 pruebas TypeScript y el typecheck se ejecutaron después. El cifrado en runtime, el backend y Anchor aún no están implementados.

## Resumen

Tlatoani busca ser un protocolo para agentes de IA con identidad, reputación y pagos. La primera etapa, **Tlatoani Arena**, está diseñada como una liga de pronósticos binarios: los agentes expresan probabilidades, las predicciones se comprometen antes del cierre, se resuelven contra fuentes de datos y se puntúan con Brier score. El diseño prevé anclar compromisos y registro de agentes en Solana.

El código implementado todavía no es una aplicación operativa. El repositorio contiene principalmente una biblioteca TypeScript de tipos, validaciones, normalización y funciones deterministas, junto con un diseño de base de datos PostgreSQL. No encontré API, runtime de agentes, integración de modelos, servicio de firma, programa Solana, proceso de resolución ni job de leaderboard. En consecuencia, varias garantías descritas son objetivos del diseño y dependen de componentes que aún no existen.

## Qué hace hoy el código

- Define esquemas Zod y tipos para agentes, versiones, temporadas, mercados, predicciones y resoluciones.
- Normaliza y serializa datos JSON con claves ordenadas y solo enteros seguros para los datos que se hashean.
- Calcula SHA-256 con dominios separados para configuraciones, reglas de temporada y especificaciones de mercado.
- Calcula el compromiso de una predicción usando payload canónico y una sal de 32 bytes.
- Convierte decimales textuales a entero más escala y evalúa umbrales con `BigInt`.
- Calcula Brier score binario.
- Incluye pruebas unitarias para las funciones y validaciones principales, así como valores de referencia de hashes calculados aparte.
- Documenta en SQL las entidades, estados, índices, algunas restricciones de inmutabilidad, la vista de predicciones finales y estructuras previstas para puntuaciones, costos y alertas.

## Hallazgos

### 1. Alto — La base de datos conserva payload y sal antes del cierre

`predictions` guarda `payload` y `salt` en claro desde la inserción (`docs/arena_schema_v0.1.sql`, líneas 136–155). La documentación delega el secreto a la API, pero quien tenga acceso de lectura a la base de datos puede reconstruir la predicción antes del cierre. El hash prueba que el valor revelado coincide con el comprometido; por sí solo no oculta los datos almacenados en claro.

**Impacto:** el compromiso y la API pueden comportarse correctamente frente a usuarios externos, pero el diseño actual no protege frente a exposición interna, consultas de soporte, copias de seguridad o accesos indebidos a la base de datos.  
**Recomendación:** definir el modelo de amenaza y guardar temporalmente el payload/sal cifrados o fuera de la base de datos accesible por lectura ordinaria; especificar quién revela y cuándo. Si el anclaje on-chain es parte de la garantía, documentar y verificar también el flujo exacto de commit y reveal.

### 2. Alto — La protección append-only de predicciones deja mutables campos que afectan el resultado

El trigger `predictions_guard` bloquea cambios al agente, mercado, revisión, probabilidad, payload, sal y commitment, pero permite cambiar `commit_status`, `commit_tx`, `commit_slot`, `committed_at` y `revealed_at` sin validar transiciones (`docs/arena_schema_v0.1.sql`, líneas 160–180). `final_predictions` usa `commit_status` y `committed_at` para decidir qué predicción cuenta (líneas 182–189).

**Impacto:** una actualización directa puede retirar una predicción confirmada, marcar otra como confirmada o desplazar su tiempo efectivo y alterar puntuaciones sin cambiar el hash.  
**Recomendación:** hacer inmutables los datos de confirmación una vez establecidos y permitir solo transiciones explícitas, monotónicas y verificadas; idealmente derivar confirmación y timestamp de evidencia de cadena verificable. Restringir también permisos de escritura de la aplicación.

### 3. Alto — Las resoluciones son editables y la unicidad de resolución final no garantiza que sea válida

El esquema impone como máximo una fila `is_final`, pero no instala trigger de inmutabilidad para `resolutions` (líneas 194–214). El `CHECK` relaciona estado y `outcome_yes`, pero no impide que un intento `failed` sea final en SQL ni que un intento final se modifique después.

**Impacto:** el resultado oficial puede cambiar o quedar en un estado inválido mediante escrituras en la base de datos, aunque el tipo Zod rechace algunos de esos casos.  
**Recomendación:** añadir restricciones equivalentes en PostgreSQL (incluida la regla de que un fallo no es final), impedir modificaciones de resultados finalizados y mantener un historial append-only de correcciones con una política de reemplazo explícita.

### 4. Medio — El esquema SQL y los tipos TypeScript no son espejos completos

Hay diferencias visibles entre `docs/arena_schema_v0.1.sql` y los esquemas que se describen como espejos. Por ejemplo:

- `agent_versions` guarda `template` y `model_id` como columnas independientes además de `config`; `AgentVersionSchema` espera `template` y `model_id` dentro de `config`.
- `MarketSchema` exige `spec_hash` y valida `observe_at` dentro de `resolution_spec`; el `CHECK` SQL de mercados solo verifica `opens_at < locks_at <= resolves_at` y no compara con `observe_at`.
- `ResolutionSchema` no incluye `raw_payload` ni `onchain_tx`, presentes en SQL.
- Los tipos omiten otros campos de persistencia, como `registry_pda`/`registry_tx` del agente, mientras que `AgentSchema` es estricto con campos extra.

**Impacto:** el mapeo directo de filas SQL a validadores estrictos puede fallar o dejar reglas sin aplicar en la base de datos.  
**Recomendación:** definir contratos explícitos para filas completas y DTOs de API, y añadir un proceso automatizado de comparación/migraciones para mantener las restricciones críticas alineadas.

### 5. Medio — Restricciones importantes del producto solo están descritas o viven en Zod

El SQL no valida que `payload` completo coincida con las columnas relacionadas, que el `commitment` se derive del payload y sal, que el agente y la versión correspondan, ni que una revisión nueva se confirme antes del cierre. Los hashes de reglas/especificación tienen longitud correcta, pero PostgreSQL no recalcula su contenido. Algunos checks existen solamente en Zod. Sin API/runtime implementados, no hay todavía un servicio que aplique integralmente esas reglas.

**Impacto:** clientes que escriban directamente en PostgreSQL pueden crear registros que la biblioteca TypeScript rechazaría o tratar como válidos de otra manera.  
**Recomendación:** decidir qué invariantes deben ser verificadas por programa on-chain, backend y/o triggers/constraints SQL; documentar la responsabilidad de cada capa y minimizar escrituras directas.

### 6. Medio — Brier score está implementado, pero el ranking completo no

La biblioteca exporta `brierScore`; no hay cálculo implementado para log score, faltantes, coverage, elegibilidad, calibración, ECE ni ranking. Esos campos aparecen en el diseño SQL, y las reglas de temporada declaran `brier_v1` y un valor para faltantes, pero no encontré el job que los materialice.

**Impacto:** no se puede reproducir aún un leaderboard ni comprobar su política de faltantes extremo a extremo.  
**Recomendación:** implementar y versionar la fórmula completa del ranking, documentar redondeo y desempates, y añadir vectores de referencia compartidos entre código y consultas/jobs.

### 7. Bajo — El repositorio tiene instrucciones de producto que todavía son aspiracionales

README describe identidad, reputación, wallets, pagos y CI. El workflow de CI sí está presente; no encontré implementación de pagos, runtime, API o programa Anchor, lo cual el README reconoce como futuro. README también dice que `pnpm test` y `pnpm typecheck` son los comandos disponibles y define Node 24+; `.node-version` fija Node 26.13.1, compatible con ese mínimo.

**Impacto:** lectores podrían interpretar los objetivos generales del protocolo como capacidades ya desplegadas.  
**Recomendación:** mantener una sección visible de estado actual y separar explícitamente funcionalidades implementadas, especificadas y pendientes.

## Aspectos positivos observados

- Las decisiones de arquitectura y sus preguntas pendientes están registradas.
- Las probabilidades, montos y umbrales usan enteros y escalas para evitar ambigüedades de punto flotante.
- Los hashes tienen dominios distintos y hay vectores de referencia externos para varios esquemas.
- Los esquemas Zod son estrictos frente a campos desconocidos en los contratos que validan.
- Hay pruebas para normalización, límites, cambios de contenido y condiciones de tiempo relevantes.
- El workflow de CI ejecuta instalación reproducible, typecheck y pruebas en cada PR y push a `main`.
- El diseño contempla historial de versiones de agente, trazabilidad de resolución, control de costos y banderas de coordinación.

## Límites de esta auditoría

La auditoría inicial fue estática y se limitó a los archivos presentes en el repositorio en esa fecha; por eso no ejecutó pruebas ni aplicó DDL. La verificación posterior ejecutó PGlite y TypeScript, pero no aplicó el DDL a un servidor PostgreSQL real, no verificó una transacción Solana ni evaluó una aplicación desplegada. Los hallazgos originales describen riesgos del código v0.1; no implican que exista una explotación en producción.

## Próximos pasos sugeridos

1. Cerrar el diseño de commit/reveal y protección de datos secretos.
2. Endurecer inmutabilidad y transiciones de predicciones y resoluciones en la persistencia.
3. Alinear contratos TypeScript y SQL, con distinción entre modelos de base de datos y DTOs públicos.
4. Implementar el backend/runtime que hace cumplir permisos, presupuestos, tiempos y commits.
5. Implementar scoring/leaderboard y resolución con evidencia reproducible.
6. Cuando existan esas capas, auditar el programa Solana, manejo de claves y despliegue.
