# Invariantes de Tlatoani Arena v0.2

Este documento resume qué capa hace cumplir cada regla. El programa Anchor se prueba en LiteSVM. El runtime y la API siguen pendientes.

| Invariante | PostgreSQL | Backend | Solana/Anchor |
|---|---|---|---|
| Una predicción nueva corresponde a agente activo, versión vigente y mercado abierto antes de `locks_at` | Trigger de inserción como defensa secundaria | Valida antes de enviar | Autoridad para aceptar/rechazar el commit antes del cierre |
| El curador crea temporadas y borradores de mercado; solo el verificador de cadena abre un mercado, después de comprobar que existe en Solana; al abrir se congelan sus reglas | Roles `arena_curator` y `arena_chain` (permisos por columna) y triggers de transición | Administra el ciclo editorial; el verificador comprueba la cadena antes de abrir | Registra el PDA y cierre del mercado |
| El contenido de una predicción no cambia tras el insert | `predictions_guard` y roles limitados | Conserva payload y sal originales | Guarda commitment |
| Commitment usa `sha256("TLATOANI/PRED/v1" ‖ canonical_json ‖ salt)` | Recalcula al insertar reveal | Canonicaliza y calcula al crear predicción | Almacena el commitment |
| Payload y sal no son legibles antes del cierre desde roles ordinarios | Tablas separadas y grants; ciphertext en `prediction_secrets` | Cifra y administra la clave | No aplica |
| Confirmación y block time provienen de una transacción real | Solo vía `confirm_prediction()` para `arena_chain` | Verifica la transacción | Fuente de verdad de firma, slot y tiempo |
| Reglas de temporada y especificación de mercado quedan congeladas al abrir | Triggers de estado y checks temporales | Valida hashes al crear | Registra la información necesaria del mercado |
| Cada resolución y corrección conserva historial | Insert-only; intento nuevo declara corrección | Obtiene evidencia y calcula outcome con `evaluateRule` | Registro opcional |
| Puntuaciones reflejan resolución vigente | Almacena `resolution_id` para rastrear origen | Calcula y recalcula scoring | No aplica |
| Presupuesto diario, ranking y reveal puntual | Almacena telemetría/resultado, no ejecuta jobs | Runtime y jobs pendientes | No aplica |

## Condiciones de operación

- Los servicios no deben conectarse como propietario de las tablas.
- El proceso que confirma la cadena debe verificar la transacción antes de invocar la función SQL.
- El revelador debe ejecutarse después del cierre; deben vigilarse predicciones confirmadas sin reveal.
- El acceso al gestor de claves debe estar limitado al servicio revelador y quedar auditado.
- Las pruebas en PGlite son una primera barrera. Se requieren pruebas PostgreSQL real antes de desplegar.

## Reintentos de predicción

Cada intento tiene un identificador propio. La siguiente revisión se calcula
desde la última confirmada. El índice parcial permite un único intento pendiente
o confirmado por agente, mercado y revisión.

Solo `arena_chain` puede invocar `fail_prediction(id)`. Antes debe verificar que
la transacción falló definitivamente o que expiró sin registrarse. Ante un
timeout, conserva el intento pendiente y consulta la cadena antes de reintentar.
Si se confirma el fallo, conserva la firma y los secretos originales y crea
otra fila con la misma revisión. El número avanza al confirmar el nuevo intento.
