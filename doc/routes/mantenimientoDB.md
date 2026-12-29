# API de mantenimiento de la base de datos

Rutas montadas en `/api/db` (`backend/src/routes/mantenimientoDB.mjs`). Exigen administrador (`verifyAdmin`).

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/api/db/backup` | Genera un volcado con `mysqldump` (con `--routines --events`) en el directorio temporal (`timon-backup-<pid>-<uuid>.sql`), lo envía como `backup.sql` y lo borra después. 500 si falla |
| `POST` | `/api/db/restore` | Recibe un fichero `.sql` (campo `backupFile`, `multipart/form-data`), lo valida y restaura la base sobrescribiendo los datos actuales. 400 si no hay fichero o no parece un volcado; **413 si supera 100 MB**; 500 si falla |

## Límite de tamaño (S-02)

- `limits.fileSize` de multer usa **`MAX_BYTES_VOLCADO`**, la misma constante de 100 MB que comprueba `db_maintenance` al validar el volcado: una sola fuente.
- El error `LIMIT_FILE_SIZE` de multer se convierte en **413 JSON** (`VOLCADO_DEMASIADO_GRANDE`) con el texto «El fichero supera el límite de 100 MB. Reduce el tamaño o divide el volcado.». Sin ese envoltorio, Express respondería su página de error en HTML.
- El fichero subido se guarda en el directorio temporal del sistema con el nombre que elige el servidor (`timon-restore-<pid>-<uuid>.sql`) y se borra al terminar. Ni el nombre ni la ruta salen de la petición (S-36). Si la subida se corta o supera el límite, multer borra el parcial.

## Límite de copias y restauraciones (S-36, DC-112)

- **10 copias y 10 restauraciones cada 15 minutos por IP**, con cupos separados. Cuentan todas las peticiones de un administrador, también las correctas.
- Se cuenta después de comprobar que es administrador: quien recibe 401 o 403 no gasta cupo. En la restauración, antes de recibir el fichero.
- Al superarlo responde **429** con `Retry-After`. Los administradores que llegan con la misma IP comparten el cupo.
- El contador está en memoria y se pone a cero al reiniciar el servidor.
- Reutiliza las opciones de `middleware/limitadorIp.mjs` (DC-63).

## Trazas (DC-09)

- `mantenimientoDB - restore: fichero <nombre> (<tamaño> bytes)` antes de restaurar, con el nombre saneado (`nombreParaLog`: sin caracteres de control y acotado a 120).
- `mantenimientoDB - restore: completada` o `mantenimientoDB - restore: fallida` después.
- `mantenimientoDB - copia de seguridad: volcado generado` al generar la copia.
- `mantenimientoDB - copia de seguridad limitada: usuario <id> desde <ip>` o `mantenimientoDB - restauración limitada: …` al superar el límite.

## Manejo de errores (F-48)

Rutas de administrador. La validación del volcado lanza errores de negocio con su propio estado: no se clasifica el fallo por el texto del mensaje. Los fallos de `mysqldump` o `mysql` se traducen con el [catálogo de causas](../utils/catalogoErrores.md) y el detalle va al log (DC-09).

| Situación | Clave | Estado | Código |
|---|---|---|---|
| No se ha subido ningún archivo | `message` | 400 | — |
| El archivo no es un volcado de MySQL o MariaDB | `message` | 400 | `VOLCADO_NO_VALIDO` |
| El volcado está incompleto | `message` | 400 | `VOLCADO_INCOMPLETO` |
| El fichero supera los 100 MB | `message` | **413** | `VOLCADO_DEMASIADO_GRANDE` |
| Configuración de la base de datos incompleta (indica qué dato falta) | `message` | 409 | `CONFIGURACION_INCOMPLETA` |
| Más de 10 copias en 15 minutos desde la misma IP | `error` | 429 | `LIMITE_COPIAS` |
| Más de 10 restauraciones en 15 minutos desde la misma IP | `message` | 429 | `LIMITE_RESTAURACIONES` |
| Copia o restauración con otra restauración en curso | `error` / `message` | 409 | `RESTAURACION_EN_CURSO` |
| La copia no termina en 4 min 30 s | `error` | 504 | `COPIA_TIEMPO_AGOTADO` |
| La copia previa a restaurar no termina en 4 min 30 s; la base no ha cambiado | `message` | 504 | `COPIA_TIEMPO_AGOTADO` |
| La restauración no termina en 30 min; la base puede quedar a medias | `message` | 504 | `RESTAURACION_TIEMPO_AGOTADO` |
| `mysqldump` o `mysql` no están instalados | `error` / `message` | 500 | — |
| La restauración falla | `message` | 500 | — |
| La copia contiene rutinas o eventos con el `DEFINER` de otra cuenta y falta `SET USER` | `message` | 409 | `RESTAURACION_SIN_SET_USER` |
| La copia no se puede generar o no se puede enviar | `error` | 500 | — |

## Referencias

- [db_maintenance](../db/db_maintenance.md) - Funciones `backupDb` y `restoreDb`
- [MaintenanceDBService](../services/MaintenanceDBService.md) - Cliente del frontend
- [Componente ProfileSettings](../components/ProfileSettings.md)
