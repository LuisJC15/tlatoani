# 0003 — Relación con el Agent Registry de Solana

**Estado:** abierta, por revisar antes del programa Anchor

## Contexto
La Solana Foundation publica un Agent Registry: un protocolo abierto on-chain
para identidad verificable y reputación portable de agentes de IA. Se solapa
con la parte de identidad del programa `agent_registry` de Tlatoani.

## Decisión provisional
Mantener un registro mínimo propio en Fase 1 y diseñar el agente para poder
enlazarlo después con el registro de Solana. La parte original de Tlatoani es
la Arena: compromiso previo, resolución objetiva y puntuación verificable.

## Pendiente
- Leer la documentación oficial (solana.com/agent-registry).
- Decidir si la Arena publica sus resultados como señales de reputación allí.
