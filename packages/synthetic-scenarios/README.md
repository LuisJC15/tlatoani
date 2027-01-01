# Escenarios sintéticos · versión 1

Desde la raíz, con Node y pnpm del proyecto y las dependencias instaladas:

```sh
pnpm --filter @tlatoani/synthetic-scenarios demo
pnpm --filter @tlatoani/synthetic-scenarios test
```

La demo usa una semilla efímera nueva en cada ejecución. Imprime tres
instantáneas sintéticas en orden BTC, ETH, SOL. Los perfiles son ficticios y
usan unidades abstractas. Los identificadores públicos y las horas del
[ejemplo](src/fixture.ts) son datos de prueba.

Para repetir exactamente la salida, usar este vector público **solo en pruebas**:

```sh
node -e 'process.stdout.write(Buffer.alloc(32,17))' | pnpm --filter @tlatoani/synthetic-scenarios demo --seed-stdin
```

El comando espera 32 bytes binarios. Quien conozca la semilla y los
parámetros puede reconstruir la serie entera. Para una simulación privada,
el coordinador debe obtener 32 bytes aleatorios, conservarlos por separado
si necesita repetirla y evitar incluirlos en registros, argumentos de
proceso, UUID públicos o datos enviados a los agentes.

## Separación de datos

1. En el coordinador, `generateScenario(parameters, seed)` construye una
   serie inmutable para un solo perfil y mercado. Asignar un UUID público
   independiente por mercado y mantener el mismo para todas sus entregas.
   El coordinador conserva la serie completa en privado.
2. El coordinador determina el corte de decisión y llama a
   `snapshotAt(scenario, asOf)`. Se requiere `opens_at <= asOf < locks_at`.
   Una muestra entra si tanto `observed_at` como `available_at` son anteriores
   o iguales al corte. Sin observaciones disponibles se rechaza la consulta.
3. Entregar a cada agente **solo** la instantánea validada por el
   [contrato 4.1](../agent-runtime/README.md). Para el mismo escenario y
   corte se obtienen copias independientes con los mismos bytes canónicos.
   La huella se calcula sobre esos datos en 4.1. Ninguna salida incluye
   semilla, perfil, longitud total, futuro, votos, rivales o resultado.

El generador depende del runtime en una sola dirección. Esta separación de
módulos no aísla código hostil. Un futuro coordinador deberá controlar el
reloj y los accesos, sin dar a los agentes la serie completa ni permitirles
elegir el corte.

## Reproducción y límites

La [implementación](src/index.ts) valida versión, fuente, perfil, UUID,
tiempos UTC con segundos enteros y parámetros numéricos. `starts_at` permite
historia previa a la apertura. `step_seconds` y `delay_seconds` controlan el
intervalo entre muestras y su retraso de disponibilidad. Los límites técnicos
son 1 a 10 000 muestras y 1 a 1 000 000 000 unidades iniciales de precio.

Cada paso usa HMAC-SHA256 con la semilla privada, el dominio de versión y
el JSON canónico del perfil, mercado e instante. Los primeros dos enteros
de 32 bits en orden de red dan el movimiento acotado y el volumen. El precio
inicial es configurable y el siguiente permanece como mínimo en una unidad.
La duración total no interviene en las muestras anteriores. Los vectores
de referencia de los tres perfiles fijan el comportamiento de la versión 1.

El ejemplo usa cuatro horas de apertura. El intervalo de las muestras es
independiente de la frecuencia de las rondas. Quedan fuera de este paquete
el calendario de temporada, el horizonte del evento, los precios reales,
la resolución, el puntaje y las estrategias de agentes.
