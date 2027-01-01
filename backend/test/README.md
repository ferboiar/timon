# Pruebas del backend

Usan `node:test` y una base MariaDB con la configuración de referencia (`doc/mantenimiento/registro-hallazgos_1de3.md`, sección 3). Se ejecutan con `npm run test:backend`.

## Qué hay en esta carpeta y qué no

`backend/test/` es el directorio del ejecutor `node --test`: todo `*.test.mjs` de aquí se ejecuta con `npm run test:backend` o `npm run test:backend:local`. Incluye las pruebas de API por HTTP (`httpApi.test.mjs`) y las de las utilidades de la suite E2E (`basePruebasE2E.test.mjs`, `preparaBasePruebas.test.mjs`, `lanzadorE2E.test.mjs`). Las pruebas de interfaz con Playwright viven en `e2e/tests`; por qué no se mezclan y dónde buscar cada cosa está en `doc/pruebas/e2e.md` (sección «Dónde buscar las pruebas de API y de utilidades»).

## Opción A: tu MariaDB existente (la usada en la fase 0)

1. Como root en MariaDB, crea un usuario con permisos solo sobre la base de pruebas:

```sql
CREATE USER 'timon_test'@'172.20.0.%' IDENTIFIED BY 'ELIGE_UNA_CONTRASEÑA';
GRANT ALL PRIVILEGES ON `conta_hogar_test`.* TO 'timon_test'@'172.20.0.%';
```

2. En el contenedor `timon`, desde la raíz del proyecto:

```bash
read -s -p "Contraseña timon_test: " TEST_DB_PASSWORD; echo; export TEST_DB_PASSWORD
TEST_DB_HOST=mariadb01 TEST_DB_USER=timon_test npm run test:backend
```

La preparación de la base tarda unos 80 segundos en el NAS de desarrollo.

## Opción B: MariaDB efímero con Docker

1. Levantar la base de datos de pruebas, en el host de Docker. Necesita la red externa `backend`:

```bash
docker compose -f docker-compose.test.yml up -d --wait
```

2. Desde la raíz del proyecto, en el contenedor `timon`:

```bash
npm run test:backend
```

3. Pararla al terminar:

```bash
docker compose -f docker-compose.test.yml down
```

## Opción C: fichero de entorno cifrado (DC-46)

```bash
cd /workspaces/timon
npm run test:backend:local
```

Carga `backend/test/.env.test` (versionado y cifrado con git-crypt, permisos 600) y, antes de lanzar nada, comprueba que están las cinco variables `TEST_DB_*` y que el usuario de pruebas **solo** tiene permisos sobre bases acabadas en `_test`. El detalle está en `doc/pruebas/entorno-pruebas.md`.

## Variables

| Variable | Valor por defecto |
|---|---|
| `TEST_DB_HOST` | `mariadb-test` |
| `TEST_DB_PORT` | `3306` |
| `TEST_DB_USER` | `root` |
| `TEST_DB_PASSWORD` | `test_root_pw` |
| `TEST_DB_NAME` | `conta_hogar_test` (debe acabar en `_test`) |
| `TEST_DB_CONSERVAR` | `1` (conserva y reutiliza bases `*_test` del Grupo A y del banco HTTP; `0` borra al empezar y al terminar; cualquier otro valor se trata como `1` y avisa por `stderr`) |

Los valores por defecto corresponden a la opción B. En la opción A hay que indicar al menos host, usuario y contraseña.

## Notas

- Las pruebas borran y recrean la base `TEST_DB_NAME`. Nunca la apuntes a `conta_hogar`.
- Las pruebas marcadas como `todo` reproducen hallazgos abiertos del registro y no hacen fallar la ejecución. Al corregir el hallazgo se quita la marca.
- La prueba de configuración compara los valores globales del servidor. La sesión de `mysql2` añade `IGNORE_SPACE` al `sql_mode`, por lo que el valor de sesión no sirve para comparar.
- El esquema se carga aplicando por orden todos los ficheros de `backend/src/db/migrations/`.
- La suite no aplica migraciones a `conta_hogar`: el procedimiento, la copia previa y el fichero de opciones administrativo (`~/.timon/timon-admin.cnf`, fuera del repositorio y nunca en claro) están en la skill `migraciones-bd` y en `doc/pruebas/entorno-pruebas.md`.
- Las pruebas fijan DB_HOST, DB_PORT, DB_USER, DB_PASSWORD y DB_DATABASE antes de importar dinámicamente db_connection.mjs y db_utils.mjs; dotenv no pisa esas variables y las funciones reales usan la base de pruebas.
- fase0.test.mjs conserva su nombre histórico pero prueba también lógica de recibos por año y migraciones. `fechas.test.mjs` prueba `generarFechasFuturas` (F-12) sin base de datos y se puede ejecutar solo: `node --test backend/test/fechas.test.mjs`. `pool.test.mjs` prueba la configuración del pool (F-13, DC-05) sin base de datos: `node --test backend/test/pool.test.mjs`. `fechasAnticipos.test.mjs` prueba las fechas ancladas de Anticipos (F-46, DC-41) sin base de datos: `node --test backend/test/fechasAnticipos.test.mjs`. `csv.test.mjs` prueba la utilidad de exportación CSV (F-19) sin base de datos ni DOM: `node --test backend/test/csv.test.mjs`. ENOTFOUND mariadb-test impide iniciar la suite: no demuestra un fallo funcional ni pruebas superadas. Configura la opción A o arranca la B.

## Migración 0006 y pruebas nuevas

La suite de integración no aplica migraciones a mano: fase0.test.mjs elimina y recrea la base TEST_DB_NAME y aplica por orden todos los ficheros de backend/src/db/migrations, incluida la 0006. La migración es repetible y su guarda SIGNAL se prueba en la propia suite. Las pruebas unitarias nuevas son validacionUsuarios.test.mjs, validacionCategorias.test.mjs y paridadValidacionUsuarios.test.mjs (esta última importa también src/utils/validacionUsuarios.js).

## Pruebas de conexión y mantenimiento de la base de datos (PR #85)

Las cinco pruebas nuevas son unitarias y no necesitan MariaDB: `mantenimientoCredenciales.test.mjs` (S-02 y S-40: argumentos sin contraseña, fichero de opciones en 600 y ya borrado al leerlo, herramienta ausente, tiempos máximos, restauración en curso, disco lleno y limpieza al parar y al arrancar; con `mysqldump` y `mysql` simulados, conexión inventada, carpeta temporal propia y un PATH sin las reales), `configuracionConexion.test.mjs` (claves, ida y vuelta, TLS, precedencia, pool y aislamiento), `configuracionBd.test.mjs` (reglas 1 a 6 y utilidades de pantalla), `rutasConexionBd.test.mjs` (404 de `/password`, los 400 de validación y contraseña efectiva; S-36: límite de copias y restauraciones, con una dirección local por prueba, y ficheros temporales; va aquí porque la copia vuelca la base del fichero de conexión, que esta prueba sustituye con `DB_CONFIG_PATH`) y `preparaBasePruebas.test.mjs` (el script de preparación de las E2E se niega a tocar una base que no termine en `_test`, antes de leer credenciales; con nombres inventados, O-60).

## Servidor de desarrollo (S-45)

`servidorDesarrollo.test.mjs` aplica el bloque `server.fs` de `vite.config.mjs` a una carpeta temporal con ficheros inventados: comprueba que rechaza los sensibles y que sirve los de la aplicación, incluidas las fuentes. No necesita MariaDB ni usa 3000 o 5173. Una entrada nueva en la lista de denegación necesita su nombre de ejemplo en `SENSIBLES`.

## Volcado con rutinas y eventos (O-06)

`mantenimientoVolcado.test.mjs` vuelca y restaura entre dos bases dedicadas, `conta_hogar_o06_origen_test` y `conta_hogar_o06_destino_test`, con `backupDb` y `restoreDb`; comprueba que el procedimiento y el evento existen tras la restauración, que el estado `DISABLE` se conserva y que una segunda restauración no falla ni duplica. No usa `conta_hogar_test` para no chocar con `fase0.test.mjs`.

Para ejecutarlo con la opción C, el usuario de pruebas necesita:

```sql
GRANT ALL PRIVILEGES ON `conta_hogar_o06_origen_test`.*  TO 'timon_test'@'172.20.0.%';
GRANT ALL PRIVILEGES ON `conta_hogar_o06_destino_test`.* TO 'timon_test'@'172.20.0.%';
```

Sin esos permisos la prueba se **omite** con un mensaje que remite aquí; una omisión no es evidencia.

La prueba fija `process.env.DB_*` y `DB_CONFIG_PATH` sobre un fichero temporal: `getDbConfig` lee el fichero, no el entorno. Antes de cada `backupDb`/`restoreDb` comprueba que la base efectiva es la esperada y termina en `_test`.

## Pruebas de simulación anual (U-13)

`node --test backend/test/generacionAnual.test.mjs` prueba sin MariaDB el cálculo de diciembre, la prohibición de escritura futura y la separación de avisos. La suite de integración existente de `fase0.test.mjs` requiere la base *_test. Los cuatro tests nuevos son unitarios: no prueban por HTTP la ruta ni reproducen el bloqueo concurrente de MariaDB. La simulación de diciembre se comprobó además manualmente en la aplicación.

## Objetos de esquema y DEFINER (O-07, O-08)

`mantenimientoEsquema.test.mjs` aplica todas las migraciones (0001 a 0007) en `conta_hogar_o08_origen_test`, comprueba que los cuatro objetos de esquema tienen el `DEFINER` del ejecutor y que la 0007 es repetible, vuelca y restaura en `conta_hogar_o08_destino_test` con la misma cuenta (sin `SET USER`), y comprueba que una copia con `DEFINER='root'@'%'` falla con 409 `RESTAURACION_SIN_SET_USER`. Usa el patrón de permisos `GRANT ALL PRIVILEGES ON `conta\_hogar\_%\_test`.*`; sin él la prueba se omite (no es evidencia). El detalle está en `doc/pruebas/entorno-pruebas.md`.

## Pruebas de temporización de login y regla del año (F-59, S-20)

- `ganchoPreCommit.test.mjs` (O-56, DC-114) ejecuta el gancho de commit real con un índice y un almacén de objetos temporales: no crea commits ni toca los del repositorio. No necesita base de datos.
- `verifyCredentials.test.mjs` (F-59 y S-39: también el límite de intentos de `/login`, con una dirección local distinta por prueba) crea una base `*_test` propia, siembra un usuario con hash bcrypt real y, espiando `bcrypt.compare`, comprueba que el camino de usuario inexistente ejecuta bcrypt una vez (contra un hash ficticio de coste 10) y que el de contraseña incorrecta también.
- `recibosFueraDeAnio.test.mjs` (S-20) monta la ruta real `POST /api/recibos` en un Express propio y, por HTTP con JWT real, comprueba que un usuario no administrador con `permitirFueraDeAnio: true` recibe el 400 de DC-14 y que un administrador recibe 201 (control).
- Ambas necesitan la base `*_test`; cada una crea y destruye la suya.

## Invariantes del plan de pagos (F-58)

`invariantesAnticipos.test.mjs` (base `conta_hogar_f58_test`) usa las funciones reales `pushAdvance`, `recalculatePaymentPlan`, `pushPago` y `handlePaymentDeletion` para comprobar que la suma de los pagos pendientes iguala el importe pendiente al generar el plan y al editar o borrar pagos, cómo se reparten enteros y céntimos, el escalón hasta el pago sugerido y el ajuste final sobre el último pendiente. Desde F-80 (DC-94) un residuo de exactamente un céntimo también concilia; el único límite que queda, el mínimo de 0,01 por cuota cuando la reducción no cabe o no hay pendientes posteriores, se afirma como frontera matemática y está documentado en `doc/db/db_utilsAdv.md`. No repite el caso de fecha e importe nuevos de F-62.

## Reparto al editar un pago (F-62)

`repartoPagoEditado.test.mjs` (base `conta_hogar_f62_test`) comprueba que editar fecha e importe de un pago pendiente en la misma petición conserva el importe pedido y reparte solo entre las demás cuotas. No fija importes a mano: siembra dos anticipos idénticos, edita el de referencia conservando la fecha original y usa el resultado real del algoritmo como referencia. Las invariantes generales de suma y redondeo son de F-58 (#116).

## Banco HTTP con usuarios propios (F3)

`httpApi.test.mjs` es el **único** fichero del banco. Levanta la aplicación real (`crearApp()`) sobre una base propia, `conta_hogar_http_test` (la de `TEST_DB_NAME` con el sufijo `_http_test`, siempre acabada en `_test`), la crea desde cero aplicando todas las migraciones, siembra seis usuarios propios de prueba y hace login real por HTTP con `listen(0)`. Si no puede crear la base, **falla**: no se omite. Se ejecuta con la misma preparación que la suite:

```bash
node scripts/comprobar-entorno-pruebas.mjs && node --env-file=backend/test/.env.test --test backend/test/httpApi.test.mjs
```

Un solo fichero porque `node --test` ejecuta los ficheros en paralelo **solo si `--test-concurrency`** (por defecto `os.availableParallelism() - 1`) es mayor que 1; con 1 van en serie, y dos bancos con la misma base chocarían en el primer caso. Los seis usuarios son `http_admin` (admin), `http_usuario` y `http_victima` (user), `http_limited` (`limited_user`), `http_reader` (`reader`) y `http_mixto` (user con lectura de presupuestos, ahorros, anticipos y transacciones, y `perm_cuentas` y `perm_categorias` en `no`, para DC-49/U-18); los `perm_*` no indicados quedan en `escritura`. Las contraseñas se generan en el proceso (`crypto.randomUUID()`) y se insertan por SQL con bcrypt: no pasan por `POST /api/users`, así que la política de DC-51 no se aplica como validación aquí. El arnés vive en `scripts/bancoHttp.mjs` y no en `backend/test/` porque, en Node 20, `node --test` trata como fichero de prueba todo `.js`, `.cjs` y `.mjs` que cuelga de un directorio llamado `test`, subcarpetas incluidas (`lib/internal/test_runner/runner.js` propaga `underTestDir`). Hay precedente de importar desde `scripts/`: `entornoPruebas.test.mjs`, `cifrado.test.mjs` e `iteracion.test.mjs`.

Limitación aceptada: `iter:pruebas` empareja `scripts/*` por nombre base, así que un cambio en `scripts/bancoHttp.mjs` no selecciona `backend/test/httpApi.test.mjs`; es la misma limitación que ya existe con `scripts/comprobar-entorno-pruebas.mjs`.

Para no pagar la creación de la base y las migraciones en cada ejecución, la gestión de la base conservada se centraliza en `scripts/basePruebas.mjs` con `TEST_DB_CONSERVAR` (`1` por defecto; en el banco HTTP `HTTP_BANCO_CONSERVAR`, si está definida, actúa como alias heredado con prioridad). La base `conta_hogar_http_test` se conserva y se reutiliza solo si coinciden **tres huellas** guardadas en el centinela `banco_http_migraciones` —migraciones (sha256 de nombre y contenido), **esquema** (columnas, índices, restricciones, motor y collation de cada tabla, vistas, disparadores y rutinas y eventos **con su definición**, más la versión del servidor; recalculado antes de reutilizar) y **sha256 del arnés (`basePruebas.mjs` + `bancoHttp.mjs`)—**. Al reutilizar se vacían todas las tablas menos el centinela, se reinician sus `AUTO_INCREMENT` y se resiembran los usuarios; el cierre no borra la base. Los eventos de las migraciones quedan **`DISABLED`** al crearla, porque el banco no los prueba. Con `0` se borra al empezar y al terminar; cualquier otro valor se trata como el valor por defecto y **avisa por stderr**. Si la apertura falla a mitad, se cierran servidor, pool y conexión y se relanza el error original. Riesgos: dos ejecuciones simultáneas sobre la misma base se pisan; para borrarla a mano, `DROP DATABASE conta_hogar_http_test`.

## Convención de bases de pruebas

Regla vigente (DC-82 y DC-90): los tests de backend que solo necesitan el esquema completo con datos inventados conservan y reutilizan su base `*_test` mediante `scripts/basePruebas.mjs` y `TEST_DB_CONSERVAR` (`1` por defecto; `0` borra al empezar y al terminar; `HTTP_BANCO_CONSERVAR` prevalece en el banco HTTP). Se aplica a las **11 bases conservables**: `conta_hogar_http_test` más los 10 ficheros del Grupo A (`generacionAnualIntegracion`, `invariantesAnticipos`, `pertenenciaSubrecursos`, `recibosCargosPertenencia`, `recibosFueraDeAnio`, `repartoPagoEditado`, `sesionRevocada`, `usuariosUltimoAdmin`, `validacionAnticiposDb` y `verifyCredentials`), cada uno con su base propia para no colisionar entre sí.

Excepciones (DC-82 y DC-90):
- La réplica con datos reales `conta_hogar_e2e_test` se borra al terminar cada pasada.
- Los tests cuyo objeto es verificar el esquema desde cero o la transición desde un esquema anterior (`fase0`, `migracionEstadoRechazado`, `migracionTrazabilidadFilas`, `privacidadRegistros`) y los de bases transitorias de volcado/restauración (`mantenimientoEsquema`, `mantenimientoVolcado`) recrean y borran su base en cada pasada. Todos los que usan `ejecutarMigracion()` importan la copia única de `scripts/basePruebas.mjs`.

Las bases conservadas quedan en el servidor de pruebas tras cada ejecución (es lo esperado); dos ejecuciones simultáneas sobre el mismo fichero se pisan entre sí.

## Scripts desechables con el pool (D-58)

Los scripts desechables que abren el pool con `backend/src/db/db_connection.mjs` deben terminar con `process.exit(0)` después de `await closePool()`. En un caso anterior un script largo no cerró solo y la causa no se demostró.
