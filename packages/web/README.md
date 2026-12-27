# Visor de ronda · revisión visual 04

Contrato del borrador de solo lectura. Una ficha de ronda contiene pregunta, instante de cierre UTC, historial público y una de dos vistas históricas. En la demo posterior al cierre, el servidor reproduce un porcentaje de ejemplo. En el lector PostgreSQL solo se muestra la última revisión con apertura verificada. En la vista anterior al cierre no existe el campo de probabilidad. El selector solo recorre un archivo ya cerrado. No autoriza publicar datos de mercados vivos.

La cabecera identifica el ejemplo sintético. El panorama de la ronda concentra la ilustración. Bajo él, el selector cambia el momento observado, la ficha muestra el pronóstico y el historial despliega las evidencias. En móvil se apilan en orden de lectura. Violeta identifica controles y pronóstico, ámbar queda reservado para advertencias. Sin resultados, ranking, wallet ni acciones de escritura.

Desde la raíz, con Node ≥24 y pnpm 11.1.2, ejecuta `pnpm install --frozen-lockfile` y `pnpm --filter @tlatoani/web dev`. Abre http://127.0.0.1:3000/?vista=antes y usa «Tras el cierre». Para probar el build usa `pnpm --filter @tlatoani/web build` seguido de `pnpm --filter @tlatoani/web start`.

Los tres registros son de devnet. El cierre es un instante programado. La simulación tardía no generó firma. La probabilidad procede del ejemplo de `packages/backend/scripts/round.mjs` y la verificación corresponde al registro histórico de la sesión 009. El visor no recalcula el compromiso ni consulta la cadena. En una integración en vivo el servidor deberá determinar la disponibilidad de la apertura independientemente de cualquier parámetro de navegación.

## Sistema visual de Tlatoani · sesión 014

Tomamos la jerarquía, la claridad de las acciones y la moderación del movimiento de [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/design-principles). Adaptamos de [Material 3](https://m3.material.io/) los roles de color, la escala de texto, los estados y el cambio de composición por espacio disponible. Son decisiones propias para web con HTML y CSS. No se requieren componentes ni recursos nativos.

- **Tokens** en [app/tokens.css](app/tokens.css). Surface, container y raised separan página, tarjetas y diálogos. On-surface y sus variantes ordenan texto, contexto y metadatos. Primary destaca probabilidad y selección. On-primary asegura el contraste del texto seleccionado. Warning queda reservado. Outline delimita controles y divider separa contenido. Space Grotesk utiliza display, headline, title, body y label en rem. Espaciados de 4 a 32 px en múltiplos de cuatro.
- **Ronda** en [app/page.tsx](app/page.tsx). Pregunta y reloj preceden a la ilustración decorativa. Con 34 rem disponibles en el contenedor se sitúa el arte al lado. La navegación enlaza vistas de archivo con marca y aria-current. El porcentaje textual es la fuente accesible de la barra. El sello pertenece al compromiso. El historial usa details y summary.
- **Acciones** en [app/actions.tsx](app/actions.tsx). Diálogos nativos con título, cierre y anuncio de copia. Los estilos comunes de reposo, puntero, pulsación, foco y selección se definen en [app/globals.css](app/globals.css). La flecha del historial solo transiciona si se admite movimiento.
- **Composición**. A partir de 37.5 rem de ventana se amplían las filas. A partir de 60 rem se muestran dos columnas. Estos umbrales responden al contenido del visor.

### Lista de comprobación al modificar el visor

- Recorrer con Tab, activar enlaces y desplegables con Enter. Probar el salto al contenido. Cerrar diálogos con Escape y comprobar que vuelve el foco.
- Mantener áreas de activación de al menos 48 × 48 px CSS. Identificar la selección sin depender del color. Revisar texto normal a 4.5:1 y señales visuales esenciales a 3:1 como mínimo.
- Probar movimiento reducido, texto ampliado y anchos contiguos a cada cambio de composición. Comprobar el recorte de la ilustración y las horas de las filas.
- Revisar ambas vistas y comprobar que la vista previa omite datos de apertura en HTML, RSC y JavaScript del cliente.

## Sesiones 015 y 017 · Lector de rondas en PostgreSQL

La ruta dinámica `/lectura` solo recibe datos mediante el módulo `@tlatoani/backend/round-reader` desde un componente de servidor. La demo 002 sigue en `/` y enlaza con la lectura desde la guía. El selector de la demo es independiente del lector.

Desde la raíz, con las dependencias instaladas, Node 26, pnpm 11 y PostgreSQL 16 con `initdb`, `pg_ctl` y `postgres` en PATH, deja libre el puerto 3131 y ejecuta:

```sh
pnpm --filter @tlatoani/web build
pnpm --filter @tlatoani/backend test:reader
pnpm --filter @tlatoani/backend test:reader --preview
```

El ejercicio crea un clúster efímero en un directorio privado de /tmp sin escucha TCP. Verifica las dos transacciones históricas de devnet con el CLI y RPC archivado. Sin comprobante externo, termina con el pronóstico oculto. Para comprobar la apertura, fija ARENA_ROUND_PROOF solo para el comando test:reader con la ruta absoluta al comprobante sintético de la ronda 001 fuera del repositorio. No lo copies a la aplicación, a public ni a variables NEXT_PUBLIC. Next recibe únicamente la ruta del socket como configuración de datos.

Abre http://127.0.0.1:3131/lectura en modo preview. Ctrl+C finaliza el ejercicio y retira el clúster. Sin --preview la prueba incluye una petición tras detener PostgreSQL. Para repetir, detén primero la vista previa. Un arranque de Next sin el ejercicio devuelve «Lectura no disponible» en esa ruta.

### Navegación y persistencia

| URL | Fuente y disponibilidad |
| --- | --- |
| `/lectura` o `/lectura?ronda=001` | Devnet archivada. Revisión final de la ronda 001, con cifra solo si se importó y verificó la apertura. |
| `/lectura?ronda=002` | Referencia histórica sin comprobante reproducible. La ronda figura como «No revelada» incluso si la conciliación confirma sus transacciones. El ejemplo visual en `/` no es una fuente para el lector. |
| `/lectura?ronda=local` | Mercado de prueba independiente con dos revisiones y aperturas sintéticas, sin evidencia de Solana. |

El identificador es una cadena de tres dígitos o el literal local. Los identificadores desconocidos, vacíos o duplicados no seleccionan otra ronda. La consulta parametrizada devuelve los códigos públicos del catálogo y el detalle de una sola selección, sin caché de respuestas. El botón de actualizar conserva la ronda.

La instalación de prueba en packages/backend/scripts/reader.sql captura cada transición pendiente → confirmada en la transacción de confirmación del backend. Las referencias se conservan por predicción, mercado, agente y revisión. El catálogo vincula cada código de archivo con un mercado y un agente. Las aperturas permanecen en las tablas de v0.2. No hay lectura de comprobantes desde Next. El ejercicio reinicia PostgreSQL sobre el mismo directorio y compara el estado público sin reimportar. Terminar la sesión destruye el clúster. No hay migración para datos anteriores al trigger.

### Frontera de confianza

- El sembrador escribe solo dentro del clúster desechable. El verificador autentica la evidencia archivada. La captura en PostgreSQL depende de las atribuciones de confirm_prediction. El visor tiene un rol distinto, sin permisos sobre tablas base, y ejecuta un SELECT de la vista con barrera de seguridad.
- La vista compara final_predictions con el registro de referencia, excluye revisiones posteriores no fallidas y comprueba el reloj de PostgreSQL, la fecha de apertura, las referencias y el hash. Los triggers de v0.2 y el verificador del backend siguen controlando confirmaciones y aperturas. La vista no abre secretos.
- El DTO distingue archivo, prueba local y referencia sin apertura. Solo el archivo lleva firma, instante de confirmación y slot. Solo incluye la probabilidad en la variante revelada. No se envían filas crudas, claves, sales, justificaciones ni datos de custodia.
- El rol, el socket con autenticación de confianza local y las tablas de prueba son exclusivos del entorno aislado. No instalar el SQL en bases compartidas. La [conciliación manual](../backend/RECOVERY.md#conciliar-el-archivo-con-devnet) consulta devnet desde un proceso independiente y muestra la fecha de comprobación en el visor. Siguen pendientes el descubrimiento de nuevas rondas y la autenticación de producción.
