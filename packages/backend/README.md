# Verificador de predicciones en devnet

Desde la raíz del monorepo, con Node y pnpm del proyecto, PostgreSQL 15+ y el
esquema v0.2 de Arena. Configura PGHOST, PGPORT, PGDATABASE y PGUSER para
una base de desarrollo. Usa un login dedicado sin privilegios de propietario,
con permiso para asumir únicamente arena_chain. Gestiona las credenciales
fuera del repositorio.

```sh
pnpm --filter @tlatoani/backend verify <uuid-de-predicción>
```

La fila debe tener firma, agente registrado y mercado con PDA. El comando
comprueba la especificación, la revisión anterior, la ventana de tiempo,
las cuentas finalizadas y el mensaje v0 de una sola acción del cliente.
Valida las firmas de la autoridad y el agente. La revisión histórica se
comprueba con su transacción porque la PDA solo conserva el último hash.
El RPC público de devnet aporta la finalidad, el slot y el tiempo del bloque.

El comando devuelve JSON tras comprobar la persistencia mediante
confirm_prediction. Repetirlo vuelve a consultar la red y exige los mismos
datos guardados. Si falta evidencia o el RPC falla, revisa la firma antes
de reintentar. El comando nunca envía transacciones ni declara fallos
definitivos. Tampoco lee secretos ni verifica la apertura del compromiso.

## Reproducción aislada

```sh
pnpm --filter @tlatoani/backend test:devnet
```

Requiere initdb y pg_ctl en PATH y acceso al historial público de devnet.
El script crea un clúster temporal en un directorio privado con socket Unix
sin TCP. Carga el DDL, reproduce la ronda sintética 001 y ejecuta el CLI
con un login restringido. Solo la sesión que inserta datos simula la hora
de apertura mediante replay.now(). La prueba comprueba concurrencia,
rechazo, reintentos, tiempos y selección final. Al terminar elimina el
clúster de prueba. Los tests de pnpm test usan comprobantes guardados y
no necesitan red ni servidor PostgreSQL.

## Custodia y revelación de desarrollo

Cada proceso usa un login distinto, miembro de un único rol de servicio.
Usa el DDL actualizado en una base nueva de pruebas. Las bases existentes
requieren actualizar la función prediction_reveals_validate antes de operar.

1. Con arena_app, configura ARENA_PUBLIC_KEY con la ruta del PEM público
   SPKI RSA de 3072 bits. Pasa un único PredictionPayload por entrada estándar
   a `pnpm --filter @tlatoani/backend store`. Evita argumentos, historial de
   shell y archivos en claro. Devuelve id, revisión y compromiso. Un intento
   repetido se rechaza por el índice de revisiones. Si se pierde la respuesta,
   consulta el intento pendiente antes de reintentar.
2. El firmante debe enviar el compromiso y guardar commit_tx en esa fila.
   El comando store termina antes de este paso. Con arena_chain ejecuta verify
   como se describe arriba.
3. Con arena_revealer, configura ARENA_KEY_DIR en un directorio privado
   fuera del repositorio. Cada clave privada PEM tiene permisos 0600 y
   nombre formado por el SHA-256 hexadecimal del DER público SPKI seguido
   de .pem. Ejecuta `pnpm --filter @tlatoani/backend reveal <uuid>`.
   Solo se imprime la confirmación de la revelación. La solicitud de clave
   emite un evento de auditoría con la huella pública y hora por stderr.
   El resultado visible queda en prediction_reveals y final_predictions.

Cada intento cifra la sal aleatoria de 32 bytes y el JSON canónico con
AES-256-GCM. El formato v1 guarda un byte de versión, la clave de datos
envuelta mediante RSA-OAEP con SHA-256 (384 bytes), nonce de 12 bytes,
texto cifrado y etiqueta de 16 bytes. El contexto autenticado incluye
dominio, UUID del intento, compromiso e identificador de clave.
Al rotar la pública se conservan las privadas anteriores hasta conciliar
sus intentos. El adaptador de archivos es local. El despliegue requiere
aislar procesos, gestionar y auditar las claves y evitar el registro de
parámetros SQL y de la entrada estándar.

El revelador comprueba el cierre en PostgreSQL y Clock de Solana. Lee las
cuentas en el mismo estado finalizado, exige la última revisión en ambas
fuentes y vuelve a verificar mensaje, firmas, slot y tiempo. Si hay una
revisión superior pendiente, conciliarla primero. Ante HTTP 429 se reintenta
más tarde. Un reintento válido comprueba también el contenido ya revelado.

### Reproducción de la ronda cerrada

Para ampliar test:devnet, configura ARENA_ROUND_PROOF con la ruta externa
del comprobante sintético Ronda-001-devnet.json de la sesión 006. No añadas
el archivo al repositorio. Las sales históricas son necesarias para abrir
los hashes originales. El script genera claves temporales, cifra cada intento
histórico con su sal original y ejecuta verify y reveal. Prueba store por
separado con una sal nueva en un mercado local. Sin el comprobante externo
se ejecutan la prueba de store y las verificaciones públicas de la sesión 007.

## Ronda sintética automatizada

Desde la raíz del repositorio, con initdb y pg_ctl en PATH, ejecuta primero
la variante local. Arranca un clúster nuevo por socket privado y comprueba
la custodia, el rechazo de duplicados y saltos, el intento de revelación
pendiente y el cierre del mercado. No hay conexión a Solana en este modo.

```sh
pnpm --filter @tlatoani/backend round --local
```

Para lanzar una ronda nueva con SOL de prueba, asigna a ARENA_DEVNET_AUTHORITY
la ruta de la clave de prueba de Arena. No pases su contenido. Cada ejecución
crea cuentas y consume saldo de devnet. El comando emite eventos JSON con
identificadores, firmas, hashes y resultados. Evita redirigirlos a Git.

```sh
pnpm --filter @tlatoani/backend round --send-devnet "$ARENA_DEVNET_AUTHORITY"
```

El cliente comprueba el génesis, el ejecutable sBPF v3, la autoridad, el
reloj y el saldo de prueba. La huella del despliegue está fijada en
packages/arena-client/src/devnet.ts. El mínimo de 0,01 SOL de prueba y la
ventana de 100 segundos son parámetros del ejercicio.

La ronda crea un mercado sintético y coteja su cuenta finalizada antes de
abrirlo en PostgreSQL. Usa roles separados para crear, confirmar y revelar.
El firmante carga el compromiso desde la base por UUID y clave del agente.
La simulación usa el mensaje sin firmas. El cliente verifica las firmas
localmente. La reserva en PostgreSQL vuelve a exigir que el agente siga
activo, su versión sea la vigente y el mercado esté abierto antes de enviar.
La llamada
a submitStored requiere una conexión en autocommit. Un reintento devuelve
la firma guardada aunque todavía esté pendiente. Solo verifyPrediction
confirma el resultado. Si se pierde la respuesta, se consulta la firma.
Una caída entre la reserva y el envío exige reconciliar su expiración antes
de marcar el intento como fallido.

Tras el cierre se exige MarketLocked en simulación sin enviar la revisión 3.
Se comprueba que la cuenta conserva la revisión 2, se revela una sola fila
y se compara su compromiso con Solana. Las claves de agente y custodia son
efímeras. La base se elimina al terminar incluso ante error. Conserva la
salida pública para diagnóstico. No se puede reanudar una ejecución
interrumpida con esta base temporal. El ejercicio no resuelve ni puntúa.

## Recuperar un intento tras reiniciar

Cuando el proceso perdió el UUID del intento, cada servicio puede localizarlo
mediante los UUID del mercado y del agente. Configura el login de arena_chain
para el primer comando y el de arena_revealer para el segundo.

```sh
pnpm --filter @tlatoani/backend verify --latest "$MARKET_ID" "$AGENT_ID"
pnpm --filter @tlatoani/backend reveal --latest "$MARKET_ID" "$AGENT_ID"
```

Se selecciona la revisión más alta entre los intentos pendientes y confirmados.
El verificador usa la firma persistida. No genera una predicción ni envía
transacciones. Si falta la firma o el RPC no la reconoce, investiga el estado
antes de reintentar. El revelador se detiene si queda una revisión pendiente
y vuelve a comprobar el cierre y la evidencia incluso al repetir la apertura.
La recuperación requiere que sobrevivan PostgreSQL y el archivo de la clave
correspondiente a key_id. No requiere la clave de firma del agente.

### Prueba de reinicio sin red

Con initdb y pg_ctl en PATH, desde la raíz del repositorio, ejecuta
`pnpm --filter @tlatoani/backend test:restart`. Esta variante precarga solo en
los procesos de prueba un transporte local con mensajes firmados y cuentas de
la ronda 001. La finalidad y el reloj se simulan. Se bloquea el UPDATE dentro
de la transacción, se termina su proceso antes del COMMIT y se reinicia el
clúster privado conservando sus archivos. Un proceso nuevo concilia la firma.

Para incluir la apertura y el segundo reinicio configura ARENA_ROUND_PROOF
con la ruta del comprobante sintético cerrado de la sesión 006 fuera de Git.
La prueba retira y restaura el mismo PEM temporal, ejecuta aperturas
concurrentes, reinicia y compara estado, firmas, tiempos y huellas del cifrado.
Sin el comprobante, el comando anuncia que omite la apertura. La destrucción
final del clúster y del PEM es deliberada. La ronda efímera de la sesión 009
no conserva su directorio al salir.

El adaptador de archivos es para desarrollo. Antes de producción faltan un
gestor externo con aislamiento por servicio, auditoría duradera, rotación y
revocación, pruebas de restauración conjunta de claves y copias cifradas de
PostgreSQL, y conciliación de firmas reservadas que nunca llegaron a la red.

## Custodia sintética de Ocelote y Quetzal sin red

Desde la raíz, con las dependencias del workspace instaladas y los binarios
de PostgreSQL 16 en el PATH, ejecuta como usuario sin privilegios de administrador

```sh
pnpm --filter @tlatoani/backend test:agents
```

La prueba crea un clúster desechable con socket Unix privado y carga el esquema
v0.2 junto con `scripts/agent-pairs.sql`. La extensión pertenece al laboratorio.
No requiere credenciales, recibos privados, un validador ni una base existente.
Las claves viven en memoria. El proceso bloquea conexiones TCP y sustituye el
transporte RPC por un simulador que deriva las cuentas de los mensajes firmados.

`storeSyntheticPair` en `src/agent-pair.ts` usa una conexión dedicada de
`arena_app` sin transacción activa. El coordinador identifica el mercado y fija
las dos versiones. Los agentes reciben el mismo corte sintético. El adaptador
guarda ambos sobres en una transacción y devuelve solo identificadores, revisiones
y compromisos. La huella del corte es un control local de consistencia. El
compromiso v1 sigue cubriendo exclusivamente el payload canónico y su sal.

Durante la ventana abierta, repetir la última revisión con el mismo corte y
versiones recupera los dos recibos. Una divergencia o un intento fallido bloquea
la reutilización. La firma y la conciliación se realizan por agente. Si se pierde
una respuesta, se verifica la firma persistida antes de considerar cualquier
nuevo intento. El laboratorio reinicia PostgreSQL dos veces y comprueba la
apertura de la última revisión válida al cierre. Conserva el proceso de prueba,
las claves y el simulador en memoria durante ambos reinicios. El ejercicio cubre
firmas y compromisos locales. La finalidad y el reloj de Solana son simulados.

## Resolución sintética y Brier reproducible

Con los mismos requisitos locales de `test:agents`, ejecutar desde la raíz

```sh
pnpm --filter @tlatoani/backend test:brier
```

El ejercicio crea su propio PostgreSQL temporal. Usa el vector público de
escenarios 4.2 con fechas trasladadas al reloj del laboratorio. Solo en esta
prueba, cuatro observaciones independientes de control (501, 500, 499, 502)
se comparan con un umbral ficticio de 500 mediante `gt`. La igualdad produce
NO. Estas unidades abstractas y las dos rondas BTC, una ETH y una SOL sirven
para comprobar el algoritmo. Carecen de valor como evaluación de mercado.

El coordinador fija el SHA-256 del JSON canónico de cada observación antes de
recibir pronósticos. La huella se guarda fuera de los permisos del escritor.
Los agentes reciben únicamente sus instantáneas. Tras `resolves_at`, el
resolutor verifica el vínculo con mercado, especificación, serie y fecha,
evalúa la regla y registra el dato y el resultado en `resolutions`. Un intento
previo incompatible detiene el ejercicio. No se hacen correcciones automáticas.

El cálculo vuelve a verificar la evidencia firmada con el simulador local de
4.4, el compromiso revelado y la resolución vigente. Para una probabilidad
en puntos base y un resultado binario y, la fracción exacta es
`(bps - 10000*y)² / 100000000`. Se almacena con ocho decimales en la tabla
privada `synthetic_brier`, ligada a la predicción y a la resolución. La tabla
general `prediction_scores` requiere además una puntuación logarítmica que
queda fuera del ejercicio. El script SQL del laboratorio solo se carga en
el clúster desechable.

El informe de prueba distingue `unresolved`, `missing`, `pending`,
`unrevealed` y `scored`. Solo este último incluye un Brier. Se comprueba la
cobertura con un control resuelto sin predicciones y otro anulado. No se
imputan puntos, ni se consultan votos o calculan clasificaciones.

Los ocho valores esperados son reproducibles. Las claves, firmas, sales,
identificadores de intento y fechas cambian entre ejecuciones. El reinicio
conserva la base durante la prueba y al terminar se elimina el clúster.

## Temporada matemática sintética v1

Desde la raíz, con las dependencias del workspace instaladas, usar

```sh
pnpm --filter @tlatoani/backend season
pnpm --filter @tlatoani/backend season --seed=18
pnpm --filter @tlatoani/backend season --gaps
pnpm --filter @tlatoani/backend test:season
```

Los tres primeros comandos usan Node sin red ni base de datos. El último
requiere PostgreSQL local como `test:brier`. Todas las semillas son públicas
de prueba (enteros sin signo de 32 bits, 17 por defecto). No introducir
secretos. El laboratorio no firma ni publica el registro matemático.

### Diseño del ejercicio

El calendario aprobado abarca 30 días con intervalos de cuatro horas. En este
ejercicio cada intervalo abre tres perfiles ficticios independientes, BTC, ETH
y SOL. Cada trayectoria comienza de nuevo con 500 unidades. El calendario y
los identificadores son estables entre semillas. El manifiesto y la huella
del registro distinguen las ejecuciones.

El generador v1 produce 17 observaciones cada 15 minutos, de 0 a 16. Los
regímenes se fijan por bloques de 45 intervalos. A la unidad de precio del
punto i se le suma 0, i, −i o 4 × (i mod 2), respectivamente. No se modifica
el volumen. Ambas estrategias v1 reciben el mismo corte inmutable de 13
puntos, sin el resto de la serie, semilla, resultados, rival ni votos.
El corte es a las tres horas, el cierre virtual a las tres horas y cuarto y
la observación a las cuatro horas. La pregunta de prueba es si el último
valor supera estrictamente el del corte. Una igualdad produce NO. La
multiplicidad, estos tiempos relativos, el evento y los regímenes son
parámetros del laboratorio. Las trayectorias no modelan activos reales.

La resolución y el Brier por observación reutilizan 4.5. Las sumas se guardan
en cienmillonésimas enteras. Las medias se redondean una vez a ocho decimales,
con las mitades hacia arriba. Cada agente tiene su propia cobertura. El bloque
`paired` solo compara eventos resueltos con ambos pronósticos y usa 50 % como
referencia constante. En `--gaps` faltan el primer pronóstico BTC de Ocelote,
el segundo ETH de Quetzal y ambos del cuarto BTC. El tercer SOL queda sin
resolver. No se imputa Brier. La diferencia con el valor para faltantes de
ADR-0002 queda pendiente antes de cualquier clasificación formal.

### Auditoría y reinicio

`--audit` emite JSONL canónico, una línea por mercado. El resumen incluye
el hash de dominio `TLATOANI/LAB-LEDGER/v1` sobre el objeto con `manifest`
y `rows`. Para recuperar una salida interrumpida se requieren las líneas
completas en orden desde la primera y las mismas opciones. El proceso regenera
el ejercicio y compara cada línea antes de emitir únicamente el sufijo.
Usar archivos separados para la entrada y la salida. Ejemplo desechable

```sh
dir=$(mktemp -d)
pnpm --filter @tlatoani/backend season --audit > "$dir/total.jsonl"
head -n 211 "$dir/total.jsonl" > "$dir/parcial.jsonl"
pnpm --filter @tlatoani/backend season --resume < "$dir/parcial.jsonl" > "$dir/resto.jsonl"
cat "$dir/parcial.jsonl" "$dir/resto.jsonl" | cmp - "$dir/total.jsonl"
```

El registro permite reproducir el experimento. No autentica una fuente externa.
El test de integración toma el primer intervalo de cada régimen, rota los
perfiles y traslada los tiempos al reloj de PostgreSQL. Conserva observaciones,
umbral y resultado, comprime la espera final y observa al cierre. Solo esos
cuatro mercados recorren custodia, firmas y apertura con RPC simulado.
