# API de Cuentas

## Descripción General

Este módulo implementa las rutas de la API REST para la gestión de cuentas bancarias y financieras. Sirve como capa intermedia entre la interfaz de usuario y las funciones de acceso a la base de datos.

## Rutas Implementadas

| Método HTTP | Ruta | Descripción |
|-------------|------|-------------|
| `GET` | `/api/cuentas` | Obtiene todas las cuentas |
| `POST` | `/api/cuentas` | Crea o actualiza una cuenta |
| `DELETE` | `/api/cuentas` | Elimina una o más cuentas |
| `GET` | `/api/cuentas/tipos` | Obtiene los tipos de cuentas válidos |

## Detalles de Implementación

### Obtener todas las cuentas (GET /api/cuentas)

Esta ruta devuelve un array con todas las cuentas registradas en el sistema. Los datos son obtenidos directamente desde la función `getAccounts()` del módulo de utilidades de base de datos. Desde la migración 0010, cada objeto incluye además `modificado_por` (id del autor de la última escritura directa), porque `getAccounts` usa `SELECT *`; no se muestra en la pantalla (F-53, DC-74).

### Crear o actualizar una cuenta (POST /api/cuentas)

Esta ruta permite crear una nueva cuenta o actualizar una existente. El comportamiento depende de si se proporciona un ID en el cuerpo de la petición:
- Si el ID es `null`, `0`, vacío o no viaja, se creará una nueva cuenta
- Si se proporciona un ID válido (entero positivo, `leerEnteroPositivo`), se actualizará la cuenta correspondiente; si no existe, responde `404` («Cuenta con ID N no encontrada», F-73) sin escribir

#### Campos del cuerpo de la solicitud:

| Campo | Tipo | Descripción | Requerido |
|-------|------|-------------|-----------|
| `id` | Number | ID de la cuenta (para crear nueva: `null`, `0`, vacío o ausente). Si se informa debe ser un entero positivo (`leerEnteroPositivo`, F-43); un `id` no entero responde `400` y uno inexistente `404` (F-73) | No |
| `nombre` | String | Nombre de la cuenta: obligatorio, texto bien formado (sin sustitutos UTF-16 sueltos) y máximo 50 puntos de código Unicode sobre el valor normalizado (`trim().toLowerCase()`, DC-31, F-44, F-69) | Sí |
| `tipo` | String | Tipo de cuenta: obligatorio, texto y uno de `TIPOS_CUENTA` (`corriente`, `ahorro`, `inversión`, `conjunta`, `efectivo`, `tja crédito`, `otros`), sin distinguir mayúsculas; la lista coincide con el `ENUM` vivo de `cuentas.tipo` (F-74) | Sí |
| `iban` | String | Código IBAN de la cuenta. Opcional (`null`, vacío o solo espacios, u omitido en un alta, se guarda como `NULL`, F-06); si se informa debe ser `string`, texto bien formado y máximo 34 puntos de código Unicode sobre el valor recortado (F-69). Un IBAN repetido responde 409 con un mensaje que indica la cuenta que ya lo tiene. Al editar, omitido conserva el guardado; `null` o vacío lo borra (F-77) | No |
| `saldo_actual` | Number o String | Saldo actual (`DECIMAL(12,2)`, ±9 999 999 999,99). Opcional y admite `null`; número finito o cadena decimal estándar (sin exponente) con dos decimales como máximo (F-74, F-83); regla en `validarDecimal` de [`validacionFechaDecimal.mjs`](../utils/validacionTexto.md#primitivas-de-fecha-y-decimal-utilsvalidacionfechadecimal) (O-40). En un alta, omitido guarda 0; al editar, omitido conserva el guardado y `null` lo deja vacío (F-77) | No |
| `descripcion` | String | Descripción detallada de la cuenta (columna `TEXT`). Opcional; si se informa debe ser texto bien formado (sin sustitutos UTF-16 sueltos); máximo 65 535 bytes UTF-8, medidos sobre el texto tal como se guarda (F-71). Al editar, omitida o `null` conserva la guardada y `''` la borra (F-74) | No |
| `activa` | Number | Estado de la cuenta (`1` activa, `0` inactiva; también `'0'`/`'1'`). Opcional: en un alta, omitida guarda `1`; al editar, omitida conserva la guardada (F-77). **`null` no es válido** (F-74). La interfaz no edita `activa`: un valor nulo heredado no se podría reeditar desde la UI y habría que corregirlo en BD | No |

Al crear una cuenta, el propietario (`propietario_id`) se toma del usuario autenticado (`req.user.id`); no se acepta desde el cuerpo de la petición.

#### Validación en la ruta (F-73, F-74)

`POST /api/cuentas` valida antes de consultar o escribir en la base, en este orden: `autorizar('cuentas', 'escritura')` → `leerEnteroPositivo(id, 'id')` si hay `id` → `validarCuenta({ nombre, iban, tipo, saldo_actual, activa, descripcion })` → `pushAccount`. Los rechazos de validación son `400` con el mensaje del campo y no abren conexión; `pushAccount` repite la validación como defensa en profundidad y comprueba la existencia con un `SELECT` previo (`404`).

Mensajes: «El tipo de la cuenta es obligatorio.» / «El tipo de la cuenta debe ser texto.» / «El tipo de la cuenta debe ser uno de: corriente, ahorro, inversión, conjunta, efectivo, tja crédito, otros.»; «El saldo actual no es válido» / «El saldo actual supera el límite permitido.» / «El importe admite como máximo 2 decimales.» (F-83); «El campo activa debe ser 0 o 1.»; «La descripción de la cuenta debe ser texto.» / «La descripción de la cuenta contiene caracteres no válidos.» / «La descripción de la cuenta es demasiado larga.» (F-71); «Cuenta con ID N no encontrada» (404). La lista de tipos se construye con `TIPOS_CUENTA.join(', ')`.

**Contrato de F-74 y F-73** (medido antes y después sobre `conta_hogar_http_test`, 2026-12-22): la validación completa cambia el resultado en estos grupos respecto a F-69: (a) `tipo` `undefined`/`null`/`''`/`'invalido'`/`' corriente'` (500→400) y `tipo` fuera de la lista canónica como `'corriente '`, `'inversion'`, `5` o `true` (201→400), conservando `'CORRIENTE'`, `'Corriente'`, `'INVERSIÓN'` y `'TJA CRÉDITO'` (201); (b) `saldo_actual` no decimal, booleano o con exponente en cadena (`true`, `false`, `'1e3'`, `'1e-7'`, `'1,5'`, `'abc'`, `''`, `[]`, `{}`) `201`/`500`→`400`, y fuera de rango `9999999999.995`, `10000000000`, `99999999999.99`, `1e21` (500→400); se conservan `null` y, hasta F-83, `12.345`→`12.35`, `0.005`→`0.01` y el número `1e-7`→`0.00`; (c) `activa` `null`, booleanos, `2`, `-1` y `0.5` (201→400) y `'abc'` (500→400), conservando `0`/`1`/`'0'`/`'1'`/ausente; (d) `descripcion` no texto (`0`, `false`, `12345`, `{a:1}`, `[1]`) y sustitutos UTF-16 sueltos (`'ok\ud83d'`, 201 con `U+FFFD`→400), conservando `null`, `''`, texto y los textos de hasta 65 535 bytes; 65 536 bytes siguió en 500 hasta F-71; (e) `id` no entero (`'abc'`, `1.5`, `-1`, `true`, `'007'`, `'00N'`, `'+7'`) `201`→`400` con el mensaje del parámetro, y `id` inexistente con datos válidos `201`→`404`; con datos inválidos responde `400` (la validación precede a la existencia) y un `id` inexistente con un IBAN ajeno responde `404` (antes `201`); se conservan `401`/`403` de `autorizar` y el `409 IBAN_DUPLICADO`; (f) si un `id` existente se edita omitiendo `saldo_actual` o `activa`, se conservó entonces el comportamiento previo (valores por defecto `0.00` y `1`), corregido después en F-77.

**Más de dos decimales** (F-83, DC-97, [#360](https://github.com/ferboiar/timon/issues/360)): `saldo_actual` con más de dos decimales pasa de `201` con redondeo a `400` «El importe admite como máximo 2 decimales.», el mismo texto que la pantalla. `12.340` se sigue aceptando. Un `id` inexistente con ese dato responde `400` en lugar de `404`.

**Espacios en `saldo_actual`** (F-84, [#361](https://github.com/ferboiar/timon/issues/361)): Los importes en texto solo admiten por fuera espacio, tabulador, salto de línea y retorno de carro. Los que no son ASCII, como el espacio duro, pasan de `500` a `400`; el tabulador vertical y el salto de página, de `201` a `400`, con «El saldo actual no es válido».

**Campos opcionales al editar** (F-77, DC-109, [#320](https://github.com/ferboiar/timon/issues/320)). Omitir un campo conserva lo guardado; para borrarlo se envía vacío:

| Campo | Omitido | `null` | `''` |
|---|---|---|---|
| `iban` | Conserva (antes lo borraba) | Borra | Borra |
| `saldo_actual` | Conserva (antes guardaba 0) | Lo deja vacío | 400 |
| `activa` | Conserva (antes guardaba 1) | 400 | 400 |
| `descripcion` | Conserva | Conserva | Borra |

La pantalla envía siempre los cuatro: al vaciar los campos manda `iban: null`, `saldo_actual: null` y `descripcion: ''`. En un alta, lo omitido toma su valor por defecto: sin IBAN ni descripción, saldo 0 y activa.

**Descripción demasiado larga** (F-71, [#300](https://github.com/ferboiar/timon/issues/300)): más de 65 535 bytes UTF-8 pasa de `500` a `400` «La descripción de la cuenta es demasiado larga.». Una petición de más de 100 KB sigue respondiendo `500` antes de llegar a la ruta.

### Eliminar cuentas (DELETE /api/cuentas)

Esta ruta permite eliminar una o más cuentas basándose en sus IDs. Acepta un array de IDs en el cuerpo de la petición bajo la propiedad `accounts`.

### Obtener tipos de cuentas (GET /api/cuentas/tipos)

Devuelve un array con los tipos de cuentas definidos en el esquema de la base de datos. Estos tipos representan las opciones válidas para el campo `tipo` de una cuenta.

## Manejo de Errores

Las rutas usan la utilidad común `backend/src/utils/errorDeNegocio.mjs` (F-47):

1. **Error de negocio** (`ErrorDeNegocio` o una clase heredada): se devuelve su mensaje con el código HTTP que lleva (400, 404 o 409). El IBAN duplicado responde **409** con el mensaje «El IBAN … ya está asignado a la cuenta «…»» y `codigo: "IBAN_DUPLICADO"`; un `id` inexistente responde **404** «Cuenta con ID N no encontrada» (F-73); los campos inválidos responden **400** con el mensaje del campo (F-74).
2. **Error técnico**: se responde **500** con un texto genérico («No se pudieron obtener las cuentas.», «No se pudieron obtener los tipos.», «No se pudo guardar la cuenta.», «No se pudieron eliminar las cuentas.»), sin detalle interno ni traza. El detalle saneado queda en el log del servidor con el contexto de la operación (`cuentas - GET`, `cuentas - GET tipos`, `cuentas - POST`, …; F-60, DC-09). Las dos lecturas usan la utilidad común desde F-60; antes respondían 500 con texto propio.

## Dependencias

Este módulo depende directamente de las funciones de base de datos definidas en [`db_utilsAcc.mjs`](../db/db_utilsAcc.md), que manejan todas las operaciones de base de datos relacionadas con cuentas.

## Referencias

- [Documentación de AccService](../services/AccService.md) - Cliente que consume esta API
- [Utilidades de Base de Datos para Cuentas](../db/db_utilsAcc.md) - Implementación de las funciones de base de datos
- [Componente Accounts](../components/Accounts.md) - Interfaz de usuario que interactúa con esta API

## Autorización implementada

Las rutas usan `autorizar('cuentas', …)`: escritura y borrado según `perm_cuentas` y el rol (DC-48). Cuentas es compartida: no aplica propietario ni `es_privado`. La lectura está disponible con cualquier sesión válida (DC-49); por eso un usuario con `perm_recibos = escritura` y `perm_cuentas = no` sí carga el desplegable de cuentas en Recibos (U-18).

## Validación del borrado

DELETE /api/cuentas valida la lista accounts con leerListaEnterosPositivos antes de consultar la base: falta, no es array, está vacío o contiene un ID inválido responde 400 (F-43). Si la cuenta está en uso por recibos, anticipos, pagos o presupuestos, deleteAccounts traduce la clave foránea a un 409 con mensaje de negocio (F-10).
