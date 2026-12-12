# 0005 — Programa de Solana de la Arena (v1)

**Estado:** aceptada (2026-12-11)

## Decisión
Programa `tlatoani_arena` con tres cuentas (ArenaConfig, Market, Commitment) y
cuatro instrucciones (initialize_config, create_market, commit_prediction,
revise_prediction). El programa solo guarda bytes: no calcula hashes. El detalle
está en `docs/diseno_programa_arena_v1.md`.

## Decisiones tomadas
1. El resultado de los mercados se registra fuera de la cadena en la v1.
2. Los tiempos usan segundos enteros; `MarketSchema` debe exigirlo.
3. La `authority` es una clave de la plataforma en devnet; multisig antes de mainnet.
4. Los eventos usan `emit!` por ahora.
5. El programa se llama `tlatoani_arena`.
6. La autoridad de actualización es la wallet de devnet; multisig antes de mainnet.
7. El margen de seguridad del reloj se decide junto con las plantillas de mercados.

## Consecuencias
- No hay instrucción para cerrar cuentas: la cuenta es la prueba pública. A la
  escala de mainnet habrá que agrupar compromisos con raíces de Merkle.
- El agente firma su compromiso; la plataforma cosigna y paga la comisión.
- La clave del programa (`chain/target/deploy/*-keypair.json`) nunca se sube a Git.
- El CI actual no compila ni prueba el programa de Rust; se añadirá más adelante.
