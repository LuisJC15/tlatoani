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
