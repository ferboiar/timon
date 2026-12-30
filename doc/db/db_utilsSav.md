# Utilidades de Base de Datos para Ahorros

## Descripción General

Este módulo contiene todas las funciones de acceso a la base de datos relacionadas con ahorros y sus movimientos. Implementa operaciones CRUD básicas para la gestión completa de ahorros y los movimientos asociados en la aplicación Timon.

## Características Principales

- Gestión completa de ahorros y sus movimientos asociados
- Actualización automática de saldos de ahorro al crear, editar o eliminar movimientos
- Crear, editar o eliminar un movimiento, y editar un ahorro, se ejecutan en una transacción: se guarda todo o no se guarda nada
- La capa de base de datos no actúa sobre un movimiento que no pertenezca al ahorro recibido: `pushMovimiento` rechaza con 400 `PADRE_INCORRECTO` y las lecturas y escrituras de movimientos se acotan con `ahorro_id` (S-26)
- Soporte para diferentes periodicidades de ahorro
- Validación de parámetros obligatorios

## Estructura de Datos

### Tabla `ahorros`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `id` | INT | Clave primaria |
| `concepto` | VARCHAR | Nombre o concepto del ahorro |
| `descripcion` | VARCHAR | Descripción detallada (opcional) |
| `ahorrado` | DECIMAL | Valor inicial más la suma de los movimientos. Se edita a mano solo mientras el ahorro no tiene movimientos (DC-10) |
| `fecha_objetivo` | DATE | Fecha objetivo para completar el ahorro (opcional) |
| `periodicidad` | ENUM | Opciones consultadas al esquema por getPeriodicidades; no se deducen de filas de prueba. La opción vacía se guarda NULL. Cadencias explícitas diaria/semanal pendientes de ampliar respecto a 0001 (F-37) |
| `importe_periodico` | DECIMAL | Cantidad sugerida a ahorrar por periodo (`>= 0`, U-30) |
| `activo` | TINYINT | Estado del ahorro (1 activo, 0 inactivo) |
| `propietario_id` | INT | Usuario que creó el ahorro; obligatorio al crear |
| `es_privado` | TINYINT | 1 = solo lo ven su propietario y el admin; los movimientos heredan la visibilidad del ahorro. El listado filtra con `filtrarVisibles` (S-01, DC-48). `pushSaving` solo lo escribe si la ruta le pasa un valor (con `null` conserva el guardado) y el cambio lo autoriza DC-75 |
| `modificado_por` | INT | Usuario que realizó la última escritura (opcional, FK a `users.id` con `ON DELETE SET NULL`, F-50, migración 0006) |
| `created_at` | TIMESTAMP | Fecha y hora de creación (`DEFAULT CURRENT_TIMESTAMP`) |
| `updated_at` | TIMESTAMP | Fecha y hora de última actualización (`ON UPDATE CURRENT_TIMESTAMP`) |

### Tabla `ahorros_movimientos`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `id` | INT | Clave primaria |
| `ahorro_id` | INT | Referencia al ahorro asociado |
| `importe` | DECIMAL | Cantidad del movimiento |
| `fecha` | DATE | Fecha del movimiento |
| `tipo` | ENUM | Tipo de movimiento: 'regular', 'extraordinario' |
| `descripcion` | VARCHAR | Descripción del movimiento (opcional) |
| `modificado_por` | INT | Usuario que realizó la última escritura (opcional, FK a `users.id` con `ON DELETE SET NULL`, F-53, DC-74, migración 0010) |

## Funciones Principales

### Gestión de Ahorros

| Función | Descripción |
|---------|-------------|
| `getSavings()` | Obtiene todos los ahorros ordenados alfabéticamente por concepto |
| `pushSaving(id, concepto, ...)` | Valida todos los campos con `validacionAhorros.mjs` antes de conectar y comprueba `periodicidad` contra el `ENUM` vivo (sin distinguir mayúsculas). Al crear exige el propietario y guarda el valor inicial de `ahorrado`; al actualizar, solo permite cambiar `ahorrado` si no hay movimientos y conserva los campos omitidos (`undefined`), leídos con la fila bloqueada (F-99, DC-109). Guarda el concepto sin espacios sobrantes y en minúsculas (DC-31, F-44, F-66) y rechaza con `400` los textos mal formados en `concepto` o `descripcion` (O-44, DC-91) |
| `deleteSavings(savings)` | Elimina uno o más ahorros por la lista de identificadores validados (`id IN (…)`) y rechaza con 400 la lista vacía o con identificadores que no sean enteros positivos (S-26); los movimientos caen por la clave foránea en cascada (0001) |
| `getPeriodicidades()` | Obtiene las periodicidades definidas en el esquema |

### Gestión de Movimientos

| Función | Descripción |
|---------|-------------|
| `getMovimientos(ahorroId)` | Obtiene los movimientos asociados a un ahorro específico |
| `pushMovimiento(id, ahorro_id, ...)` | Valida entrada con `validacionAhorros.mjs` antes de conectar (rechaza con `400` la descripción mal formada, O-44), crea o actualiza un movimiento y ajusta `ahorrado` con la diferencia respecto al importe anterior en una transacción; si el ajuste desborda `DECIMAL(10,2)`, revierte y responde `409` (F-66). Al editar toma el ahorro del propio movimiento, rechaza con 400 `PADRE_INCORRECTO` si la petición indica otro, bloquea al padre y acota la relectura y el `UPDATE` con `AND ahorro_id = ?` (S-26) |
| `deleteMovimiento(id, usuarioId = null)` | Elimina un movimiento y resta su importe de `ahorrado`, en una transacción (si el ajuste desborda `DECIMAL(10,2)`, revierte y responde `409`, F-66). Localiza el ahorro del movimiento, lo bloquea y relee y borra la fila con `AND ahorro_id = ?` (S-26) |

## Pertenencia padre-hijo de los movimientos (S-26)

La ruta comprueba que el `ahorro_id` recibido coincide con el del movimiento (S-18), pero la capa de base de datos no se apoya solo en esa comprobación: cada consulta de un movimiento por su `id` se acota con el ahorro al que pertenece. El rechazo es un `ErrorDeNegocio` 400 con código `PADRE_INCORRECTO`, revierte la transacción entera, deja traza en el log (DC-09) y no escribe ni la fila ajena ni la propia.

| Función | Cómo acota cada consulta |
|---|---|
| `pushMovimiento` | Edición: lee el `ahorro_id` del movimiento; si la petición trae otro, rechaza con 400 antes de bloquear o escribir. Bloquea el ahorro (`SELECT id FROM ahorros … FOR UPDATE`), relee el movimiento con `AND ahorro_id = ? FOR UPDATE` y acota el `UPDATE` con `AND ahorro_id = ?`. Alta: bloquea también el ahorro antes de insertar, así que dos altas simultáneas esperan su turno en vez de interbloquearse, y responde `404` si el ahorro se ha borrado entretanto (F-104); el ajuste de `ahorrado` actualiza la fila del padre. |
| `deleteMovimiento` | No recibe el ahorro: lo localiza desde el propio movimiento, bloquea al padre, relee con `AND ahorro_id = ? FOR UPDATE` y borra con `AND ahorro_id = ?`, comprobando que la baja alcanza una fila (si no, 404 y revierte). El ajuste de `ahorrado` usa el ahorro de esa lectura. |
| `deleteSavings` | No recibe ids de movimientos: borra los ahorros por la lista validada de identificadores y los movimientos caen por la clave foránea en cascada. Rechaza con 400 la lista vacía o con identificadores que no sean enteros positivos (la ruta ya la valida con `leerListaEnterosPositivos`). |
| `getMovimientos` | Filtra por `ahorro_id` desde el principio; no recibe ids de movimiento. |

Orden de bloqueo: primero el ahorro y después el movimiento (DC-39). La prueba nueva reproduce el cruce con dos ahorros, comprueba el 400 y la ausencia de escrituras, y ejercita la edición, el borrado de movimiento y las listas de borrado. La ventana de concurrencia entre la primera lectura y el bloqueo no se ha reproducido con dos sesiones simultáneas.

## Algoritmos Clave

### Actualización Automática de Saldos

El sistema implementa un mecanismo automático para actualizar los saldos de los ahorros cuando se realizan las siguientes operaciones:

1. Al añadir un movimiento: el saldo del ahorro aumenta con su importe (un importe negativo es una retirada)
2. Al eliminar un movimiento: el saldo del ahorro disminuye con el importe del movimiento eliminado
3. Al editar un movimiento: solo se aplica la diferencia entre el importe nuevo y el anterior; si cambia solo la fecha o la descripción, el saldo no varía. El ahorro afectado se toma de la base de datos, no de lo que envíe el cliente; si lo enviado no coincide, la operación se rechaza con 400 `PADRE_INCORRECTO` y no cambia nada (S-26)

Estas operaciones mantienen el ajuste de saldo dentro de sus transacciones; no auditan datos preexistentes ni escrituras externas.

### Saldo inicial y bloqueo de `ahorrado`

`ahorrado` es el valor inicial del ahorro más la suma de sus movimientos (DC-10 del registro de mantenimiento). `pushSaving` aplica esta regla al actualizar un ahorro:

- Sin movimientos: `ahorrado` se puede cambiar a mano, por ejemplo para corregir un valor inicial erróneo.
- Con movimientos: `ahorrado` queda bloqueado. Si la petición trae un valor distinto del guardado, se rechaza con un error y no se modifica nada; el valor se corrige añadiendo un movimiento positivo o negativo.
- Un `ahorrado` nulo en la base de datos se trata como 0 al sumar o restar movimientos.

## Características Especiales

### Gestión de Movimientos Regular y Extraordinarios

regular y extraordinario son etiquetas elegidas por el usuario: no hay generación ni comprobación de un plan periódico. Esta clasificación puede facilitar:

- El análisis del comportamiento de ahorro del usuario
- La planificación financiera basada en ingresos regulares vs. extraordinarios

### Ordenamiento Cronológico

getMovimientos ordena por fecha ASC; no establece desempate entre movimientos del mismo día.

## Validaciones y Manejo de Errores

Las funciones implementan validaciones para:
- Validar los campos de ahorros y movimientos con `validacionAhorros.mjs` antes de abrir conexión (longitudes en puntos de código Unicode, textos bien formados —rechazo `400` de sustitutos UTF-16 sueltos, O-44—, formato decimal `DECIMAL(10,2)` con dos decimales como máximo (F-83), `importe_periodico >= 0` —U-30: `400` «El ahorro sugerido no puede ser negativo.»—, fechas reales de calendario entre los años 1000 y 9999 (DC-96), `activo` `0`/`1`, `tipo` `regular`/`extraordinario` sin distinguir mayúsculas) y `periodicidad` contra el `ENUM` vivo en la conexión de `pushSaving` (F-66)
- Traducir `ER_WARN_DATA_OUT_OF_RANGE` en `UPDATE ahorros` a `409` tras revertir la transacción en `pushMovimiento` y `deleteMovimiento` (F-66; requiere `STRICT_TRANS_TABLES` activo en MariaDB, verificado en producción y no fijado por `db_connection.mjs`)
- Exigir el propietario (`propietario_id`) al crear un ahorro
- Rechazar el cambio de `ahorrado` en un ahorro con movimientos (409)
- Revertir la transacción completa si falla cualquier sentencia al guardar o eliminar un movimiento
- Validar la existencia de registros antes de realizar operaciones de actualización
- Capturar y relanzar errores con mensajes descriptivos para facilitar la depuración

## Consideraciones de Rendimiento

- No se ha verificado un plan de ejecución ni medido rendimiento: no se garantiza que todas las consultas utilicen índices
- La actualización de saldos se realiza en la misma transacción que la operación de movimiento, reduciendo el número de conexiones necesarias
- Se implementa manejo eficiente de conexiones mediante un pool de conexiones

## Trazas en el log

Cada operación deja trazas en el log del backend con el formato «módulo - acción: datos» (DC-09):

| Traza | Cuándo |
|-------|--------|
| `pushMovimiento - Nuevo movimiento del ahorro …` | Al crear un movimiento |
| `pushMovimiento - Editando el movimiento ID … : importe A -> B (diferencia D)` | Al editar un movimiento |
| `pushMovimiento - Rechazado: el movimiento … pertenece al ahorro …, no al …` | Cuando la petición indica un ahorro distinto del dueño del movimiento (S-26); no escribe nada |
| `pushMovimiento - Transacción confirmada …` o `… revertida …` | Al terminar o fallar |
| `deleteMovimiento - Eliminando el movimiento ID …` y las de transacción | Al eliminar un movimiento |
| `pushSaving - Nuevo ahorro: …` | Al crear un ahorro |
| `pushSaving - Ahorro … sin movimientos: valor inicial de ahorrado A -> B` | Al corregir el valor inicial |
| `pushSaving - Rechazado: …` | Al intentar cambiar `ahorrado` con movimientos |
| `pushSaving - Concepto normalizado a minúsculas: …` | Cuando el concepto llega con mayúsculas o espacios; se guarda en minúsculas y sin espacios sobrantes (F-44, DC-31) |
| `deleteSavings - Rechazado: …` | Si el borrado falla por una clave foránea (defensivo, F-10) |

## Trazabilidad y campos opcionales (F-50, F-52, F-53, DC-74)

En un alta, pushSaving guarda NULL en descripcion, fecha_objetivo, periodicidad e importe_periodico cuando el cliente los omite; al editar los conserva (F-99). Las altas y ediciones guardan modificado_por; pushMovimiento y deleteMovimiento actualizan ahorros.modificado_por y ahorros.updated_at en la misma transacción que ahorrado. Desde la migración 0010, ahorros_movimientos.modificado_por guarda el autor del alta y de la edición del movimiento con pushMovimiento. No hay escritura de sistema sobre esa tabla: el único NULL es el de las filas anteriores a la migración o el que deja el borrado del usuario (ON DELETE SET NULL).

## Referencias

- [API de Ahorros](../routes/ahorros.md) - Rutas que utilizan estas funciones
- [Documentación de SavService](../services/SavService.md) - Cliente que eventualmente llama a estas funciones
- [Componente Savings](../components/Savings.md) - Interfaz de usuario para ahorros y movimientos

## Transacciones, validación y trazas verificadas

Crear un ahorro es un INSERT sin transacción explícita. Editarlo bloquea la fila FOR UPDATE, cuenta sus movimientos y compara ahorrado redondeando a céntimos. Crear, editar o borrar movimientos sí usa transacción; cambiar solo descripción o fecha no varía el saldo. Al editar, el ahorro se toma del propio movimiento y, si el `ahorro_id` enviado no coincide, se rechaza con 400 `PADRE_INCORRECTO` sin escribir nada (S-26). La edición y el borrado de un movimiento bloquean primero el ahorro y después la fila del movimiento, en ese orden.

`pushSaving` y `pushMovimiento` validan con `validacionAhorros.mjs` antes de abrir conexión: longitudes en puntos de código Unicode (midiendo `concepto` sobre el valor normalizado por `normalizarConceptoAhorro`, que delega en `normalizarTextoIdentificativo` de `validacionTexto.mjs` y es la misma función que usa `pushSaving` al persistir, F-68, O-44), finitud, rango `DECIMAL(10,2)` (`±99999999.99`) y dos decimales como máximo (F-83), `importe_periodico >= 0` (U-30: `400` «El ahorro sugerido no puede ser negativo.» antes de abrir conexión), fechas reales de calendario `YYYY-MM-DD` entre los años 1000 y 9999 (`validacionFechaDecimal.mjs`, O-40, DC-96), `activo` estricto (`0`/`1`), `tipo` (`regular`/`extraordinario` sin distinguir mayúsculas) y pertenencia de `periodicidad` al `ENUM` vivo en la conexión de `pushSaving` (F-66; cuando `periodicidad` es texto no vacío fuera del `ENUM`, en ruta la comprobación de existencia/propiedad `404`/`403` precede a `pushSaving`). La traducción `409` por desbordamiento de saldo en `UPDATE ahorros` (`ER_WARN_DATA_OUT_OF_RANGE`) asume modo estricto (`STRICT_TRANS_TABLES`, verificado activo en `conta_hogar`). Los importes de `ahorrado` y movimientos pueden ser negativos; `importe_periodico` debe ser `>= 0` (U-30). `deleteSavings` valida en la capa de base de datos la lista de identificadores (entero positivo y lista no vacía) y borra solo las filas padre indicadas (S-26); `ahorros_movimientos` tiene ON DELETE CASCADE en 0001 (comprobado en la migración), así que sus movimientos se borran con el ahorro y no hay fallo por FK. La traducción de ER_ROW_IS_REFERENCED_2 a «No se puede eliminar el ahorro porque tiene registros asociados» (409) es defensiva y no se ha provocado (F-10). Con O-44 los textos mal formados (sustitutos UTF-16 sueltos) se rechazan con `400` (`esTextoBienFormado`) y el contrato cambia en cuatro grupos respecto a F-66: (a) mal formado aislado, `201` con `U+FFFD` → `400`; (b) con otro defecto de validación, `400` con mensaje de caracteres no válidos (en la edición de un movimiento con `PADRE_INCORRECTO` cambia también el código); (c) con conflicto de estado, `409` → `400`; (d) con `id` o `ahorro_id` inexistente o ajeno, `404`/`403` → `400`; se conservan el `403` de `autorizar` y el `400` de `leerEnteroPositivo`.

Periodicidad e importe sugerido no generan aportaciones automáticas. Ya existe uso manual sin patrón con periodicidad NULL; las opciones diaria/semanal deben distinguirse del esquema de pruebas (F-37).

Todas las trazas tabuladas existen: nuevo, edición con diferencia, rechazo, confirmación y reversión. Las funciones liberan la conexión en finally. No se ha hecho una prueba nueva de concurrencia ni de fallo del rollback.
