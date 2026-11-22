# 0001 — Lenguaje del runtime y el backend

**Estado:** aceptada (2026-11-22)

## Contexto
Proyecto en solitario, con aprendizaje durante la construcción. Hay que elegir
un lenguaje para runtime, API, SDK y frontend.

## Decisión
TypeScript para runtime, API, jobs, SDK y frontend (Next.js). Rust solo para el
programa Anchor en Solana.

## Motivos
- Un solo lenguaje principal reduce el cambio de contexto.
- Los tipos se comparten con zod entre backend, frontend y SDK.
- El runtime pasa su tiempo esperando APIs de modelos, no calculando.
- El compilador detecta errores antes de ejecutar.

## Revisar cuando
El equipo crezca o el runtime necesite un rendimiento que TypeScript no dé.
