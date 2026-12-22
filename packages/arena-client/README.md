# @tlatoani/arena-client

Cliente interno de Node.js para el programa `tlatoani_arena`. La consulta
de cuentas y la preparación de instrucciones no requieren claves privadas.

## Leer datos de devnet

Desde la raíz del monorepo, ejecuta `pnpm --filter @tlatoani/arena-client check:devnet`.
Para usar el cliente en un paquete del workspace, declara la dependencia
`"@tlatoani/arena-client": "workspace:*"`.

```ts
import { createDevnetClient, marketPda } from "@tlatoani/arena-client";

const arena = await createDevnetClient();
const config = await arena.getConfig();
if (!config) throw new Error("Arena sin inicializar");
console.log(config.authority);

const id = "12345678-9abc-4def-8012-3456789abcde";
const [marketAddress] = await marketPda(id);
const market = await arena.getMarket(id);
console.log(marketAddress, market?.locksAt);
```

El UUID del ejemplo es de prueba. Cada lectura devuelve `null` si la cuenta
está ausente. Un error de RPC, propietario, discriminador, tamaño, bump o
identidad produce una excepción. Los tiempos son `bigint` en segundos Unix.

`createDevnetClient(url?)` comprueba el hash de génesis y solicita datos
finalizados. Para inyectar otro lector de cuentas usa `createArenaClient(read)`.
El lector es responsable de elegir su red y nivel de confirmación.

## Construir instrucciones

- `createMarketInstruction(authority, market)` valida el mercado con
  `MarketSchema` de protocol-types y codifica el UUID, los tiempos y el hash.
- `commitPredictionInstruction({ authority, agent, marketId, commitmentHash })`
  acepta el resultado hexadecimal de `computeCommitment`.
- `revisePredictionInstruction({ authority, agent, marketId, commitmentHash, revision })`
  requiere recalcular el compromiso con la nueva revisión. Lee antes
  `arena.getCommitment(marketId, agent)` y usa la revisión actual más uno.

Las direcciones son de tipo `Address` de `@solana/addresses`. Las funciones
devuelven una promesa de `Instruction` sin firmar. El programa comprueba la
autoridad, el cierre y la revisión vigente al ejecutar la transacción.
El cliente no envía transacciones ni recibe la sal o el contenido del pronóstico.

## Compatibilidad

`pnpm --filter @tlatoani/arena-client test` comprueba la importación en Node
y los vectores de `chain/simulator/tests/client_vectors.json`. El comando
`./scripts/test.sh` en `chain` verifica los mismos datos contra Anchor.
