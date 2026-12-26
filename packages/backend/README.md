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
