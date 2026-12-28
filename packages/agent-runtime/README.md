# Motor sintético · contrato 4.1 y estrategias 4.3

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
  La plantilla `deterministic_v1` exige cero llamadas y herramientas vacías.
  El campo `model_id` identifica al ejecutor. Solo `fixture_constant_v1`
  admite una probabilidad configurada. Ocelote y Quetzal la calculan.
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

## Estrategias sintéticas · 4.3

```sh
pnpm --filter @tlatoani/synthetic-scenarios strategies
```

El [ejemplo local](../synthetic-scenarios/src/strategies-demo.ts) reproduce el
vector público de 4.2. El coordinador genera las series y entrega a los dos
agentes la misma instantánea inmutable por mercado. Comprueba la igualdad de
`snapshot_hash` antes de imprimir la comparación. Las estrategias reciben
únicamente los puntos disponibles al corte. No leen la semilla, el nombre
del activo, votos, resultados ni pronósticos ajenos.

Cada agente del ejemplo tiene su propio UUID, registro de versión y
`config_hash`. El identificador del modelo fija el algoritmo y los pesos.
Cambiar cualquiera de ellos requiere otro identificador y otra versión de
configuración. La huella identifica la configuración declarada y por sí sola
no certifica la ejecución del código.

### Cómo leer los valores

En este ejercicio, una señal por encima de 5000 puntos base expresa un sesgo
alcista en unidades ficticias. Los pesos son parámetros ilustrativos sin
calibración. No se define un horizonte, un evento de mercado ni un criterio
de resolución. Sin resultado válido no se puede concluir qué agente acertó.

| Perfil de prueba | Ocelote v1 | Quetzal v1 |
| --- | ---: | ---: |
| BTC | 3320 | 5786 |
| ETH | 4804 | 5326 |
| SOL | 5336 | 4357 |

En BTC, las cinco observaciones son 500, 498, 495, 495 y 492. Ocelote
prolonga la caída. Quetzal observa que 492 está por debajo de la media
anterior de 497 y que el volumen final de 14 supera la media anterior
de 8,25. Por eso asigna más peso a un posible rebote.

### Cálculo de los dos modelos

Las [funciones v1](src/strategies.ts) usan todas las muestras entregadas,
ordenadas por instante de observación, con el mismo peso por muestra.
Los cálculos usan enteros de precisión arbitraria y truncan cada ajuste
hacia cero. Así, reflejar los precios conservando los volúmenes produce
dos probabilidades complementarias. Los ajustes mantienen el resultado
entre 3000 y 7000 puntos base dentro del intervalo 1–9999 del protocolo.

**Ocelote** (`ocelote_v1`) considera el recorrido total (suma de cambios
absolutos), el desplazamiento entre extremos y el último cambio. Si el
recorrido es cero devuelve 5000. El paso medio es el recorrido dividido
entre el número de cambios. El volumen no interviene.

```text
tendencia = truncar(1200 × desplazamiento / recorrido)
impulso   = truncar(800 × último cambio / (paso medio + |último cambio|))
p_yes_bps = 5000 + tendencia + impulso
```

**Quetzal** (`quetzal_v1`) compara el último precio y volumen con sus
respectivas medias previas, que excluyen el punto final. El rango incluye
todos los precios. Si el rango, el último volumen o la media anterior de
volumen son cero, devuelve 5000.

```text
desviación = (media previa de precio − último precio) / rango
peso       = último volumen / (último volumen + media previa de volumen)
p_yes_bps  = 5000 + truncar(2000 × desviación × peso)
```

Ambas heurísticas necesitan al menos dos muestras para comparar valores.
Con una sola se interrumpe el cálculo. Las entradas vacías, nulas, fuera
de ventana o con campos no autorizados se rechazan antes de la estrategia.
El valor neutral solo corresponde a entradas válidas sin señal. El ejemplo
constante de 4.1 conserva su comportamiento con una muestra. El tratamiento
competitivo de fallos o ausencias queda pendiente.
