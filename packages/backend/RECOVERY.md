# Recuperación del lector histórico local

Laboratorio de datos sintéticos en macOS o Linux con Node 26, pnpm 11 y PostgreSQL 16. Usa copias privadas de una instantánea de lectura y un único operador local de confianza. No lo apuntes a una base compartida. El comando no acepta servidores, cadenas de conexión, PGDATA ni dumps externos.

## Preparar

Desde la raíz del repositorio, configura PATH para que initdb, postgres, pg_ctl, pg_dump y pg_restore pertenezcan a la misma instalación de PostgreSQL 16. Para el entorno preparado en la sesión 018 se puede usar la siguiente ruta sin cambiar la configuración global del shell.

```sh
cd ~/tlatoani
export PATH="$HOME/.local/share/tlatoani-labs/pg16.16/bin:$PATH"
pg_dump --version
pg_restore --version
pnpm install --frozen-lockfile
pnpm --filter @tlatoani/web build
```

El build solo es necesario para el visor. Los comandos de base de datos funcionan sin Next en ejecución. Los datos se guardan en `~/.local/share/tlatoani-labs/<nombre>/data`. Usa nombres nuevos de 1 a 40 caracteres, empezando con una letra minúscula y continuando con minúsculas, dígitos o guiones. El comando rechaza directorios existentes como destinos.

## Crear y reabrir

```sh
pnpm --filter @tlatoani/backend db:local init ejemplo
pnpm --filter @tlatoani/backend db:local check ejemplo
pnpm --filter @tlatoani/backend db:local check ejemplo
```

Solo init prepara el esquema y ejecuta el verificador con RPC archivado. Si dispones del comprobante sintético privado de 001, puedes anteponer `ARENA_ROUND_PROOF="/ruta/privada/al/comprobante"` únicamente a init usando un nombre nuevo. Sin comprobante, 001 queda oculta. La 002 permanece sin apertura. La prueba sintética independiente de dos revisiones muestra 37 %.

Cada check lanza PostgreSQL, lee el clúster existente y lo detiene. La identidad del clúster y las huellas del registro y del DTO se verifican contra cluster.json. El comando comprueba permisos y altera temporalmente dos referencias en una transacción que revierte para comprobar los casos de fallo. No repite la siembra ni envía transacciones.

## Copiar y restaurar

```sh
pnpm --filter @tlatoani/backend db:local backup ejemplo respaldo
pnpm --filter @tlatoani/backend db:local restore recuperado respaldo
pnpm --filter @tlatoani/backend db:local check recuperado
pnpm --filter @tlatoani/backend db:local preview recuperado
```

- backup ejecuta [pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html) en formato personalizado. Conserva juntos arena.dump y backup.json en su directorio privado. El manifiesto contiene SHA-256 y las huellas de comparación. Detecta cambios accidentales. No autentica el origen frente a quien pueda reemplazar ambos archivos.
- restore acepta solo una copia propia de confianza. [pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html) puede ejecutar código de la fuente. Antes de restaurar se verifican los permisos y la suma. Se usa un directorio nuevo, initdb y otro identificador de sistema. Se recrean los roles y las membresías conocidos porque pg_dump no guarda los roles globales. Se restauran objetos, propietarios y permisos en una transacción con salida al primer error.
- Se comparan contenido de tablas públicas, atributos y membresías de roles, privilegios de columnas y funciones y la proyección pública de las tres entradas. Se prueba un login web_reader independiente, de solo lectura, sin permisos sobre tablas privadas, funciones de confirmación o cambio al rol de apertura. Solo se escribe cluster.json si el destino supera las validaciones. Las huellas están pensadas para este conjunto pequeño y fijo de datos. Una modificación legítima también exige generar una nueva instantánea validada.
- preview usa [el lector local](http://127.0.0.1:3131/lectura). Comprueba 001, 002 y Prueba local. Ctrl+C detiene Next y PostgreSQL y conserva los datos. Cierra el visor antes de reutilizar ese clúster o el puerto 3131. Los datos persisten después de apagar el equipo. El servidor no se instala como servicio automático.

## Aislamiento y errores

El laboratorio usa carpetas 0700, archivos privados 0600, autenticación local de confianza por socket Unix en un directorio temporal privado y escucha TCP desactivada. Los procesos de la misma cuenta de sistema siguen siendo de confianza. Utiliza exclusivamente el comando db:local para arrancar estos clústeres. No modifiques ni compartas el socket. No copies el dump, comprobantes, manifiestos, archivos de datos ni registros del servidor al repositorio o al Vault.

Si falla un comando, conserva el origen y la última copia buena. Revisa versiones, permisos y, en privado, el postgres.log del directorio gestionado. Si hay postmaster.pid, comprueba primero si existe una vista activa. No borres el PID ni fuerces el arranque. Un destino fallido permanece aislado y no se reutiliza. Corrige el problema y restaura en un nombre nuevo. No edites el manifiesto para eludir el rechazo.

## Pruebas y alcance

```sh
pnpm --filter @tlatoani/backend test:local-db
```

La prueba crea un HOME temporal, ensaya procesos separados, restauración sin comprobante, cierre futuro, colisiones de nombres, permisos abiertos y corrupción de copia. Retira solo su propio entorno. Las pruebas test:reader y test:restart siguen siendo independientes y desechables.

La copia es privada y **no está cifrada por pg_dump**. Incluye sales y contenido de aperturas históricas, además de los sobres cifrados. La clave de prueba de la siembra es efímera y no se incluye. Se recupera la lectura ya verificada. No se ha demostrado la apertura de compromisos cifrados pendientes tras perder una clave. Un respaldo en el mismo disco tampoco cubre la pérdida del equipo. Quedan fuera rotación de claves, respaldo externo cifrado, recuperación a un instante concreto y producción.

## Conciliar el archivo con devnet

Detén el visor con Ctrl+C. Usa una copia de confianza creada con backup como la del ejemplo anterior. Conserva ese respaldo original. Elige un nombre libre para el clúster derivado. No hace falta exportar claves ni indicar el comprobante al consultar la red.

```sh
pnpm --filter @tlatoani/backend db:local sync-init consulta respaldo
pnpm --filter @tlatoani/backend db:local check consulta
pnpm --filter @tlatoani/backend db:local refresh consulta
pnpm --filter @tlatoani/backend db:local check consulta
pnpm --filter @tlatoani/backend db:local preview consulta
```

- Ejecuta sync-init una sola vez. Restaura en un clúster distinto y añade una vista que exige conciliación. La comprobación inicial del respaldo ocurre antes de instalar esa vista. Las rondas del archivo quedan ocultas hasta verificar. Los laboratorios anteriores conservan su modo de archivo sin consulta RPC.
- refresh requiere acceso HTTPS al RPC público de devnet. Consulta solo los seis recibos de src/history.json y las cuentas necesarias. Comprueba génesis, [estado finalizado](https://solana.com/developers/docs/rpc/http/getsignaturestatuses), mensajes firmados, slots, tiempos, programa, mercado, revisiones y compromiso final. Límite de 15 segundos por petición y un reintento tras 1,5 segundos ante HTTP 429 por operación. No descubre mercados ni transmite aperturas.
- Al obtener el bloqueo, el proceso invalida las observaciones previas antes del RPC. Guarda por ronda únicamente las verificaciones completas. Si falla una ronda el comando termina con error y esa ronda queda sin verificar. Repite refresh cuando vuelva el servicio. Si el proceso no puede entrar al clúster, la última instantánea permanece intacta. Un historial descartado por el RPC puede impedir verificar de nuevo.
- Abre http://127.0.0.1:3131/lectura. La fecha UTC identifica la última comprobación satisfactoria. Actualizar lectura vuelve a consultar PostgreSQL. No hay sondeo ni caducidad automática. Para volver a conciliar, detén el visor, repite refresh y arranca preview. El lector solo ve la vista pública. La 002 sigue sin apertura aunque se validen sus firmas.
- La huella original cubre los datos de archivo. Las observaciones mutables se regeneran desde devnet. Para recuperar, usa sync-init con otro nombre y la copia anterior al seguimiento, seguido de refresh. No se admite backup del derivado ni se recuperan claves con este flujo.

Prueba sin red con `pnpm --filter @tlatoani/backend test:sync`. Usa PostgreSQL temporal y respuestas simuladas a partir de transacciones públicas. Si se indica ARENA_ROUND_PROOF como en init también se prueba la transición de 001 entre visible y oculta. Sin comprobante debe seguir oculta incluso con firmas finalizadas.
