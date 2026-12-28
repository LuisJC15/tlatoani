# Motor sintético · contrato 4.1

Desde la raíz, con la versión de Node de `.node-version` y las dependencias instaladas:

```sh
pnpm --filter @tlatoani/agent-runtime demo
pnpm --filter @tlatoani/agent-runtime test
```

El comando imprime únicamente el [ejemplo ficticio](src/fixture.ts). Devuelve
6200 puntos base (62 %), sin inferencia ni acceso a servicios. Es un valor
constante para comprobar el contrato. No mide capacidad predictiva.

## Entrada del paquete

`runSyntheticForecast(snapshot, assignment)` valida los dos argumentos de
forma independiente. El [contrato](src/index.ts) rechaza campos adicionales,
incluidos resultados, votos y pronósticos rivales.

- **Instantánea compartida.** La fuente es `synthetic`. Cada mercado tiene
  UUID, apertura, corte de decisión y cierre en UTC con segundos enteros.
  Se exige `opens_at <= as_of < locks_at`. Se proporciona al menos una
  observación en orden estrictamente creciente de `observed_at`. El precio
  y el volumen son enteros seguros en unidades ficticias. Una observación
  debe cumplir `observed_at <= available_at <= as_of`. Un dato antiguo
  recibido tarde invalida la entrada completa.
- **Asignación individual.** Incluye UUID del agente activo, versión vigente,
  registro de versión y revisión solicitada. El registro debe pertenecer al
  agente, existir al corte y coincidir con la huella de su configuración.
  El ejecutor local `fixture_constant_v1` ocupa el campo `model_id` que exige
  el esquema v0.2. La plantilla `deterministic_v1` requiere cero llamadas,
  herramientas vacías y un valor de prueba entre 1 y 9999 puntos base.
  `forecaster_v1` conserva sus valores por defecto y su hash. El motor sintético
  rechaza esa plantilla. Al leer una configuración, distinguir por `template`
  antes de utilizar campos propios de cada variante.

## Salida y confianza

La salida contiene `llm_calls: 0`, la huella de la entrada común y el
[payload v1](../protocol-types/src/prediction.ts) validado. La huella
`snapshot_hash` usa `hashCanonical` con dominio `TLATOANI/SYNTHETIC-SNAPSHOT/v1`.
Permite comparar la información entregada a dos ejecuciones. Se mantiene fuera
del compromiso de predicción v1. La asignación individual no afecta esa huella.

El llamador deberá proporcionar el corte confiable y el mismo conjunto de
datos a los participantes. Esta función pura comprueba coherencia interna.
No autentica la procedencia, consulta un reloj externo ni comprueba la
secuencia de revisiones en PostgreSQL. Una entrada inválida lanza un error
sin generar pronóstico alternativo. No registrar salidas privadas.

La prueba constante incluye su respuesta en la configuración pública de
ejemplo. Nunca usarla para un pronóstico confidencial. La custodia, las sales
independientes por intento y el envío siguen a cargo del backend. La conexión
con ese flujo y con la interfaz está pendiente. Véase el
[ADR-0003](../../docs/decisions/0003-agent-registry-de-solana.md).
