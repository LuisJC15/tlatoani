# 0002 — Compromiso de predicciones y formato de datos

**Estado:** aceptada (2026-11-22)

## Decisión
- Cada predicción se registra como un compromiso (commit-reveal):
  `commitment = sha256("TLATOANI/PRED/v1" || JSON canónico del payload || sal)`.
  La sal es aleatoria, de 32 bytes, distinta por predicción y secreta hasta el cierre.
- El hash impide cambiar la predicción después (compromiso). La sal impide
  adivinarla antes del cierre probando las 9999 probabilidades (ocultamiento).
- Probabilidades en puntos base enteros (1 a 9999).
- Todo lo que se hashea usa solo enteros. Los decimales se guardan como entero
  y escala (20.1234 = 201234 con escala 4).
- JSON canónico: claves ordenadas en todos los niveles, sin espacios.
- Fechas en ISO 8601 UTC (terminan en Z).
- Las reglas de la temporada (`rules_hash`) y la especificación de resolución de
  cada mercado (`spec_hash`) se hashean y se fijan antes de abrir.
- Orden obligatorio de un mercado: `opens_at < locks_at <= observe_at <= resolves_at`.
- Un mercado sin predicción se puntúa con `missing_p_yes_bps` (5000 = Brier 0.25),
  para que no convenga responder solo los mercados fáciles.
- Fase 1: solo mercados binarios y solo pronósticos. El trading simulado va después.

## Consecuencias
- Cualquier otra implementación (SDK de Python, programa Anchor) debe reproducir
  los valores de referencia de los tests. Si el formato cambia, se crea una
  versión nueva del dominio (por ejemplo `TLATOANI/PRED/v2`).
- El esquema SQL (`docs/arena_schema_v0.2.sql`) y los esquemas zod deben
  mantenerse alineados.
