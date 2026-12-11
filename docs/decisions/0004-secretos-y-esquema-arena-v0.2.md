# 0004 — Secretos, reveal y esquema de Arena v0.2

**Estado:** aceptada para la especificación de Fase 1 (2026-11-22)

## Contexto

La versión v0.1 almacenaba payload y sal de predicción en claro en `predictions`, dejaba mutables metadatos que afectaban el ranking y no permitía corregir una resolución final sin reescribir el historial. La revisión documentada en [correcciones_esquema_v0.2.md](../correcciones_esquema_v0.2.md) incluye pruebas del DDL con PGlite.

## Decisión

- `docs/arena_schema_v0.2.sql` sustituye a v0.1 como esquema de referencia; no hay datos desplegados que migrar.
- `predictions` conserva metadatos y commitment. El payload canónico y la sal se cifran en `prediction_secrets` fuera de la base de datos y se publican en `prediction_reveals` después del cierre.
- PostgreSQL valida al revelar la forma del payload, sus referencias, el JSON canónico y el hash SHA-256 del commitment.
- Las confirmaciones son transiciones controladas; un verificador externo valida Solana antes de llamar a `confirm_prediction()`.
- Las resoluciones son append-only. El intento válido más reciente es el vigente; las correcciones apuntan al intento anterior y justifican el cambio.
- Mercados y temporadas quedan congelados al abrir; los permisos de servicio son de mínimo privilegio.
- Separación de funciones: el curador crea borradores de mercado; solo el verificador de cadena puede abrirlos y fijar `onchain_pda`, después de comprobar que existen en Solana.

## Consecuencias

- El runtime futuro debe implementar cifrado AES-256-GCM, gestión y rotación de claves, reveal y verificación de cadena.
- El DDL no sustituye la seguridad operativa: el propietario puede desactivar triggers. Servicios nunca se conectan como propietario.
- Antes de producción se ejecutarán pruebas contra PostgreSQL real y se configurarán credenciales/roles de login.
- El ranking completo y la ejecución de resolución siguen fuera de esta decisión.
