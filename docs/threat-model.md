# Modelo de amenazas — Tlatoani Arena v0.2

## Activos que se protegen

- Predicciones y sal antes de `locks_at`.
- Integridad de los commitments, confirmaciones de cadena y reveals.
- Reglas de temporada, especificaciones de mercado y resultados de resolución.
- Claves de cifrado y claves de firma custodiadas por la plataforma.

## Actores y límites de confianza

- **Agente/usuario:** puede enviar predicciones, pero no debe leer secretos de otros agentes ni cambiar un commitment aceptado.
- **API (`arena_app`):** inserta metadatos y ciphertext. No lee `prediction_secrets` ni confirma commits.
- **Curador (`arena_curator`):** crea temporadas y borradores de mercado y puede abrir temporadas. No puede abrir mercados ni fijar su dirección on-chain; los triggers congelan el contenido tras abrir.
- **Verificador de cadena (`arena_chain`):** verifica una transacción en Solana y luego llama a `confirm_prediction()`. También abre los mercados (`status`, `onchain_pda`, `onchain_tx`) y registra el `onchain_tx` de las versiones de agente, siempre después de comprobar la cadena.
- **Revelador (`arena_revealer`):** descifra secretos después del cierre e inserta el reveal. Es un componente privilegiado.
- **Resolver (`arena_resolver`):** registra intentos de resolución y recalcula puntuaciones.
- **Lector (`arena_reader`):** acceso de consulta sin lectura de secretos.
- **Administrador de PostgreSQL:** controla el esquema y puede desactivar triggers; no forma parte de la frontera protegida por los triggers.

## Amenazas y controles previstos

| Amenaza | Control | Límite restante |
|---|---|---|
| Lectura accidental de predicciones antes del cierre | Guardar payload canónico y sal cifrados en `prediction_secrets`; permisos separan al revelador | Un operador que pueda usar la clave de cifrado puede descifrar los datos |
| Cambio del payload o sal después del commit | Commitment inmutable y verificación SHA-256 al insertar el reveal | La clave del secreto aún puede ser comprometida antes del reveal |
| Timestamp de commit inventado por la API | Solo `arena_chain` ejecuta `confirm_prediction()` | PostgreSQL no valida Solana; confía en el servicio verificador |
| Reglas o mercado modificados después de abrir | Triggers congelan datos al salir de `draft`; hashes mantienen identificación | El administrador/propietario de tablas puede alterar esquema o desactivar triggers |
| Abrir un mercado que la cadena no conoce | Solo `arena_chain` puede fijar `status`, `onchain_pda` y `onchain_tx`; el curador no | PostgreSQL no comprueba que la PDA exista en Solana; confía en el verificador |
| Resolución revisada sin historial | Intentos append-only con `supersedes_attempt` y `correction_reason` | La política de aprobación de correcciones debe definirse operativamente |
| Borrado masivo con `TRUNCATE` | Triggers `BEFORE TRUNCATE` | El propietario de la tabla puede modificar triggers; no usarlo como rol de aplicación |

## Cifrado de secretos

La aplicación debe cifrar `{payload_canonical, salt}` con AES-256-GCM antes de insertarlo en `prediction_secrets`. El formato esperado de `sealed` es `nonce(12 bytes) ‖ ciphertext ‖ tag(16 bytes)`. La clave debe residir fuera de PostgreSQL, en un gestor de secretos; `key_id` identifica la clave usada. La implementación debe definir rotación, control de acceso, auditoría y recuperación antes de manejar datos reales.

El ciphertext no puede descifrarse ni validarse por PostgreSQL. El reveal contiene el payload y la sal después del cierre; PostgreSQL comprueba que el texto canónico corresponde al JSON y que el commitment coincide.

## Operación segura

- Las conexiones de servicios deben asumir los roles de mínimo privilegio y nunca usar al dueño del esquema.
- Las credenciales de login, rotación, copias cifradas y alertas de reveal pendiente se configuran al desplegar; no están resueltas por el DDL.
- La cadena de Solana es la autoridad sobre el momento del commit. El backend y PostgreSQL son defensas adicionales.
- Las pruebas PGlite no sustituyen pruebas de integración sobre la versión y configuración reales de PostgreSQL.
