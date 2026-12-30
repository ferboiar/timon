# API de Ahorros

## Descripción General

Este módulo implementa las rutas de la API REST para la gestión de ahorros y sus movimientos asociados. Sirve como capa intermedia entre la interfaz de usuario y las funciones de acceso a la base de datos.

## Rutas Implementadas

| Método HTTP | Ruta | Descripción |
|-------------|------|-------------|
| `GET` | `/api/ahorros` | Obtiene todos los ahorros |
| `POST` | `/api/ahorros` | Crea o actualiza un ahorro |
| `DELETE` | `/api/ahorros` | Elimina uno o más ahorros |
| `GET` | `/api/ahorros/periodicidades` | Obtiene las periodicidades válidas |
| `GET` | `/api/ahorros/{ahorroId}/movimientos` | Obtiene movimientos de un ahorro específico |
| `POST` | `/api/ahorros/movimientos` | Crea o actualiza un movimiento |
| `DELETE` | `/api/ahorros/movimientos/{id}` | Elimina un movimiento específico |

## Características Principales

- Gestión completa de ahorros y sus movimientos asociados 
- El borrado valida la lista de IDs con `leerListaEnterosPositivos` y los movimientos validan sus identificadores antes de la base (F-43); `pushSaving` normaliza a NULL los campos opcionales (F-52); `POST /api/ahorros` y `POST /api/ahorros/movimientos` validan los campos de entrada con `validacionAhorros.mjs` antes de consultar la base (F-66) y rechazan con `400` los textos mal formados (O-44, DC-91)
- Manejo detallado de errores con mensajes descriptivos
- Las lecturas responden a un fallo técnico con la utilidad común `responderError`, sin textos 500 propios (F-60)
- Soporte para operaciones en lote (eliminación múltiple)
- Endpoints específicos para obtener valores enumerados (periodicidades)

## Detalles de Implementación

### Obtener todos los ahorros (GET /api/ahorros)

Esta ruta devuelve un array con todos los ahorros registrados en el sistema. Los datos son obtenidos directamente desde la función `getSavings()` del módulo de utilidades de base de datos. Las columnas `DATE` (`fecha_objetivo` y, en los movimientos, `fecha`) se devuelven como texto `YYYY-MM-DD` (F-13, DC-05); `created_at` y `updated_at`, donde existen, siguen siendo instantes ISO en UTC.

### Crear o actualizar un ahorro (POST /api/ahorros)

Esta ruta permite crear un nuevo ahorro o actualizar uno existente si se proporciona un ID.

#### Campos del cuerpo de la solicitud:

| Campo | Tipo | Descripción | Requerido |
|-------|------|-------------|-----------|
| `id` | Number | ID del ahorro (null para crear nuevo) | No |
| `concepto` | String | Concepto o nombre del ahorro: texto obligatorio, bien formado (sin sustitutos UTF-16 sueltos, O-44) y de 1 a 30 caracteres medidos en puntos de código tras recortar espacios (F-66); el servidor lo guarda en minúsculas (DC-31, F-44) | Sí |
| `descripcion` | String | Descripción detallada del ahorro (texto opcional, bien formado —sin sustitutos UTF-16 sueltos, O-44—, de hasta 255 caracteres en puntos de código, F-66) | No |
| `ahorrado` | Number | Al crear, valor inicial. Al actualizar, solo se admite un cambio si el ahorro no tiene movimientos; en otro caso la petición se rechaza con 409. Admite decimal estándar en `DECIMAL(10,2)` (`±99999999.99`, F-66) | No |
| `fecha_objetivo` | String | Fecha real de calendario para completar el objetivo de ahorro (`YYYY-MM-DD`, F-66) | No |
| `periodicidad` | String | Frecuencia de ahorro perteneciente al `ENUM` vigente (`GET /api/ahorros/periodicidades`, sin distinguir mayúsculas; F-37 pendiente de ampliar) | No |
| `importe_periodico` | Number | Cantidad sugerida a ahorrar por periodo (`DECIMAL(10,2)` no negativo, `>= 0`: `[0, 99999999.99]`; F-66, U-30) | No |
| `activo` | Number | Estado del ahorro (`0` o `1`, también como texto `'0'`/`'1'`; en un alta, `1` si se omite, F-52, F-66) | No |
| `es_privado` | Number | `0` compartido, `1` privado (DC-75). Omitido conserva el valor guardado (`COALESCE`). Un valor distinto del actual solo lo escribe el propietario del ahorro o un administrador; si no, 403 con `codigo: PRIVACIDAD_NO_PERMITIDA`. Los movimientos heredan la visibilidad del ahorro | No |

#### Campos omitidos y `null` al editar (F-99, DC-109)

Al editar, omitir un campo opcional lo conserva. En un alta, lo omitido toma su valor por defecto: `ahorrado` 0, `activo` 1 y el resto vacío.

| Campo | Omitido | `null` |
|---|---|---|
| `descripcion` | Se conserva | Se conserva; para borrarla, `''` |
| `fecha_objetivo`, `periodicidad`, `importe_periodico` | Se conserva | Se borra |
| `activo` | Se conserva | `400` |
| `ahorrado`, sin movimientos | Se conserva | Se borra: queda sin valor y cuenta como 0 |
| `ahorrado`, con movimientos | Se conserva | Cuenta como 0: `409` si el saldo no es 0; si ya es 0, se conserva |

El `409` es la regla de DC-10: con movimientos, el saldo solo cambia añadiendo otro, y borrarlo también sería cambiarlo.

#### Propietario y valor de `ahorrado`

Al crear un ahorro, el propietario (`propietario_id`) se toma del usuario autenticado (`req.usuario.id`); no se acepta desde el cuerpo de la petición. `ahorrado` es el valor inicial más la suma de los movimientos (DC-10): se puede corregir mientras no haya movimientos y, a partir de ahí, solo cambia añadiendo movimientos positivos o negativos.

### Eliminar ahorros (DELETE /api/ahorros)

Esta ruta permite eliminar uno o más ahorros basándose en sus IDs. Acepta un array de IDs en el cuerpo de la petición bajo la propiedad `savings`. Si la base de datos rechaza el borrado por una clave foránea, responde 409 (F-10).

### Obtener periodicidades (GET /api/ahorros/periodicidades)

Devuelve un array con las periodicidades definidas en el esquema de la base de datos. Estas periodicidades representan las opciones válidas para el campo `periodicidad` de un ahorro.

### Gestión de Movimientos

Las rutas de movimientos permiten:
- Obtener todos los movimientos asociados a un ahorro específico
- Crear o actualizar movimientos individuales
- Eliminar movimientos existentes

Los movimientos representan aportaciones a un objetivo de ahorro y pueden ser de tipo "regular" o "extraordinario".

Crear, editar y eliminar un movimiento ajusta `ahorrado` en la misma transacción. Al editar, solo se suma la diferencia entre el importe nuevo y el anterior, y el ahorro afectado es el que ya tiene el movimiento en la base de datos (el `ahorro_id` del cuerpo solo se usa al crear). Si algo falla, no se guarda ningún cambio. Las altas simultáneas en un mismo ahorro se guardan todas, una detrás de otra (F-104); la API no descarta altas repetidas.

Desde la migración 0010, `GET /api/ahorros` y `GET /api/ahorros/:ahorroId/movimientos` devuelven `modificado_por` (solo el id del usuario, sin nombre): el del ahorro y el de cada movimiento. El movimiento guarda el autor de su alta o edición; no hay escritura de sistema sobre esa tabla (F-53, DC-74).

## Trazas en el log

Las operaciones sobre ahorros y movimientos escriben sus pasos en el log del backend (DC-09); el detalle está en [db_utilsSav](../db/db_utilsSav.md#trazas-en-el-log).

## Manejo de Errores

Las rutas usan la utilidad común `backend/src/utils/errorDeNegocio.mjs` (F-47):

1. **Error de negocio** (`ErrorDeNegocio` o una clase heredada): se devuelve su mensaje con su código HTTP (400, 403, 404 o 409). Un ahorro con movimientos no admite cambiar `ahorrado` (409), un movimiento que desborda `DECIMAL(10,2)` en `ahorrado` al crearse, editarse o eliminarse responde `409` tras revertir la transacción (F-66), y un ahorro en uso no se puede borrar (409, defensivo, no provocado), y un texto mal formado en `concepto` o en las descripciones responde 400 con el mensaje del campo (O-44, DC-91).
2. **Error técnico**: se responde **500** con un texto genérico («No se pudieron obtener los ahorros.», «No se pudieron obtener las periodicidades.», «No se pudieron obtener los movimientos.», «No se pudo guardar el ahorro.», «No se pudieron eliminar los ahorros.», «No se pudo guardar el movimiento.», «No se pudo eliminar el movimiento.»), sin detalle interno. El detalle saneado queda en el log del servidor con el contexto de la operación (`ahorros - GET`, `ahorros - GET periodicidades`, `ahorros - POST`, …; F-60, DC-09).

## Dependencias

Este módulo depende directamente de las funciones de base de datos definidas en [`db_utilsSav.mjs`](../db/db_utilsSav.md), que manejan todas las operaciones de base de datos relacionadas con ahorros y movimientos.

## Validación y campos opcionales (F-43, F-52, F-66, F-68, U-30)

Las altas y ediciones de `POST /api/ahorros` y `POST /api/ahorros/movimientos` validan los campos estáticos en la ruta con `validacionAhorros.mjs` antes de consultar existencia, propiedad o abrir transacción (`400` si falta `concepto`, el texto contiene un sustituto UTF-16 suelto —O-44: «El concepto del ahorro contiene caracteres no válidos.» o «La descripción contiene caracteres no válidos.»—, supera 30/255 caracteres en puntos de código Unicode —midiendo el `concepto` sobre el valor normalizado con `normalizarConceptoAhorro`, que delega en `normalizarTextoIdentificativo` de `validacionTexto.mjs` (O-44): recorte y minúsculas, F-68—, `ahorrado`/`importe_periodico`/`importe` no son decimales estándar, superan `±99999999.99` o tienen más de dos decimales (F-83), `importe_periodico < 0` —U-30: «El ahorro sugerido no puede ser negativo.»—, `fecha_objetivo`/`fecha` no existen en el calendario o son anteriores a `1000-01-01` (DC-96), `activo` no es `0`/`1`, `periodicidad` es texto vacío o no es texto, o `tipo` no es `regular`/`extraordinario`). La pertenencia de `periodicidad` al `ENUM` vigente se comprueba después en `pushSaving` reutilizando la conexión antes de escribir (sin distinguir mayúsculas); por ese orden, una `periodicidad` de forma válida pero fuera del `ENUM` (p. ej. `'semanal'`) sobre un `id` inexistente o ajeno responde `404` o `403` antes de llegar a `pushSaving`.

**Cambio de DC-96** (F-78, [#328](https://github.com/ferboiar/timon/issues/328)): las fechas de `0100-01-01` a `0999-12-31` en `fecha_objetivo` y en la `fecha` del movimiento pasan de `201` a `400` con los mensajes de fecha ya existentes. Como esta validación precede a la existencia, la propiedad y el estado, también pasan a `400` los `404`, `403` y `409` posteriores. Los años 0000 a 0099 ya daban `400`. Las reglas de fecha e importe viven en [`validacionFechaDecimal.mjs`](../utils/validacionTexto.md#primitivas-de-fecha-y-decimal-utilsvalidacionfechadecimal) (O-40).

**Más de dos decimales** (F-83, DC-97, [#360](https://github.com/ferboiar/timon/issues/360)): `ahorrado`, `importe_periodico` y el `importe` del movimiento responden `400` «El importe admite como máximo 2 decimales.», el mismo texto que la pantalla. Antes respondían `201` y MariaDB redondeaba (`12.345` → `12.35`, `0.001` → `0.00`). `12.340` se sigue aceptando.

- **Orden:** el formato, el rango y el signo se comprueban antes, así que `importe_periodico: -0.001` conserva «El ahorro sugerido no puede ser negativo.».
- **Conflictos:** con más de dos decimales, el `404`, el `403` de propiedad, `PADRE_INCORRECTO` y el `409` pasan a `400`. El `403` de rol no cambia.

**Espacios en los importes** (F-84, [#361](https://github.com/ferboiar/timon/issues/361)): Los importes en texto solo admiten por fuera espacio, tabulador, salto de línea y retorno de carro. Los que no son ASCII, como el espacio duro, pasan de `500` a `400`; el tabulador vertical y el salto de página, de `201` a `400`. El mensaje es el de importe no válido de cada campo.

El borrado de ahorros valida la lista `savings` antes de la base y responde 400 si falta, no es un array, está vacía o contiene un ID inválido. Los movimientos validan sus IDs y el ahorro padre. En un alta, `pushSaving` guarda NULL en `descripcion`, `fecha_objetivo`, `periodicidad` e `importe_periodico` si se omiten; al editar los conserva (F-99).

**Contrato de `importe_periodico >= 0` (U-30).** El campo «Ahorro sugerido» (`importe_periodico`) es descriptivo y no admite valores negativos; `ahorrado` y los movimientos siguen admitiendo negativos. Regla en `validacionAhorros.mjs`: se rechaza con `400` «El ahorro sugerido no puede ser negativo.» todo número o cadena decimal `< 0` (incluidos valores como `-0.001` aunque MariaDB lo redondease a `0.00`). Contrato en nueve puntos: **(a)** negativo aislado en `[-99999999.99, 0)`: en alta y edición pasa de `201` a `400`, sin escribir filas ni modificar el registro; **(b)** negativo con otro defecto de validación (el orden de `validarAhorro` no se reordena): con defecto anterior (`es_privado`, `id` no entero, `concepto`, `descripcion`, `ahorrado`, `fecha_objetivo`, forma de `periodicidad`) conserva `400` con el mensaje de ese campo, con defecto posterior (`activo` inválido o `periodicidad` fuera del `ENUM` en `pushSaving`) sigue `400` pero cambia al mensaje «El ahorro sugerido no puede ser negativo.» (sin abrir conexión en el caso del `ENUM`), y si desborda `DECIMAL(10,2)` (`-100000000`) conserva `400` «El ahorro sugerido supera el límite permitido.» (el rango precede al signo); **(c)** negativo con conflicto de estado (`ahorrado` cambiado con movimientos): `409` → `400`; **(d)** negativo con `id` inexistente o ajeno: `404`/`403` → `400` (sin fuga de información), conservando el `403` previo de `autorizar` (`reader`); **(e)** ceros (`0`, `-0`, `'-0'`, `'-0.00'`): sin cambios (`201`, `0.00`); **(f)** `null` y omitido: sin cambios (`201`, `NULL`), y `''` conserva `400` «El ahorro sugerido no es válido.»; **(g)** positivos y límites (`5.5`, `99999999.99`, `100000000`, `'abc'`): sin cambios; **(h)** `ahorrado` y movimientos (`POST /api/ahorros/movimientos`): siguen aceptando negativos; **(i)** llamada directa a `pushSaving` con `importe_periodico < 0`: pasa de persistir a lanzar `ErrorDeNegocio` `400` antes de abrir conexión.

**Contrato de los textos mal formados (O-44, DC-91).** Un texto mal formado (sustituto UTF-16 suelto) en `concepto`, `descripcion` o en la descripción de un movimiento cambia el resultado respecto a F-66 en cuatro grupos: (a) mal formado aislado: pasa de `201` con `U+FFFD` guardado a `400`; (b) mal formado con otro defecto de validación: sigue siendo `400` pero cambia el mensaje al de caracteres no válidos y, en la edición de un movimiento con `PADRE_INCORRECTO`, cambia también el código (`PADRE_INCORRECTO` → sin código, con el mensaje de caracteres no válidos); (c) mal formado con un conflicto de estado (`ahorrado` con movimientos): `409` → `400`, porque la validación estática va antes; (d) mal formado con `id` o `ahorro_id` inexistente o ajeno: `404`/`403` → `400`, porque la validación estática va antes de la existencia y la propiedad. Se conservan el `403` de `autorizar` (rol sin permiso) y el `400` de `leerEnteroPositivo` (`id` no entero), que se ejecutan antes. Ningún rechazo escribe filas ni altera `ahorrado`, y la validación del texto no depende del `id` (sin fuga de información). El orden de las comprobaciones de la ruta no cambia: `autorizar` → `leerEnteroPositivo` → validación estática → existencia y propiedad → `PADRE_INCORRECTO` → conflictos de estado.

## Referencias

- [Documentación de SavService](../services/SavService.md) - Cliente que consume esta API
- [Utilidades de Base de Datos para Ahorros](../db/db_utilsSav.md) - Implementación de las funciones de base de datos
- [Componente Savings](../components/Savings.md) - Interfaz de usuario que interactúa con esta API

## Autorización implementada

Las rutas usan `autorizar('ahorros', …)` con la matriz DC-48: `reader` solo lee; `limited_user` crea y edita lo propio, pero no borra; `user` edita y borra lo visible con escritura; `admin` todo. Los listados filtran por visibilidad y `GET /:ahorroId/movimientos` comprueba además la visibilidad del ahorro. En `POST /movimientos`, si llega `id`, el padre se resuelve del propio movimiento y debe coincidir con `ahorro_id`; si no, 400 `PADRE_INCORRECTO` (S-18).

El cambio de `es_privado` sigue DC-75: `asegurarCambioPrivacidad` responde 403 `PRIVACIDAD_NO_PERMITIDA` si llega un valor distinto del actual de quien no puede cambiarla, y `privacidadParaGuardar` deja el valor en `null` cuando el usuario no puede cambiarla, así que no se escribe la privacidad de un ahorro ajeno ni siquiera con el valor igual.
