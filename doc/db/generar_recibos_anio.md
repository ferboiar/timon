# Procedimiento `generar_recibos_anio` y evento

## Descripción General

`generar_recibos_anio(simular, forzar, ahora)` crea los recibos del año siguiente y pone al día los que falten. Solo inserta: nunca modifica ni borra. Lo lanza cada hora el evento `generar_recibos_anio_evento`, y el procedimiento solo actúa a las 03:00 de la zona horaria configurada. También se puede ejecutar a mano (DC-17, DC-24, DC-25).

## Parámetros

| Parámetro | Descripción |
|-----------|-------------|
| `simular` | 1 devuelve lo que crearía, sin escribir nada |
| `forzar` | 1 ignora el interruptor `crear_recibos_automaticamente` y la restricción de las 03:00 (ejecución manual) |
| `ahora` | Instante de referencia en UTC; `NULL` usa el reloj actual. Permite pruebas y la simulación del próximo 1 de diciembre de U-13. La API no acepta un instante libre del cliente |

## Zona horaria

Las horas se guardan en UTC. El ajuste `zona_horaria` de `ajustes_sistema` (por defecto `Europe/Madrid`) indica la zona en la que se calculan «hoy», el año y la hora de ejecución, con el cambio de hora de verano incluido. Si el nombre no es válido, se usa UTC.

## Reglas

- **Candidatos:** el último recibo de cada serie (sin sucesor), con `replicar = 1`, cuyo año (el de su fecha inicial) es anterior al límite y que no tenga **todos sus cargos inactivos** (DC-102). Uno sin cargos se copia. El límite es el año en curso, o el siguiente desde el 1 de diciembre.
- **`replicar`:** pasa a 0 al limpiar un recibo inactivo que conserva pagados (F-89, DC-101) y, en su origen, al borrar un recibo (DC-18). Al reactivar un recibo que estaba inactivo entero y no tiene uno posterior, `pushRecibo` lo pone a 1 si es del año en curso o posterior, y a 0 si es anterior, porque nacerían cargos atrasados (DC-102).
- **Puesta al día:** si faltan varios años, se crean uno tras otro sin pasar del límite.
- **Contenido:** copia concepto, categoría, cuenta, propietario, periodicidad y privacidad. El importe es el del último cargo pagado **mayor que 0**, o el del recibo si no hay ninguno (DC-103): un mes bonificado no deja el año siguiente a 0 €. `recibo_origen_id` apunta al origen.
- **Cadencia:** los meses salen de la secuencia anclada en la fecha inicial del origen; el día del mes es el del último cargo pagado (si no hay ninguno, el de la fecha inicial), ajustado al último día del mes cuando no existe. La fecha inicial del recibo nuevo es la primera de las fechas del año nuevo, con lo que la cadencia se conserva año tras año.
- **Estado:** los cargos nacen pendientes y activos, también desde un recibo con cargos activos e inactivos (DC-102).
- **Cambios durante la ejecución:** los candidatos se eligen al empezar, y cada uno se comprueba de nuevo tras bloquearlo. Si entre tanto se ha limpiado, desactivado o borrado, no se copia, y los demás siguen (migración 0012, F-90, F-95). Antes se copiaba igualmente, y si se borraba uno los siguientes se quedaban sin copiar, sin anotar ningún error.
- **Concurrencia:** antes de copiar el origen, el procedimiento lo lee con `LOCK IN SHARE MODE` (migración 0011, F-63; desde la 0012, al empezar su serie). Si en ese momento se está propagando un cambio de privacidad a la cadena anual de ese recibo (DC-75), la lectura espera a que la otra transacción confirme y el recibo nuevo copia el `es_privado` ya guardado. Sin ese bloqueo el `INSERT … SELECT` también esperaba, pero en `READ COMMITTED` abortaba con `ER_CHECKREAD` (1020) y la serie se quedaba sin crear hasta la pasada siguiente, con «N con error» en el rastro. MariaDB no admite `FOR SHARE` (sintaxis de MySQL 8), así que la forma portable es `LOCK IN SHARE MODE`.
- **Seguridad:** un recibo tiene como mucho un sucesor (restricción única), un bloqueo (`GET_LOCK`) evita ejecuciones simultáneas y cada serie va en su propia transacción.
- **Rastro:** solo se registra una ejecución real, no simulada, si crea recibos, cuenta errores o se ejecuta con forzar=1.

## Vista previa

Con `simular = 1` devuelve una fila por recibo y año a crear: `origen_id`, `concepto`, `anio_nuevo`, `fechas`, `primera`, `ultima` y `aviso`. El aviso indica que el mes del último pago no encaja con la cadencia de la fecha inicial.

## Interruptor

La clave `crear_recibos_automaticamente` de `ajustes_sistema` (1 por defecto) activa o desactiva el evento. Desactivado, el evento no hace nada hasta que se vuelva a activar; la ejecución manual sigue funcionando.

## Copias de seguridad

Desde O-06, `mysqldump` se ejecuta con `--routines --events`: la copia incluye `generar_recibos_anio` y `generar_recibos_anio_evento`, con su estado y su `DEFINER`. La restauración reproduce el `DEFINER` tal cual. La migración 0007 recrea ambos sin cláusula `DEFINER`, así que las copias nuevas quedan a nombre de `timon_admin` y se restauran con esa cuenta sin `SET USER`; las copias anteriores con `DEFINER=root@%` siguen necesitando `SET USER`.

## Despliegue

La definición vigente del procedimiento entra siempre con una migración (la `0012`, para DC-102 y DC-103). Se aplica en `conta_hogar` con `mariadb --defaults-extra-file="$CNF" conta_hogar < <fichero>.sql`, usando el fichero de opciones administrativo `~/.timon/timon-admin.cnf`, que vive fuera del repositorio y nunca se copia ni se muestra. Según DC-73, la migración se aplica antes de fusionar el código que dependa de ella. La copia previa, la restauración ensayada y el resto del procedimiento están en la skill `migraciones-bd`.

El cliente `mariadb` quita los comentarios al aplicar el fichero, así que la versión se comprueba buscando código. Esta consulta da 1 con la `0012` y 0 con la `0011`:

```sql
SELECT DEFINER, LAST_ALTERED,
       ROUTINE_DEFINITION LIKE '%SET v_fin = 0;%' AND ROUTINE_DEFINITION LIKE '%) > 0%' AS es_la_0012
  FROM information_schema.ROUTINES
 WHERE ROUTINE_SCHEMA = DATABASE() AND ROUTINE_NAME = 'generar_recibos_anio';
```

## Referencias

- [Utilidades de Base de Datos para Recibos](db_utilsBill.md)

## Resultados sin generación

También puede devolver una sola fila con aviso, sin las columnas ordinarias: automatización desactivada, fuera de la hora o bloqueo ocupado. Las dos primeras condiciones se omiten con forzar=1; el bloqueo no. No debe interpretarse cualquier fila como un recibo creado. La ruta de Ajustes separa los avisos generales en `avisos`, sin contarlos como altas ni habilitar «Generar ahora». Los avisos de cadencia permanecen en cada recibo.

## Vista previa y simulación de diciembre (U-13)

U-13/DC-36 distingue «Vista previa de hoy» de «Simular el próximo 1 de diciembre», sin selector. El servidor calcula el día en la zona de Ajustes: este año antes del 1 de diciembre, hoy si es ese día y el siguiente año después. La simulación proyecta los datos actuales y no predice cambios futuros. No escribe ni habilita «Generar ahora». La ejecución real sigue independiente del interruptor automático; solo se habilita con recibos de una vista previa de hoy y se recalcula al confirmar. Los avisos generales no cuentan como recibos; los avisos de cadencia permanecen asociados a cada recibo.
