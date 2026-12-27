# Visor de ronda · revisión visual 04

Contrato del borrador de solo lectura. Una ficha de ronda contiene pregunta, instante de cierre UTC, historial público y una de dos vistas históricas. El servidor solo añade la probabilidad de la última revisión si hay evidencia de apertura verificada. En la vista anterior al cierre no existe el campo de probabilidad. El selector solo recorre un archivo ya cerrado. No autoriza publicar datos de mercados vivos.

La cabecera identifica el ejemplo sintético. El panorama de la ronda concentra la ilustración. Bajo él, el selector cambia el momento observado, la ficha muestra el pronóstico y el historial despliega las evidencias. En móvil se apilan en orden de lectura. Violeta identifica controles y pronóstico, ámbar queda reservado para advertencias. Sin resultados, ranking, wallet ni acciones de escritura.

Desde la raíz, con Node ≥24 y pnpm 11.1.2, ejecuta `pnpm install --frozen-lockfile` y `pnpm --filter @tlatoani/web dev`. Abre http://127.0.0.1:3000/?vista=antes y usa «Tras el cierre». Para probar el build usa `pnpm --filter @tlatoani/web build` seguido de `pnpm --filter @tlatoani/web start`.

Los tres registros son de devnet. El cierre es un instante programado. La simulación tardía no generó firma. La probabilidad procede del ejemplo de `packages/backend/scripts/round.mjs` y la verificación corresponde al registro histórico de la sesión 009. El visor no recalcula el compromiso ni consulta la cadena. En una integración en vivo el servidor deberá determinar la disponibilidad de la apertura independientemente de cualquier parámetro de navegación.
