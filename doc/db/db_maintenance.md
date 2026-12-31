# Copias de seguridad (`db_maintenance`)

Archivo: `backend/src/db/db_maintenance.mjs`.

## Cómo se ejecutan los comandos (S-02)

- Se usa **`spawn` con un array de argumentos**, sin shell: ni las rutas ni las credenciales se interpolan en una cadena.
- Las credenciales van en un **fichero de opciones** con modo **`600`** que **se borra antes de lanzar la herramienta** (S-40, DC-113): se abre, se borra y el cliente lo lee por el descriptor heredado (`--defaults-extra-file=/dev/fd/3`). No aparece en `ps` ni en el log, y no se queda en el disco aunque el servidor se detenga. Exige un sistema con `/dev/fd` (Linux o macOS).
- **Por qué no `MYSQL_PWD`:** medido con MariaDB 11.8.6, el cliente cree entonces que no hay contraseña y deja de verificar el certificado TLS. Se usaba para contraseñas acabadas en espacio, y esa rama no pasaba servidor, puerto ni usuario: la copia no funcionaba. El fichero de opciones, con el valor entre comillas, conserva el espacio.
- La contraseña del log ya estaba cubierta por `sanearParaLog`: la fuga verificable era `ps`.
- `backend/test/mantenimientoCredenciales.test.mjs` sustituye `mysqldump` y `mysql` por ejecutables de prueba. Usa una conexión inventada, su propia carpeta temporal y un `PATH` sin las herramientas reales: no puede llegar a la base ni a los temporales de otros.
- Si la herramienta no está instalada, la operación falla con su motivo y el servidor sigue en marcha (S-40).

## Credenciales de mantenimiento (DC-06)

Si `DB_MAINT_USER` y `DB_MAINT_PASSWORD` están definidos (en el entorno o en el fichero) se usan para la copia y la restauración; si no, se usan `DB_USER` y `DB_PASSWORD`. Si solo está definida una de las dos, se avisa y se usan las de la aplicación. Los `GRANT` los aplica el usuario (DC-57).

## Backup

| Paso | Detalle |
|---|---|
| Traza | `db_maintenance - backup: base <DB_DATABASE> en <DB_HOST>:<DB_PORT>` y, al terminar, el tamaño del volcado |
| Comando | `mysqldump` con `--single-transaction` |
| Error | Si falla, se borra el volcado a medias |

## Restauración

Orden estricto: **validar → comprobar tamaño → copia previa → restaurar**.

| Paso | Detalle |
|---|---|
| Validación | `stat` primero: por encima de **100 MB** lanza **413 `VOLCADO_DEMASIADO_GRANDE`** con el texto «El fichero supera el límite de 100 MB. Reduce el tamaño o divide el volcado.». Después lee hasta **10 000 líneas** buscando cabecera de volcado, `DROP TABLE IF EXISTS` y `CREATE TABLE` (antes solo miraba 50) |
| Copia previa | `timon-pre-restore-<ISO>.sql` en el directorio temporal, modo `600`, con `--single-transaction`; se comprueba antes que quede espacio libre |
| Retención | Se **borra tras una restauración correcta**; si falla, se **conserva** y su ruta queda en el log (sin contraseña) |
| Trazas | `db_maintenance - copia previa: <ruta>`, `db_maintenance - restore: base <X> desde <fichero>` y `db_maintenance - restore: completada` |

### Copias anteriores a una migración (S-08)

Una copia lleva la estructura del día en que se hizo. Al restaurarla se pierden las migraciones posteriores, y nada lo avisa: no hay registro de cuáles están aplicadas.

| Copia de `conta_hogar` anterior a | Qué se pierde | Qué hacer después de restaurar |
|---|---|---|
| 2026-12-30 a las 21:17 | El índice `uq_fechas_cargo_recibo_fecha`: vuelven a admitirse dos cargos el mismo día (DC-117) | Aplicar de nuevo la migración 0013 |
| 2026-12-31 a las 12:13 | La columna `recibos.activo`: Recibos responde `500` (DC-118) | Aplicar de nuevo la migración 0014 con la aplicación parada; antes, la 0013 si también falta |

## Tiempos máximos y bloqueo (S-40, DC-113)

| Operación | Límite | Al superarlo |
|---|---|---|
| Copia, y copia previa a restaurar | 4 min 30 s (la pantalla espera 5) | Se corta, se borra el volcado y **504 `COPIA_TIEMPO_AGOTADO`** |
| Restauración | Aviso en el log a los 10 min; corte a los **30 min** | Se corta y **504 `RESTAURACION_TIEMPO_AGOTADO`**. La base puede quedar a medias |

- **Margen de la copia:** en el NAS, una base `_test` de 67 KB tarda 0,14 s como máximo en reposo y 1,54 s con la CPU y el disco ocupados. El doble serían unos 3 s, frente a 270.
- **Una restauración cortada** deja unas tablas con los datos de la copia, quizá una vacía o incompleta, y el resto con los anteriores. Se recupera con la copia previa, cuya ruta queda en el log.
- El corte detiene el cliente. El servidor de MariaDB puede tardar unos segundos en abandonar la sentencia que ejecutaba.
- **Restauración en curso:** otra restauración, o una copia, responden **409 `RESTAURACION_EN_CURSO`**. El bloqueo está en la memoria de un solo proceso: no protege entre varios servidores ni de quien use `mysql` a mano.

## Temporales (S-40)

Todos llevan el identificador del proceso: `timon-mysql-`, `timon-backup-` y `timon-restore-<pid>-<uuid>`.

- **Al detenerse** el servidor (`SIGTERM`, `SIGINT`, `SIGHUP` y `SIGUSR2`, la de `nodemon`), `vigilarParada()` corta las herramientas en marcha y borra los suyos. Si había una restauración, el log dice dónde está la copia previa.
- **Al arrancar**, `limpiarTemporalesAntiguos()` borra los de más de una hora: los recientes pueden ser de otro servidor.
- **Las copias previas (`timon-pre-restore-*`) no se borran nunca** ahí. Reciben ese nombre solo cuando están completas; al arrancar, el log avisa de cada una.

## Rutinas y eventos (O-06)

- El volcado usa `--routines` y `--events`; el cliente los desactiva por defecto (`events FALSE`, `routines FALSE`). La copia previa usa los mismos argumentos.
- Medido el 2026-11-13 sobre `conta_hogar` con MariaDB 11.8.6: sin flags, 0 `CREATE PROCEDURE` y 0 `CREATE EVENT`; con flags, 2 y 2. El SQL conserva el `DEFINER` (en las copias anteriores a la 0007, `root@%`) y el estado del evento (`ENABLE`/`DISABLE`) dentro del `CREATE`.
- Privilegios: `--routines` exige `SHOW CREATE ROUTINE` (desde MariaDB 11.3) o `SELECT` sobre `mysql.proc`; `--events`, el privilegio `EVENT` del esquema. `ALL PRIVILEGES ON <base>.*` cubre ambos. En 11.8.6 el volcado funciona sin `SELECT` sobre `mysql.proc` ni `mysql.event`, aunque la documentación de `mariadb-dump` siga citando `mysql.proc`.
- `--skip-definer` no existe en MariaDB 11.8 (`unknown option`). No se neutraliza el `DEFINER` en ningún punto.

## Fidelidad de la copia y de la restauración (O-08)

- La copia incluye tablas, rutinas, eventos, su `DEFINER` y el estado y el horario de los eventos. `--single-transaction` da consistencia a las tablas InnoDB; rutinas y eventos se leen fuera de esa transacción.
- La restauración es fiel: el fichero se entrega tal cual a `mysql` por `stdin`, sin `--force`, sin `--skip-definer` y sin ninguna sustitución. `validateSqlDump` solo lee.
- El servidor ejecuta el SQL y reproduce el `DEFINER` exacto, con usuario y host. Si la cuenta que restaura no es la del `DEFINER`, MariaDB exige `SET USER`; si no lo tiene, responde 1227 y la carga se detiene en ese punto. La base queda parcialmente restaurada (las tablas ya cargadas se conservan) y `restoreDb` conserva la copia previa.
- La migración 0007 recrea los cuatro objetos vivos sin cláusula `DEFINER`, de modo que quedan a nombre de la cuenta que ejecuta las migraciones (`timon_admin`). Las copias nuevas se restauran con esa misma cuenta sin `SET USER`. Las copias anteriores con `DEFINER=root@%` siguen necesitando `SET USER` (o `root`): es inherente a la fidelidad. En este entorno no quedan copias con `root@%`: la antigua se descartó al cerrar S-22.
- Un `ERROR 1227` al restaurar devuelve 409 `RESTAURACION_SIN_SET_USER` con un mensaje que explica la causa.
- Pruebas: `backend/test/mantenimientoVolcado.test.mjs` (O-06) y `backend/test/mantenimientoEsquema.test.mjs` (O-08: migraciones desde cero, volcado y restauración con la misma cuenta sin `SET USER`, y copia con `DEFINER=root@%` que falla con 1227).

## Limpieza de copias previas

- Tras una restauración manual, borrar siempre los ficheros `timon-pre-restore-*` de `/tmp`: son copias previas y contienen la tabla `users`. El servidor avisa de ellos al arrancar (S-40).

## Errores (F-48)

- La validación del volcado lanza errores de negocio 400 (`VOLCADO_NO_VALIDO`, `VOLCADO_INCOMPLETO`) con un texto que explica qué falta, y 413 cuando el fichero es demasiado grande.
- `exigirConfiguracionCompleta` lanza 409 `CONFIGURACION_INCOMPLETA` e indica qué dato falta, comprobando las credenciales que se van a usar de verdad.
- Los fallos de las herramientas se relanzan sin envolver: la ruta los compone con el [catálogo](../utils/catalogoErrores.md) (código 127 o 126 → herramienta ausente; `ENOSPC` y `EACCES` → disco o permisos) y el detalle va al log (DC-09).

## Referencias

- [API de mantenimiento](../routes/mantenimientoDB.md)
- [Conexión a la base de datos](./db_utilsConn.md)
