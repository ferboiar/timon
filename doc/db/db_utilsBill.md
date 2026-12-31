# Utilidades de Base de Datos para Recibos

## Descripción General

Este módulo contiene todas las funciones de acceso a la base de datos relacionadas con recibos y sus fechas de cargo. Implementa operaciones CRUD básicas para la gestión completa de recibos en la aplicación Timon, permitiendo la administración de pagos periódicos con un seguimiento detallado de sus fechas de cargo.

> **Nota sobre el nombre:** este documento se llama `db_utilsBill.md` por el nombre histórico del módulo, pero el fichero real es `backend/src/db/db_utils.mjs`. No se renombra la documentación; el código y las rutas importan `db_utils.mjs`.

## Características Principales

- Gestión completa de operaciones CRUD para recibos y sus fechas de cargo
- Soporte para múltiples periodicidades (mensual, bimestral, trimestral y anual)
- Filtrado avanzado por periodicidad, fecha, año, concepto, categoría y estado
- Comprobaciones de campos, tipos, catálogos y año del recibo descritas en las secciones de validación; no equivalen a una garantía exhaustiva de integridad
- Manejo eficiente de transacciones para operaciones complejas

## Estructura de Datos

### Tabla `recibos`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `id` | INT | Clave primaria |
| `concepto` | VARCHAR | Descripción corta del recibo (máx. 30 caracteres) |
| `periodicidad` | ENUM | Frecuencia del recibo: 'mensual', 'bimestral', 'trimestral' o 'anual' |
| `importe` | DECIMAL | Cantidad del recibo |
| `categoria_id` | INT | Referencia a la categoría asociada |
| `cuenta_id` | INT | ID de la cuenta bancaria asociada al recibo |
| `propietario_id` | INT | ID del usuario propietario del recibo |
| `es_privado` | TINYINT | 1 = solo lo ven su propietario y el admin; 0 = visible según permisos. La ruta de listado filtra con `filtrarVisibles` (S-01, DC-48). `pushRecibo` solo lo escribe cuando la ruta le pasa un valor: con `null` conserva el guardado (`COALESCE`), y al cambiarlo lo aplica a todos los años de la cadena `recibo_origen_id` del mismo propietario (DC-75) |
| `fecha_inicial` | DATE | Fecha desde la que se generan las fechas en modo automático; en modo manual se guarda la primera fecha de cargo. En un recibo creado por la migración 0003 o por el evento anual es la primera fecha de la secuencia en su año (DC-16, DC-23) |
| `recibo_origen_id` | INT | Recibo del año anterior del que procede; único, así que cada recibo tiene como mucho un sucesor (DC-14). `deleteRecibo` impide borrar un recibo con sucesor y lo usa para marcar `replicar = 0` en su origen |
| `activo` | TINYINT | 1 por defecto; con 0, el recibo y todos sus cargos están inactivos (migración 0014, F-97, DC-118). Lo escribe `pushRecibo` con el del primer elemento de `cargo` |
| `replicar` | TINYINT | 1 por defecto; con 0 no se crea el recibo del año siguiente (DC-17). `deleteRecibo` lo pone a 0 en el origen del recibo que borra (DC-18) y `limpiarSinPagar`, en el recibo que conserva. Al reactivar uno sin posterior, `pushRecibo` lo pone a 1 si es del año en curso o posterior y a 0 si es anterior (DC-102). Un recibo inactivo no se copia, valga lo que valga |

### Tabla `fechas_cargo`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `id` | INT | Clave primaria |
| `recibo_id` | INT | Referencia al recibo asociado |
| `fecha` | DATE | Fecha del cargo. Única dentro de cada recibo: índice `uq_fechas_cargo_recibo_fecha`, migración 0013 (F-98, DC-117). `pushRecibo` cambia las fechas en dos pasos (`cambiarFechasDeCargos`): primero las vacía y después pone las definitivas |
| `importe` | DECIMAL | Importe real del cargo: vacío mientras el cargo sigue el importe del recibo; fijado al pagarlo y, en un cargo pendiente, cuando se personaliza (DC-15); lo escribe `pushRecibo` |
| `estado` | ENUM | Estado del cargo: `pendiente`, `cargado` o `rechazado` (DC-01) |
| `comentario` | TEXT | Comentario opcional del cargo; no se rellena automáticamente (F-15) |

### Estados del cargo (DC-01)

Un cargo está `pendiente`, `cargado` o `rechazado`. `rechazado` significa que el banco devolvió el recibo: no escribe historial (la tabla `recibos_historico` no existe desde DC-14), cuenta como pendiente y puede volver a `pendiente`. La migración 0009 amplía el ENUM de forma repetible y el servidor valida los estados contra el ENUM vivo, así que no hay lista duplicada en el código.

En el modo automático solo se reescriben las fechas `pendiente`; las `cargado` y las `rechazado` se conservan. Un cargo rechazado no bloquea el borrado (solo `cargado` cuenta como pagado) y entra en los atrasados: `getRecibos` acepta `estado` como lista separada por comas y el servicio de atrasados pide `pendiente,rechazado`. Queda fuera de alcance el «disponible» financiero: no está implementado, así que «cuenta como pendiente en el disponible» se cubre solo en atrasados y en el borrado.

## Relaciones Estructurales

### Asociación con Cuentas

- Cada recibo está asociado a una única cuenta bancaria a través del campo `cuenta_id`
- La asociación a nivel de recibo (no de fecha de cargo) garantiza coherencia en todos los pagos
- Este diseño permite gestionar eficientemente qué cuenta se utiliza para cada recibo
- La relación se implementa como una clave foránea de `recibos.cuenta_id` hacia `cuentas.id`

### Sistema de Propiedad

- Cada recibo pertenece a un usuario específico indicado por `propietario_id`
- El campo `propietario_id` se asigna automáticamente a partir del token JWT del usuario autenticado
- Esta relación permite implementar control de acceso a nivel de registro
- Se utiliza una clave foránea de `recibos.propietario_id` hacia `users.id`

## Funciones Principales

### Gestión de Recibos

| Función | Descripción |
|---------|-------------|
| `getRecibos(filters)` | Obtiene recibos aplicando filtros opcionales (periodicidad, fecha, año, etc.). Cada fila incluye `importe` (el del recibo) e `importe_cargo` (el real del cargo, vacío si está pendiente) |
| `pushRecibo(id, concepto, periodicidad, importe, categoria, cargo, propietarioId, cuenta_id, fecha_inicial, modoFechas, permitirFueraDeAnio = false, es_privado = null, usuarioId = null, permitirPagados = false, rol = null)` | Crea o actualiza un recibo con sus fechas de cargo. Al inicio (antes de `getValidValues` y `getConnection()`), valida todos los campos y los cargos que la operación usa con `validarRecibo` (`validacionRecibos.mjs`, `F-69`, `F-71`, `F-75`, `DC-91`, `DC-97`); la ruta ya lo ha hecho antes de consultar el registro. Guarda los importes como número y, en un alta manual sin `fecha_inicial`, usa la primera fecha informada de la lista (`fechasInformadas`). Una cuenta inexistente responde 400 con la transacción deshecha. En modo `auto` genera las fechas desde `fecha_inicial` hasta el 31 de diciembre de ese año (DC-16), y al actualizar solo reescribe las pendientes. Un alta que no sea automática necesita al menos una fecha: `400` (DC-105, F-86). El `activo` del primer elemento de `cargo` es el del recibo; sin él, un alta nace activa y una edición no lo cambia (DC-118, F-97). Al pasar un cargo a «cargado» guarda su importe (DC-15). Rechaza las fechas que no sean del año natural del recibo, salvo con `permitirFueraDeAnio` (DC-14, DC-29). Un cargo pagado que cambia fuera del mes en que vence lanza un 409, salvo con `permitirPagados`, que la ruta solo activa para un administrador; `rol` solo decide el consejo del mensaje (`cambiaCargoPagado`, DC-100, F-91). Comprueba que cada cargo con `id` pertenece al recibo que se guarda (`AND recibo_id = ?` en la lectura y en el `UPDATE`) y rechaza con 400 el ajeno sin escribir nada (S-25). Guarda el concepto sin espacios sobrantes y en minúsculas (DC-31, F-44). Devuelve `{ fechasReescritas, fechasConservadas }` |
| `limpiarSinPagar(id, cargos, usuarioId)` | Borra los cargos sin pagar de un recibo inactivo y conserva siempre los pagados; sin pagados, borra el recibo. Bloquea el recibo y todos sus cargos, y solo actúa si coinciden con `cargos` (F-89, DC-101). Comparte con `deleteRecibo` el borrado del recibo vacío. El detalle está en [API de Recibos](../routes/recibos.md#limpiar-los-cargos-sin-pagar-post-apirecibosidlimpiar-sin-pagar) |
| `deleteRecibo(id, fecha, periodicidad, hoy, forzar, usuarioId, rol)` | Elimina un recibo completo o solo una fecha de cargo específica. Si el recibo tiene cargos pagados, o la fecha indicada está pagada y no es del mes en curso, o el recibo tiene sucesor, lanza un error con `status` 409 y no borra nada; una fecha pagada del mes en curso sí puede borrarse (para rectificar). Con `forzar` (la ruta lo activa solo para el administrador con `permitirPagados=1`, DC-21) se omite la comprobación de cargos pagados. Al borrar un recibo con origen, marca `replicar = 0` en el origen (DC-18). Valida `id` y `fecha` con `validarBorradoRecibo` y, si el recibo no tiene ningún cargo en esa fecha, lanza un 404 y deshace la transacción (F-87) |
| `generarFechasDelAnio(fechaInicial, periodicidad)` | Devuelve las fechas de la secuencia anclada en `fechaInicial` que caen en su mismo año natural (DC-16). Si el día no existe en un mes, usa el último día |
| `fechasFaltantes(fechaInicial, periodicidad, fechasExistentes, anioActual, hoy)` | Devuelve los meses de la secuencia anclada en `fechaInicial` que no tienen cargo en el año en curso, nunca antes de `fechaInicial` ni en un ejercicio cerrado. Cada fecha lleva `generable`: verdadero si es posterior al último cargo o un hueco cuya fecha aún no ha llegado (DC-22) |
| `completarFechasAnio(reciboId, anioActual, hoy)` | Añade a un recibo las fechas generables de `fechasFaltantes` (botón «Generar nuevas fechas»). Devuelve cuántas añadió; error 404 si el recibo no existe y 409 si no tiene fechas o su ejercicio está cerrado. El año en curso se calcula en la zona horaria de los ajustes |
| `generarRecibosAnio(simular, fechaSimulada = null)` | Lanza el procedimiento anual; por defecto simula hoy. El segundo parámetro admite solo un 1 de diciembre YYYY-MM-DD en simulación; lo convierte de mediodía en la zona de Ajustes a UTC. Con ejecución real y fecha informada lanza error con status 400. Devuelve las filas brutas del procedimiento; la ruta separa recibos y avisos generales (U-13/DC-36) |
| `importeDelCargo(estado, cargoActual, cargoPeticion, importeRecibo)` | Importe que debe guardarse en un cargo: si está «cargado», el indicado, el que ya tuviera o el del recibo; si está pendiente, solo uno personalizado (si coincide con el del recibo queda vacío) (DC-15) |
| `getValidValues(column, table)` | Función interna (no se exporta): obtiene valores válidos para campos ENUM o categorías |
| `generarFechasFuturas(fechaInicial, periodicidad, cantidad)` | Devuelve las primeras `cantidad` fechas de la secuencia anclada en `fechaInicial` (DC-16), sin límite de año: si el día no existe en un mes usa el último día (F-12 corregido) y no depende de la zona horaria. La usa `pushRecibo` al reescribir fechas en modo automático. Se exporta para las pruebas de `backend/test/fechas.test.mjs` |

## Un recibo por año (DC-14, DC-23)

Cada recibo es el recibo de un año natural: todas sus fechas de cargo caen dentro del mismo año. Al cambiar de año no se modifica el recibo, sino que se crea otro enlazado con el anterior mediante `recibo_origen_id` (cada recibo tiene como mucho un sucesor). Los recibos de años pasados no se modifican nunca. Por eso la tabla `recibos_historico` ya no existe: los cargos pagados están en `fechas_cargo`.

La migración `0003_partir_recibos_por_anio.sql` parte los recibos que tenían fechas en más de un año en un recibo por año, enlazados entre sí. Cada trozo conserva solo las fechas que ya tenía y su `fecha_inicial` es la primera fecha de la secuencia en ese año, anclada en la del recibo original. Es repetible: si ya no quedan recibos con fechas en dos años, no modifica nada.

El procedimiento `generar_recibos_anio` y el evento diario que crean los recibos del año siguiente existen (DC-17, DC-24); ver [generar_recibos_anio](./generar_recibos_anio.md).

## Validación del año al guardar (DC-14, DC-29)

`pushRecibo` rechaza (lanza un error que la ruta devuelve como 400) cualquier fecha que caiga fuera del año natural del recibo. El año del recibo es:

- En un recibo nuevo: el de `fecha_inicial` o, en modo manual sin ella, el de la primera fecha de cargo.
- En un recibo existente: el de su `fecha_inicial` guardada (si no la tiene, el de su primer cargo).

Se comprueban las fechas de cargo recibidas en modo manual, la `fecha_inicial` recibida al editar y, al editar en modo automático, las fechas pendientes que se reescribirían (una `fecha_inicial` que desplace la secuencia al año siguiente se rechaza). Los cargos sin fecha (solo estado o comentario) no se comprueban. El error nombra el año y las fechas que sobran, y el recibo no se modifica. Para trabajar en otro año se usa otro recibo (lo crea el evento anual, DC-17).

Con `permitirFueraDeAnio = true` la comprobación se omite y se deja una traza con las fechas admitidas. La ruta solo lo activa si el cuerpo trae `permitirFueraDeAnio: true` y quien guarda es administrador (interruptor de sesión «Permitir declarar fechas fuera del año en curso» de Ajustes, DC-29).

## Algoritmos Clave

### Filtrado Avanzado

La función `getRecibos()` implementa un sistema de filtrado flexible que permite:

1. Filtrar por una fecha específica o un rango de fechas (formato: 'fecha_inicio a fecha_fin')
2. Filtrar por año, extrayendo automáticamente el año de las fechas de cargo
3. Filtrar por estado de actividad, con conversión automática de diferentes formatos (booleano, string, número)
4. Combinar múltiples filtros simultáneamente para búsquedas precisas

### Gestión de Periodicidades

El sistema maneja de forma diferenciada los recibos según su periodicidad:

1. **Recibos mensuales**: Se dan de alta con las fechas del año que quedan desde la fecha inicial (hasta 12); como los bimestrales y trimestrales, cada fecha tiene su estado, comentario e importe
2. **Recibos bimestrales/trimestrales**: Pueden tener múltiples fechas de cargo, cada una con su propio estado, comentario e importe
3. **Eliminación inteligente**: Al eliminar una fecha de cargo, el sistema determina automáticamente si debe eliminar también el recibo principal
4. **Recibos anuales**: Una fecha de cargo por año

### Fechas de cargo en modo automático

En un recibo nuevo, `pushRecibo` genera con `generarFechasDelAnio` las fechas desde `fecha_inicial` hasta el 31 de diciembre de ese año (DC-16): un mensual dado de alta en octubre tiene 3 y uno dado de alta en enero tiene 12 (6 bimestrales, 4 trimestrales y 1 anual en un año completo). De `cargo` solo cuenta el `activo` del primer elemento, que es el del recibo (U-37, [contrato](../routes/recibos.md#activo-del-recibo-f-97-dc-118)).

Al actualizar un recibo que ya tiene fechas, calcula la secuencia para el mismo número de fechas y aplica solo las posiciones cuya fecha está en estado `pendiente`. Las fechas con otro estado se conservan (DC-11, F-04). Si una fecha pendiente ya coincide con la calculada, no se toca.

### Importe de cada cargo (DC-15)

Cada fecha de cargo puede tener su importe en `fechas_cargo.importe` (por ejemplo, la factura de la luz cambia cada mes). Vacío significa que el cargo sigue el importe del recibo. Al pasar un cargo a «cargado», `pushRecibo` fija su importe: el indicado en la petición, el que ya tuviera o el del recibo; un cargo pagado lo conserva aunque después cambie el del recibo. Un cargo `pendiente` o `rechazado` solo guarda un importe si es distinto del importe del recibo; si coincide, queda vacío y lo sigue. Al volver de «cargado» a «pendiente» o a «rechazado» sin indicar importe, se vacía. `getRecibos` devuelve ese valor como `importe_cargo`, sin tocar `importe`, que sigue siendo el del recibo.

### Fechas que faltan y «Generar nuevas fechas» (DC-22)

`fechasFaltantes` calcula qué meses de la secuencia, anclada en `fecha_inicial`, no tienen ningún cargo del recibo en el año en curso. Nunca propone fechas anteriores a `fecha_inicial` ni de un ejercicio cerrado (un recibo cuya última fecha es de un año anterior). Cada fecha lleva `generable`: verdadero si es posterior al último cargo del recibo, o si es un hueco intermedio cuya fecha aún no ha llegado. `completarFechasAnio` (botón «Generar nuevas fechas») añade solo las generables; los huecos de fechas ya pasadas solo se pueden añadir a mano con el «+». Los cargos nuevos nacen pendientes. Un recibo inactivo no los admite: `409` (DC-102, F-93).

### Ejercicio cerrado y cargos pagados (DC-18, DC-20, DC-21)

No se puede borrar un recibo con cargos pagados ni uno que tenga sucesor. Un cargo pagado suelto solo se puede borrar durante el mes en que vence (para rectificar). `pushRecibo` aplica la misma regla al editar (F-91, DC-100): compara lo que quedaría con la fila guardada, y sin cambios la admite y conserva su importe. El detalle está en [API de Recibos](../routes/recibos.md#cargos-pagados-al-editar-dc-21-dc-100-f-91). Los recibos de un año anterior al actual son un ejercicio cerrado: `pushRecibo` no los crea, y al editarlos solo admite cambios en los cargos sin pagar, el activo y la privacidad (`cambiaDatosRecibo` compara lo demás con la fila bloqueada, DC-119). El detalle está en [API de Recibos](../routes/recibos.md#ejercicio-cerrado-dc-20-dc-119-f-92). La opción de sesión de Ajustes › Administrar recibos «Permitir editar/borrar recibos pagados» permite al administrador saltarse la regla de los pagados, no la del ejercicio cerrado: el servidor solo la acepta de un administrador (`permitirPagados`) y, con ella, `pushRecibo` admite el cambio y `deleteRecibo` omite la comprobación de cargos pagados (cargos sueltos de meses cerrados y recibos completos); el 409 por recibos de años posteriores se mantiene (DC-21, DC-25).

### Cascada de privacidad y carrera con el recibo anual (DC-75, F-61)

`bloquearCadenaDeRecibos` recorre la cadena de `recibo_origen_id` en los dos sentidos con dos CTE recursivos unidos por `UNION`, bloquea los eslabones en orden ascendente de `id` —dos cascadas simultáneas los piden en el mismo orden y no se interbloquean— y devuelve los ids para que `aplicarPrivacidadEnCadena` cambie solo los del mismo propietario y solo los que cambian de valor.

Entre esa lectura sin bloqueo y el `FOR UPDATE` cabe un eslabón nuevo: el recibo del año siguiente que inserta `generar_recibos_anio`. Por eso, después de bloquear, se releen con bloqueo los sucesores de lo último bloqueado (`SELECT id FROM recibos WHERE recibo_origen_id IN (…) ORDER BY id FOR UPDATE`), como mucho en **tres pasadas** (`MAX_PASADAS = 3`). La relectura tiene que ser con bloqueo: en snapshot una lectura normal no ve lo confirmado después de abrir la transacción y, ante un `INSERT` sin confirmar, el bloqueo compartido que `fk_recibos_origen` pide sobre el padre detiene al que lee hasta su `COMMIT`. Cada pasada que añade eslabones deja traza (`recibos - privacidad en cascada: la relectura con bloqueo añadió N eslabón(es)…`); al agotar el tope se deja otra traza y no se sigue iterando. Medido con dos conexiones sobre una base `_test`: el eslabón creado en el hueco entra en la cascada en dos pasadas y termina con el valor pedido.

Dos límites conocidos, medidos el 2026-11-26 en MariaDB 11.8.8 con el servidor en `READ COMMITTED`:

- El `INSERT … SELECT` de `generar_recibos_anio` espera al `COMMIT` de la cascada y después **aborta con `ER_CHECKREAD` (1020)** en `READ COMMITTED`: la serie no se crea en esa pasada —falla cerrada, nunca guarda el valor anterior— y la reintenta la ejecución siguiente. Cerrarlo exige que el procedimiento lea el origen con bloqueo compartido (`LOCK IN SHARE MODE`; `FOR SHARE` no es sintaxis de MariaDB), trabajo derivado en la issue [#204](https://github.com/ferboiar/timon/issues/204).
- En `REPEATABLE READ` la propia relectura con bloqueo de una fila confirmada después del snapshot termina en `ER_CHECKREAD` y la cascada revierte. El aislamiento del servidor es `READ COMMITTED`.

## Características Especiales

### Validación Contextual

El sistema implementa validaciones específicas según el contexto:

- Verificación de categorías válidas contra la base de datos
- Comprobación de periodicidades permitidas
- Validación de estados conforme a los valores definidos en el esquema
- Validación de formato de fechas (YYYY-MM-DD)
- Verificación de que la cuenta bancaria (`cuenta_id`) exista y sea válida

### Transacciones Atómicas

Las operaciones de eliminación utilizan transacciones para garantizar que:
- La eliminación de fechas de cargo y recibos se realice de manera atómica
- Se revierte automáticamente cualquier operación parcial en caso de error

## Control de Acceso

### Asignación automática de propietario

- Al crear un nuevo recibo, el sistema asigna automáticamente el `propietario_id` a partir del token JWT
- El usuario no envía el propietario en este flujo; la ruta toma su ID del token. Editar o borrar exige visibilidad y permiso (`autorizar` y `propiedad.mjs`), y el `UPDATE` no reasigna el propietario (S-01)
- El frontend no necesita manejar este campo, siendo responsabilidad completa del backend

### Filtrado por propietario

- `getRecibos` no filtra en SQL; la ruta aplica `filtrarVisibles(req.usuario, filas, 'recibos')` antes de responder
- `es_privado = 1` solo llega a su propietario y al admin
- El valor de `es_privado` solo se escribe si la ruta lo envía: `pushRecibo` decide con la relectura `FOR UPDATE` y, cuando cambia, recorre la cadena en los dos sentidos y actualiza los eslabones del mismo propietario (DC-75)
- Un registro no visible tampoco se edita ni se borra (403)

## Validaciones y Manejo de Errores

- Verificación de presencia de campos obligatorios (concepto, periodicidad, importe, categoría, cuenta_id), con un mensaje que nombra los campos que faltan (un importe vacío o 0 cuenta como falta)
- Validación de tipos y límites con `validarRecibo`: concepto, importes, fechas, cuenta, comentario (65 535 bytes UTF-8), activo e identificadores. El contrato está en [la API de Recibos](../routes/recibos.md#validaciones)
- Comprobación de valores permitidos (categorías existentes, periodicidades válidas)
- Verificación de que las fechas caen en el año natural del recibo (DC-14), salvo `permitirFueraDeAnio` (DC-29)
- Pertenencia del cargo al recibo (S-25): un cargo con `id` se lee y se actualiza con `AND recibo_id = ?`; si no pertenece al recibo que se guarda (o no existe), la operación responde 400 con «El cargo indicado no pertenece a este recibo.», revierte la transacción y no escribe nada
- Manejo detallado de errores con mensajes descriptivos para facilitar la depuración

## Consideraciones de Rendimiento

- Uso de índices en las claves foráneas para optimizar las consultas JOIN
- Liberación inmediata de conexiones para maximizar la disponibilidad del pool
- Uso de transacciones para operaciones que afectan a múltiples tablas
- Consultas optimizadas con filtros aplicados directamente en la base de datos

## Trazas en el log

`pushRecibo` deja trazas con el formato «módulo - acción: datos» (DC-09): en modo automático para las fechas de un recibo con fechas y, siempre, al rechazar o admitir fechas fuera de año:

| Traza | Cuándo |
|-------|--------|
| `pushRecibo - Recibo …: fecha A -> B (fechas_cargo …)` | Una fecha pendiente se ha reescrito |
| `pushRecibo - Recibo …: fecha … conservada por estar …` | La fecha no está pendiente y no se toca |
| `pushRecibo - Recibo …: fecha … sin cambios` | La fecha pendiente ya coincidía con la calculada |
| `pushRecibo - Recibo …: modo automático, N fechas reescritas y M conservadas` | Resumen al terminar |
| `pushRecibo - Recibo …: fechas fuera del año …` | Se rechazan fechas fuera del año del recibo (DC-14) |
| `pushRecibo - Recibo …: fechas fuera del año … admitidas por permitirFueraDeAnio` | Un administrador las admitió con el interruptor de sesión (DC-29) |
| `pushRecibo - Recibo …: cargo … rechazado por no pertenecer al recibo` | El `id` del cargo no pertenece al recibo que se guarda; se rechaza con 400 y no se escribe nada (S-25) |
| `pushRecibo - Concepto normalizado a minúsculas: …` | Cuando el concepto llega con mayúsculas o espacios; se guarda en minúsculas y sin espacios sobrantes (F-44, DC-31) |

## Trazabilidad y borrado (F-50, F-10, F-53, DC-74)

pushRecibo escribe modificado_por en el alta y en los UPDATE, y actualiza recibos.modificado_por/updated_at cuando cambian las fechas de cargo. Desde la migración 0010, cada fila de fechas_cargo guarda el autor de la escritura directa: altas y ediciones de pushRecibo. Activar o desactivar solo cambia el autor del recibo (DC-118, que retira la excepción de DC-74). Las fechas creadas por completarFechasAnio son derivadas y quedan a NULL. completarFechasAnio y el borrado de una sola fecha también actualizan el padre. Las filas anteriores a la 0010 y las que deja el borrado del usuario quedan a NULL. deleteRecibo traduce defensivamente una referencia FK a 409 de negocio (F-10).

## Referencias

- [API de Recibos](../routes/recibos.md) - Rutas que utilizan estas funciones
- [Documentación de BillService](../services/BillService.md) - Cliente que eventualmente llama a estas funciones
- [Componente ListBills](../components/ListBills.md) - Interfaz de usuario para recibos

## Vista previa y simulación de diciembre (U-13)

U-13/DC-36 distingue «Vista previa de hoy» de «Simular el próximo 1 de diciembre», sin selector. El servidor calcula el día en la zona de Ajustes: este año antes del 1 de diciembre, hoy si es ese día y el siguiente año después. La simulación proyecta los datos actuales y no predice cambios futuros. No escribe ni habilita «Generar ahora». La ejecución real sigue independiente del interruptor automático; solo se habilita con recibos de una vista previa de hoy y se recalcula al confirmar. Los avisos generales no cuentan como recibos; los avisos de cadencia permanecen asociados a cada recibo.

### Referencia interna de la simulación

`fechaSimulada` solo admite un 1 de diciembre en simulación. Se convierte el mediodía local de esa fecha a UTC para `p_ahora`. Sin simulación se pasa NULL y se usa el reloj real. El procedimiento SQL y su límite anual no se modifican.
