# API de Anticipos

## Descripción General

Este módulo implementa las rutas de la API REST para la gestión de anticipos y pagos asociados. Sirve como capa intermedia entre la interfaz de usuario y las funciones de acceso a la base de datos.

## Rutas Implementadas

### Gestión de Anticipos

| Método HTTP | Ruta | Descripción |
|-------------|------|-------------|
| `GET` | `/api/anticipos` | Obtiene todos los anticipos, con `importe_original`, el `pendiente` calculado y el `estado` efectivo (DC-38) |
| `POST` | `/api/anticipos` | Crea o actualiza un anticipo |
| `DELETE` | `/api/anticipos` | Elimina uno o más anticipos |
| `GET` | `/api/anticipos/periodicidades` | Obtiene las periodicidades válidas |

### Gestión de Pagos

| Método HTTP | Ruta | Descripción |
|-------------|------|-------------|
| `GET` | `/api/anticipos/:anticipoId/pagos` | Obtiene los pagos de un anticipo específico |
| `POST` | `/api/anticipos/pagos` | Crea o actualiza un pago; al editar su importe, o cancelarlo o recuperarlo, concilia el plan y lo resume en `plan` (F-82, DC-98); responde 400 si se intenta pasar de pagado a cancelado (DC-38) y 404 si el pago o el anticipo no existen (DC-39) |
| `DELETE` | `/api/anticipos/pagos/:id` | Elimina un pago; con `?redistribuir=true` completa además el plan de pagos con su importe (DC-12). Una sola ruta para los dos casos (DC-39) |
| `POST` | `/api/anticipos/pagos/:id/sustituir` | Sustituye un pago por uno nuevo en una sola transacción (F-25, F-27, DC-39) |
| `POST` | `/api/anticipos/recalculate-payment-plan` | Recalcula el plan de pagos para un anticipo |

## Detalles de Implementación

### Manejo de Anticipos

La ruta principal para anticipos maneja operaciones CRUD básicas:
- **GET**: Recupera todos los anticipos almacenados
- **POST**: Crea un nuevo anticipo o actualiza uno existente si se proporciona un ID
- **DELETE**: Elimina uno o más anticipos basándose en un array de IDs

### Manejo de Pagos

Las rutas de pagos permiten:
- Recuperar pagos asociados a un anticipo específico
- Crear, actualizar y eliminar pagos individuales; el importe pendiente del anticipo no se guarda: se deriva de los pagos pagados (DC-38)
- Recalcular el plan de pagos cuando sea necesario

### Transacciones, bloqueo y códigos de error (F-27, DC-39)

Las operaciones que escriben en varias filas (alta o edición de un anticipo con su plan, alta o edición de un pago con su recálculo, borrado de un pago con o sin reparto, sustitución de un pago, borrado de anticipos y regeneración del plan) son transaccionales: si responden con error, no han cambiado nada. Cada una bloquea antes la fila del anticipo, de modo que dos peticiones simultáneas sobre el mismo anticipo se ejecutan una detrás de otra. Detalles en [db_utilsAdv](../db/db_utilsAdv.md).

Códigos: 400 para datos no válidos, 404 para un anticipo o un pago que no existe y 500 para fallos internos. El campo `error` de la respuesta es un texto breve pensado para mostrarse tal cual al usuario (la pantalla lo muestra con `getApiErrorMessage`); en los fallos internos solo se devuelve un texto genérico («No se pudo guardar el pago», por ejemplo) y el detalle queda en el log del servidor, con la traza `anticipos - Respuesta de error …`. Una cuenta inexistente se responde con 400 y «La cuenta indicada no existe».

### Validación de parámetros (F-43, DC-39)

`utils/parametros.mjs` lee los valores sin tipo de la URL, la consulta y el cuerpo antes de llegar a la base de datos: `leerEnteroPositivo` para ids (rechaza decimales, signos, ceros a la izquierda, texto añadido y enteros que JavaScript no puede representar con exactitud), `leerListaEnterosPositivos` para la lista de anticipos a borrar y `leerBooleano`, estricto, para `redistribuir` (solo `true` o `false`; una errata como `ture` da 400 en lugar de interpretarse como «no»). Todas lanzan un error con `status = 400` y un mensaje claro.

### Formato de fechas (F-13, DC-05)

Las columnas `DATE` (`fecha_inicio`, `fecha_fin_prevista` y la `fecha` de cada pago) se devuelven como texto `YYYY-MM-DD`. `created_at` y `updated_at`, donde existen, siguen siendo instantes ISO en UTC.

### Alta de anticipos y plan de pagos

Al crear un anticipo, el propietario (`propietario_id`) se toma del usuario autenticado (`req.user.id`). El servidor guarda el `concepto` sin espacios sobrantes y en minúsculas, al crear y al editar (DC-31, F-44). El plan de pagos solo se genera si hay periodicidad y un pago sugerido mayor que 0. Si el plan superaría los 1.200 pagos (comprobación exacta en céntimos enteros: `porPlanificarC > 1200 * pagoSugeridoC`, DC-94/F-80; `2412,00 € / 2,01 €` con 1.200 cuotas exactas se acepta y `2412,01 € / 2,01 €` responde `400`), la petición falla con 400 y no se guarda nada: el anticipo y su plan se escriben en una sola transacción (F-27, DC-39).

Tampoco puede tener pagos posteriores al `9999-12-31` (F-85, [#362](https://github.com/ferboiar/timon/issues/362), DC-96). En ese caso responde 400 «El plan tendría pagos posteriores al año 9999. Ajusta el importe, el pago sugerido o las fechas.» y no cambia nada. Vale para las cinco operaciones que generan cuotas: alta, edición, pago extraordinario, recálculo del plan y borrado de un pago con reparto. Antes respondían 500.

### Validación de texto (F-69, DC-91)

`backend/src/utils/validacionAnticipos.mjs` valida `concepto` (obligatorio, tipo estricto, texto bien formado y ≤ 30 puntos de código Unicode sobre el valor normalizado DC-31) y las dos descripciones (`anticipos.descripcion` y `anticipos_pagos.descripcion`: opcionales, `undefined` y `null` conservan su semántica de edición, tipo estricto si se informan, bien formadas y ≤ 255 puntos de código sin transformar). La validación se hace en la ruta (`F-76`, más abajo) y se repite como primera instrucción dentro del `try` de `pushAdvance`, `pushPago` y `sustituirPago`, antes de `enTransaccion`: no abre conexión y en llamadas directas deja la traza `Error en pushAdvance:`, `Error en pushPago:` o `Error en sustituirPago:` con el mensaje (DC-09).

Mensajes: «El concepto del anticipo es obligatorio.», «… debe ser texto.», «… contiene caracteres no válidos.», «… no puede superar los 30 caracteres.»; «La descripción del anticipo …» y «La descripción del pago …» con las mismas variantes y 255. Cambios de contrato: el concepto vacío, de solo espacios o NBSP, no texto, con sustitutos sueltos o de más de 30 puntos de código tras normalizar pasa de 201/500 a 400; las descripciones no texto, mal formadas o de más de 255 puntos de código pasan de 201/500 a 400; `''` sigue siendo una descripción válida que sobrescribe en edición y `null` u omitida conservan el valor. Desde `F-76` el 400 precede al 404, al 403 de propiedad y al 400 `PADRE_INCORRECTO`, por HTTP y en llamadas directas. Un rechazo no escribe filas (sin conexión ni transacción).

### Validación de todos los campos (F-76, DC-97)

Los tres `POST` que escriben validan todos los campos con `validacionAnticipos.mjs` después de `autorizar` y antes de consultar el registro (DC-91). Un dato inválido responde 400, no abre transacción y no escribe nada. La ruta deja la traza del rechazo.

| Campo | Regla | Ausencia (`null` u omitido en un alta) |
|---|---|---|
| `importe_original` | Número `>= 0` | 400 |
| `pago_sugerido` | Número `>= 0`, también con periodicidad | Se guarda `NULL` |
| `importe` del pago, en alta, edición y sustitución | Número `> 0` | 400 |
| `fecha_inicio` y `fecha` del pago | Fecha real `AAAA-MM-DD` de 1000 a 9999 (DC-96) | 400 |
| `fecha_fin_prevista` | Igual; no se compara con `fecha_inicio`, porque el plan la recalcula | Se guarda `NULL` |
| `estado` del anticipo | `activo`, `pausado`, `cancelado` o `completado` (se guarda `activo`, DC-38) | `null`: 400; omitido: `activo` |
| `estado` del pago | `pendiente`, `pagado` o `cancelado` | `null`: 400; omitido: `pendiente` |
| `tipo` del pago | `regular` o `extraordinario` | 400; en la sustitución, omitido: `regular` |
| `periodicidad` | Valores del `ENUM`, leídos de la base | Se guarda `NULL` |
| `cuenta_origen_id` y `cuenta_destino_id` | Entero positivo de una cuenta que existe | 400 |

- **Omitir al editar (F-99, DC-109, DC-110):** conserva lo guardado en `pago_sugerido`, `periodicidad`, `fecha_fin_prevista`, `descripcion` y `estado` del anticipo, y en `estado` y `descripcion` del pago. `null` borra el sugerido, la periodicidad y la fecha fin, conserva la descripción y no vale como estado (400). El plan se completa con los valores que queden, también si se omiten.
- **Ids (F-100):** `id`, y `anticipo_id` al crear un pago, deben ser enteros positivos sin ceros a la izquierda, decimales ni texto. Si no, 400 antes que los demás campos. `id` vacío, `null` o `0` es un alta.
- **Importes:** número o cadena decimal estándar, hasta `99 999 999,99` y con dos decimales como máximo: `12.345` y `0.001` se rechazan; `12.340` se acepta. No se admiten exponentes ni booleanos. Por fuera solo se admiten espacio, tabulador, salto de línea y retorno de carro (regla común desde F-84). Se guarda el número validado, no el texto recibido.
- **Mayúsculas:** `estado`, `tipo` y `periodicidad` no las distinguen y se guardan en minúsculas. La sustitución es la excepción: exige `tipo` en minúsculas, como antes de `F-76`.
- **Orden:** `401` y `403` de rol, validación de campos, `404`, `403` de propiedad y `PADRE_INCORRECTO`. La lista de periodicidades y la existencia de la cuenta se comprueban después, porque necesitan la base.
- **Fuera de esta validación:** que un pago supere lo que queda por pagar depende del estado del plan. Al editar se rechaza dentro de la transacción (F-82, DC-98, más abajo); en el alta y en la sustitución se acepta, salvo que lo **pagado** supere el principal (F-101, más abajo).

Cambios de contrato, medidos antes y después sobre `conta_hogar_http_test` (2026-12-25, 411 casos):

- `500` → `400`: importes no numéricos o fuera de rango, fechas imposibles o ausentes, valores fuera del `ENUM`, y cuentas ausentes, no numéricas o mayores que `INT`.
- `201` → `400`: pagos de importe `<= 0`, `pago_sugerido` negativo, más de dos decimales, `true` y `'1e3'` como importe, fechas como `'2026-1-2'` o `'20260102'`, años anteriores a 1000, valores del `ENUM` por índice, con tilde o con espacio final, y cuentas como `1.5` o `true`.
- `404`, `403` de propiedad y `PADRE_INCORRECTO` → `400` del campo, cuando además hay un dato inválido.
- Un pago pagado ya no se puede cancelar enviando `CANCELADO` en mayúsculas (antes `201`, contra DC-38), `COMPLETADO` se guarda como `activo` y `EXTRAORDINARIO` completa el plan igual que en minúsculas.
- Algunos `400` cambian de mensaje: importe por debajo de `-99 999 999,99` (sale el del límite) y cuenta `0` o negativa (sale el del entero positivo; en la sustitución, `0` sigue siendo «obligatoria»).

### Lo pagado y la fecha fin tras cada operación (F-101, F-102, DC-110)

- **Lo pagado no puede superar el principal.** Una operación que lo provoque, o que aumente un exceso anterior, responde 400 con código `EXCESO_PAGADO` y no cambia nada: «Los pagos ya pagados sumarían X €, más que el importe del anticipo (Y €). Sube antes el importe del anticipo o revisa los pagos.» Vale para el alta de un pago pagado, pasar un pago a pagado y bajar el principal. Un exceso que ya existía se puede reducir. Los pagos pendientes y cancelados no cuentan.
- **La fecha fin** pasa a ser la del último pago no cancelado al crear, editar, borrar o sustituir un pago y al recalcular el plan. Si no queda ninguno, se conserva. Al editar solo el anticipo se respeta la que se envíe, salvo que se creen pagos.

### Editar un pago y conciliar el plan (F-82, DC-98)

`POST /api/anticipos/pagos` con `id` responde 201 con `message` y `plan`. `plan` es `null` si la edición no concilia (solo lo hacen un cambio de importe y pasar a `cancelado` o volver de él) y también en el alta.

```json
{
  "message": "Pago insertado o actualizado correctamente",
  "plan": {
    "conciliado": true,
    "creados": [{ "id": 91, "fecha": "2027-11-03", "importe": 34 }],
    "modificados": [{ "id": 88, "fecha": "2027-07-03", "importeAnterior": 100, "importe": 96 }],
    "eliminados": [{ "id": 90, "fecha": "2027-08-03", "importe": 100 }],
    "sinPlanificar": 0,
    "sobrante": 0,
    "fechaFinPrevista": "2027-11-03"
  }
}
```

El ejemplo muestra el formato; en una misma edición no se crean y eliminan cuotas a la vez. `conciliado` es `false` si queda importe en `sinPlanificar` (sin pago sugerido o sin periodicidad) o en `sobrante` (al cancelar, cuando los demás pagos ya superan el principal).

Rechazos, todos 400 y sin cambiar ninguna fila:

- «El importe supera lo que queda por pagar. El máximo es X €. Si el importe es correcto, sube antes el importe del anticipo.» Vale para pagos pendientes y pagados, también si la edición baja el importe.
- «No queda importe por pagar. Sube antes el importe del anticipo.»
- «El anticipo tendría más de 1200 pagos. Ajusta el importe o el pago sugerido.» Cuenta todos los pagos del anticipo.
- El del año 9999 (F-85), si hay que crear cuotas.

Reglas del reparto en [db_utilsAdv](../db/db_utilsAdv.md#conciliación-del-plan-tras-editar-o-cancelar-un-pago-f-82-dc-98).

### Eliminar un pago (DELETE /api/anticipos/pagos/:id)

Una sola ruta para borrar un pago, con o sin reparto de su importe (DC-39). Sustituye a `POST /api/anticipos/delete-payment` y a la antigua `DELETE /api/anticipos/pagos/:id`, que se retiraron.

| Parámetro | Dónde | Tipo | Descripción | Requerido |
|-----------|-------|------|-------------|-----------|
| `id` | Ruta | Entero positivo | ID del pago a eliminar | Sí |
| `redistribuir` | Consulta | `true` o `false` | Solo `true` activa el recálculo: completa los pagos pendientes hasta el pago sugerido y crea los pagos nuevos que hagan falta (DC-12); exige pago sugerido y periodicidad | No (por defecto `false`) |

Ejemplo: `DELETE /api/anticipos/pagos/42?redistribuir=true`.

Respuesta 200: `message`, `pendiente` (importe pendiente del anticipo tras el borrado, antes del reparto), `anticipoId`, `redistribuido`, `pagosAjustados` y `pagosCreados`.

Códigos de error: 400 si `id` no es un entero positivo, si `redistribuir` no es `true` ni `false`, o si se pide repartir y el anticipo no tiene pago sugerido mayor que 0 y periodicidad; 404 si el pago no existe; 500 ante cualquier otro fallo. El borrado y el reparto van en una transacción: si cualquiera de los dos falla, el pago no se borra.

### Sustituir un pago (POST /api/anticipos/pagos/:id/sustituir)

Crea un pago nuevo y borra el antiguo, sin repartir su importe, en una sola transacción (F-25, F-27, DC-39). Es lo que hace «Añadirlo en un nuevo» en la pantalla.

| Campo del cuerpo | Tipo | Descripción | Requerido |
|---|---|---|---|
| `importe` | Number | Importe del pago nuevo, mayor que 0 | Sí |
| `fecha` | String | Fecha del pago nuevo, `AAAA-MM-DD` | Sí |
| `cuenta_destino_id` | Number | Cuenta destino; debe existir | Sí |
| `tipo` | String | `regular` (por defecto) o `extraordinario` | No |
| `descripcion` | String | Descripción opcional | No |

El pago nuevo siempre queda en estado `pendiente`. Respuesta 201: `message`, `pagoNuevoId`, `anticipoId` y `pendiente`. Códigos de error: 400 si algún dato no es válido (incluida la fecha, F-72) o la cuenta no existe, 404 si el pago a sustituir no existe, 500 ante cualquier otro fallo. Si falla, el pago antiguo se conserva.

#### Validación de la fecha (F-72, DC-91)

La sustitución valida `fecha` con `esFechaCalendarioISO` (`backend/src/utils/validacionFechaDecimal.mjs`, O-40): fecha de calendario real `YYYY-MM-DD` de 1000 a 9999, el rango único de DC-96, con bisiesto gregoriano. La comprobación (`validarSustitucionPago`) va antes de consultar el pago y de `enTransaccion`, después de la descripción y el importe y antes del tipo y la cuenta destino, con la traza `anticipos - sustitución de pago rechazada:` por HTTP y `Error en sustituirPago:` en llamadas directas (DC-09). Mensaje: «La fecha del pago nuevo debe ser una fecha válida con el formato AAAA-MM-DD». Un rechazo no abre transacción ni escribe filas.

**Contrato de F-72** (medido antes y después sobre `conta_hogar_http_test`, 2026-12-22):

- (a) fechas de calendario inexistentes que `Date.parse` aceptaba (`2026-02-31`, `2026-02-29`, `2100-02-29`, `2026-04-31`, `2026-06-31`, `2026-02-30`, `1900-02-29`): `500` → `400` con el mensaje de la fecha, sin transacción, sin escrituras y con el pago original intacto.
- (b) con otra invalidación posterior (tipo o cuenta destino): antes salía el mensaje posterior o `500`; ahora sale primero el `400` de la fecha (mismo `400` cuando ya lo era; `500` → `400` para cuenta `999999` o `'abc'`).
- (c) con una comprobación anterior (descripción, importe, `401`/`403` de `autorizar`, `403` de propiedad, `400` de `id` o `404` de pago inexistente): sin cambios.
- (d) fechas válidas y formatos actuales: sin cambios; siguen `201` y guardadas igual (incluidos `2024-02-29`, `2000-02-29`, `2026-12-31` y `9999-12-31`; los años 0000 a 0999 seguían en `201` hasta DC-96), y siguen `400` las fechas cero (`0000-00-00`, `2026-00-10`, `2026-02-00`), los formatos no `YYYY-MM-DD` y los tipos no texto.
- (e) llamadas directas a `sustituirPago`: fecha inexistente con pago `999999` pasa de `404` a `400` de fecha (defensa en profundidad, como los textos de F-69).
- (f) estados `pagado` y `cancelado`: `sustituirPago` no comprueba el estado; con fecha inexistente pasa de `500` a `400` y con fecha válida sigue `201`.

Desde `F-76` la fecha inválida precede también al `403` de propiedad y al `404` del grupo (c).

**Cambio de DC-96** (F-78, [#328](https://github.com/ferboiar/timon/issues/328)): las fechas de `0000-01-01` a `0999-12-31` pasan de `201` a `400` con el mensaje de la fecha. Si además el tipo o la cuenta no son válidos, el `400` se mantiene, pero sale el mensaje de la fecha. En llamadas directas con un pago inexistente, `404` pasa a `400`. El `401`, el `403` y el `404` de la ruta no cambian.

### Recalcular el plan (POST /api/anticipos/recalculate-payment-plan)

Recibe `anticipoId` (obligatorio, 400 si falta). Si el pago sugerido no es válido, el plan superaría los 1.200 pagos o pasaría del año 9999, responde 400 con el motivo en `error`; si el anticipo no existe, 404 (DC-39).

### Ejemplo de Cuerpo de Solicitud para POST /api/anticipos

```json
{
  "id": null, // null para crear, ID para actualizar
  "concepto": "Reparación coche",
  "importe_original": 1000,
  "pago_sugerido": 200,
  "fecha_inicio": "2023-01-15",
  "fecha_fin_prevista": "2023-06-15",
  "descripcion": "Reparación del motor del coche",
  "estado": "activo",
  "cuenta_origen_id": 1,
  "periodicidad": "mensual",
  "es_privado": 0
}
```

`es_privado` (DC-75): `0` compartido, `1` privado. Omitido conserva el valor guardado (`COALESCE`). Un
valor distinto del actual solo lo escribe el propietario del anticipo o un administrador; si no, 403 con
`codigo: PRIVACIDAD_NO_PERMITIDA`. Los pagos heredan la visibilidad del anticipo.

## Trazas en el log

Las rutas y la capa de datos dejan su actividad en el log del backend (DC-09). Se cita la ruta o la función, no la línea, que cambia con cada edición:

- `routes/anticipos.mjs` (`validarCampos`) — `anticipos - guardado rechazado: <mensaje>`, `anticipos - guardado del pago rechazado: <mensaje>` y `anticipos - sustitución de pago rechazada: <mensaje>` (F-76).
- `routes/anticipos.mjs` (`POST /`) — `anticipos - guardado: anticipo <id|nuevo>`.
- `routes/anticipos.mjs` (`DELETE /`) — `anticipos - borrado: N anticipo(s)`.
- `routes/anticipos.mjs` (`POST /pagos`) — `anticipos - pago guardado: pago <id|nuevo> del anticipo <id>`.
- `routes/anticipos.mjs` (`POST /pagos/:id/sustituir`) — `anticipos - sustitución de pago: pago <id> del anticipo <id> por el pago <id>`.
- `routes/anticipos.mjs` (`DELETE /pagos/:id`) — `anticipos - borrado de pago: pago <id> del anticipo <id> (pendiente …, redistribuido: …, pagos ajustados: …, pagos nuevos: …)`.
- `routes/anticipos.mjs` (`POST /recalculate-payment-plan`) — `anticipos - plan de pagos recalculado: anticipo <id>`.
- `db_utilsAdv.mjs` (`pushAdvance`) — `pushAdvance - Concepto normalizado a minúsculas: "<original>" -> "<normalizado>"`.
- `db_utilsAdv.mjs` (`pushAdvance`) — `pushAdvance - Plan de pagos no recalculado|no generado para el anticipo …: requiere periodicidad y un pago sugerido mayor que 0`.
- `db_utilsAdv.mjs` (`actualizarFechaFin`) — `anticipos - fecha fin: anticipo <id>, <anterior|sin fecha> -> <nueva>`, solo si cambia (F-102). Sirve para recuperar una fecha escrita a mano.
- `db_utilsAdv.mjs` (`recalculatePaymentPlan`) — `recalculatePaymentPlan - Plan de pagos recalculado exitosamente para el anticipo con ID: <id>`.
- `db_utilsAdv.mjs` (`pushPago`) — `pushPago - Rechazado: el pago <id> pertenece al anticipo <id>, no al <id>`.
- `db_utilsAdv.mjs` (`pushPago`) — `pushPago - Pago <id> del anticipo <id>: estado A -> B, importe A -> B, fecha A -> B, autor …`.
- `db_utilsAdv.mjs` (`recalculatePostEditPayments`) — `recalculatePostEditPayments - Anticipo <id> conciliado tras editar el pago <id>: hueco …, modificados …, eliminados …, creados …, sin planificar …, sobrante …` (F-82, DC-98).
- `db_utilsAdv.mjs` (`completarPlanTrasBorrado`) — `completarPlanTrasBorrado - …` (pendiente, pagos ajustados y pagos nuevos).
- `db_utilsAdv.mjs` (`handlePaymentDeletion`) — `handlePaymentDeletion - Eliminando el pago ID: … (anticipo …, importe …, estado …, redistribuir: …)` y el resultado del reparto.
- `db_utilsAdv.mjs` (`sustituirPago`) — `sustituirPago - Pago <id> del anticipo <id>: importe …, estado …, autor …` y `sustituirPago - Pago <id> sustituido por el pago <id> en el anticipo <id> (filas borradas: N), autor …`.
- `db_utilsAdv.mjs` (`recalculatePendingPayments`) — `recalculatePendingPayments - …`. Ninguna ruta usa esta función.
- Errores: `Error en pushAdvance:`, `Error en pushPago:`, `Error en sustituirPago:`, `Error en recalculatePaymentPlan:`, `Error en handlePaymentDeletion:`, `Error en completarPlanTrasBorrado:`, `Error en recalculatePostEditPayments:`, `Error en recalculatePendingPayments:`, `Error al obtener anticipos:` (`getAdvances`), `Error en getPeriodicidades:`, `Error en getPagos:` y `deleteAdvances - Error al eliminar los anticipos:`; `enTransaccion - Transacción confirmada|deshecha: …` al confirmar o deshacer cada transacción.

## Dependencias

Este módulo depende directamente de las funciones de base de datos definidas en [`db_utilsAdv.mjs`](../db/db_utilsAdv.md), que manejan todas las operaciones de base de datos relacionadas con anticipos y pagos. La lectura y validación de ids y booleanos la hace `utils/parametros.mjs` (F-43, DC-39).

## Manejo de errores (F-48)

Esta ruta la usa cualquier usuario con sesión, así que los mensajes se redactan para esa audiencia, sin suponer conocimientos de administrador. Los errores de negocio conservan su estado, su mensaje y su código y se devuelven en el campo `error`; los técnicos componen el texto propio de la operación con la causa del [catálogo de causas](../utils/catalogoErrores.md). El detalle va al log (DC-09).

| Situación | Estado | Código |
|---|---|---|
| Datos no válidos, pago pagado que se intenta cancelar, plan imposible | 400 | — |
| Anticipo o pago inexistente | 404 | — |
| Borrado bloqueado por datos asociados | **409** | `EN_USO` |
| No se identifica el usuario de la sesión | **401** (antes 400) | `SESION_NO_IDENTIFICADA` |
| Fallo técnico | 500 | — |

Los errores de los parámetros (`advances`, identificador, `redistribuir`) son 400 y no llegan a consultar la base de datos.

## Trazabilidad y borrado (F-50, F-10)

Las escrituras de anticipos y pagos actualizan anticipos.modificado_por y updated_at dentro de la misma transacción. Desde la migración 0010, `GET /api/anticipos` devuelve `modificado_por` del anticipo y `GET /api/anticipos/:anticipoId/pagos` devuelve el de cada pago; en ambos casos solo el id, sin nombre de usuario. El autor de un pago es el de la ruta que lo crea o edita con `pushPago`/`sustituirPago`; las filas derivadas (plan generado, reparto por edición y reparto tras borrado) quedan a NULL por DC-74. El borrado de anticipos traduce defensivamente una clave foránea a un 409 EN_USO; hoy anticipos_pagos tiene ON DELETE CASCADE, así que la traducción es defensiva y no una corrección de un bloqueo real.

## Referencias

- [Documentación de AdvService](../services/AdvService.md) - Cliente que consume esta API
- [Utilidades de Base de Datos para Anticipos](../db/db_utilsAdv.md) - Implementación de las funciones de base de datos
- [Componente Advances](../components/Advances.md) - Interfaz de usuario que interactúa con esta API

## Autorización implementada

Las rutas usan `autorizar('anticipos', …)` con la matriz DC-48: `reader` solo lee; `limited_user` crea y edita lo propio, pero no borra; `user` edita y borra lo visible con escritura; `admin` todo. Los listados filtran por visibilidad y `GET /:anticipoId/pagos` comprueba además la visibilidad del anticipo. En `POST /pagos`, si llega `id`, el padre se resuelve del propio pago y debe coincidir con `anticipo_id`; si no, 400 `PADRE_INCORRECTO` (S-18).

El cambio de `es_privado` sigue DC-75: `asegurarCambioPrivacidad` responde 403 `PRIVACIDAD_NO_PERMITIDA` si llega un valor distinto del actual de quien no puede cambiarla, y `privacidadParaGuardar` deja el valor en `null` cuando el usuario no puede cambiarla, así que no se escribe la privacidad de un anticipo ajeno ni siquiera con el valor igual.
