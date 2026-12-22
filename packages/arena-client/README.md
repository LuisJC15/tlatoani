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
Las instrucciones de predicción reciben únicamente el compromiso calculado.

## Firmar y simular en devnet

`prepareDevnetTransaction` acepta la clave de autoridad como `CryptoKeyPair`
y una acción de Arena. Verifica el génesis de devnet, firma con un blockhash
reciente y simula con verificación de firmas en el RPC público de devnet.

```ts
import { prepareDevnetTransaction } from "@tlatoani/arena-client";

const tx = await prepareDevnetTransaction(authority, {
  kind: "commit", agent, marketId, commitmentHash,
});
console.log(tx.signature, tx.unitsConsumed);
// Solo al decidir enviar, usa await tx.sendAndConfirm().
```

Para crear usa `{ kind: "create", market }`. Para revisar usa `kind: "revise"`
y añade `revision`. La autoridad paga y el agente firma con una clave distinta.
El envío explícito reutiliza los bytes simulados y espera la finalidad.
Conserva la firma antes del envío. Si el RPC pierde la respuesta, consulta
la firma y la cuenta antes de generar otra transacción. Un timeout deja el
resultado pendiente. La simulación entrega al RPC una transacción firmada
que se puede transmitir mientras siga vigente.

## Ronda sintética opcional

Desde `packages/arena-client`, el comando siguiente **gasta SOL de prueba**
y crea un mercado y un compromiso permanentes en devnet. Usa exclusivamente
una clave de prueba autorizada. Cada ejecución crea otro mercado.

```sh
node scripts/round-devnet.ts --send-devnet "$HOME/.config/solana/tlatoani-devnet-keypair.json"
```

El script genera una clave efímera de agente y dos pronósticos sintéticos.
Comprueba los estados finalizados y espera al cierre. Simula una revisión
tardía, exige el error MarketLocked y vuelve a verificar la cuenta. Escribe
el progreso en stderr y la evidencia JSON en stdout tras el cierre, incluidos
los datos sintéticos y sus sales. No se almacenan claves del agente. Si se
interrumpe antes del cierre, se pierden la clave y los datos para revelar.
Este ejercicio queda fuera de la CI y no calcula resultados ni puntuaciones.

## Compatibilidad

`pnpm --filter @tlatoani/arena-client test` comprueba la importación en Node
y los vectores de `chain/simulator/tests/client_vectors.json`. El comando
`./scripts/test.sh` en `chain` verifica los mismos datos contra Anchor.
