# API de Recibos

## Descripción General

Este módulo implementa las rutas de la API REST para la gestión de recibos y sus fechas de cargo asociadas. Sirve como capa intermedia entre la interfaz de usuario y las funciones de acceso a la base de datos.

## Rutas Implementadas

| Método HTTP | Ruta | Descripción |
|-------------|------|-------------|
| `GET` | `/api/recibos` | Obtiene recibos con filtros opcionales |
| `POST` | `/api/recibos` | Crea o actualiza un recibo con sus fechas de cargo |
| `DELETE` | `/api/recibos/:id` | Elimina un recibo o una fecha de cargo específica; 409 si hay cargos pagados o el recibo tiene sucesor |
| `POST` | `/api/recibos/:id/limpiar-sin-pagar` | Borra los cargos sin pagar de un recibo inactivo y conserva siempre los pagados (F-89, DC-101) |
| `POST` | `/api/recibos/:id/generar-fechas` | Añade las fechas generables que faltan en el año en curso (las posteriores al último cargo y los huecos cuya fecha aún no ha llegado), siguiendo la secuencia del recibo (DC-22); responde 404 si el recibo no existe y 409 si no tiene fechas o su ejercicio está cerrado. [Detalle](#generar-nuevas-fechas-post-apirecibosidgenerar-fechas) |

## Características Principales

- Gestión completa de recibos y sus fechas de cargo asociadas
- Soporte para filtrado avanzado (periodicidad, fecha, año, concepto, estado)
- Validación de parámetros obligatorios
- Manejo detallado de errores con mensajes descriptivos
- Operaciones atómicas mediante transacciones

## Detalles de Implementación

### Obtener recibos (GET /api/recibos)

Esta ruta permite obtener todos los recibos o filtrarlos según diversos criterios mediante parámetros de consulta:

- `periodicidad`: Filtrar por la frecuencia del recibo (mensual, bimestral, trimestral)
- `fecha`: Filtrar por una fecha específica o un rango de fechas (formato: 'fecha_inicio a fecha_fin')
- `año`: Filtrar por el año de las fechas de cargo
- `concepto`: Filtrar por concepto del recibo
- `categoria`: Filtrar por categoría asociada
- `estado`: Filtrar por uno o varios estados de cargo separados por comas (`pendiente`, `cargado`, `rechazado`), validados contra el ENUM. Los atrasados piden `pendiente,rechazado`, porque un rechazado sigue debiéndose (DC-01)
- `activo`: Filtrar por el estado del recibo (1 activo, 0 inactivo)

La respuesta es un array de objetos con los datos de los recibos y sus fechas de cargo correspondientes. Cada objeto incluye `importe` (el del recibo) e `importe_cargo` (el real del cargo, vacío si está pendiente), y `activo` (1 o 0): es del recibo, igual en todas sus filas (DC-118). `recibo_activo` repite ese valor. Las columnas `DATE` (`fecha_inicial` del recibo y `fecha` del cargo) se devuelven como texto `YYYY-MM-DD` (F-13, DC-05).

### Crear o actualizar un recibo (POST /api/recibos)

Esta ruta permite crear un nuevo recibo o actualizar uno existente si se proporciona un ID.

#### Campos del cuerpo de la solicitud:

| Campo | Tipo | Descripción | Requerido |
|-------|------|-------------|-----------|
| `id` | Number | ID del recibo (solo para actualización) | No |
| `concepto` | String | Descripción corta del recibo: obligatorio, tipo estricto (`400` a no texto), bien formado (sin sustitutos UTF-16 sueltos) y máximo 30 puntos de código Unicode sobre el valor normalizado (`trim().toLowerCase()`, DC-31, F-44, F-69) | Sí |
| `periodicidad` | String | Frecuencia del recibo | Sí |
| `importe` | Number o texto decimal | Cantidad del recibo: mayor que 0, hasta `99999999.99` y con dos decimales como máximo. Se guarda el número validado (DC-97, F-75) | Sí |
| `categoria` | String | Categoría a la que pertenece el recibo | Sí |
| `cuenta_id` | Number | ID de la cuenta bancaria asociada al recibo: entero positivo de una cuenta que exista | Sí |
| `cargo` | Array | Lista de fechas de cargo con sus estados. En modo automático se ignora, salvo el `activo` del primer elemento | Sí, salvo en modo automático |
| `fecha_inicial` | String | Fecha desde la que se generan las fechas de cargo en modo automático (YYYY-MM-DD). Obligatoria con `modoFechas` = `auto` | No |
| `modoFechas` | String | `manual` o `auto`. Con `auto` el servidor genera las fechas; ausente, `null` o `''` equivale a `manual`. Cualquier otro valor responde 400. Sin este campo, un alta con `fecha_inicial` y sin `cargo` responde 400 «Indica al menos una fecha de cargo.» y no genera las fechas (`F-86`, DC-105). Al editar sin este campo ni `cargo`, 400 «Para editar un recibo en modo manual hay que indicar cargo.» | No |
| `permitirFueraDeAnio` | Boolean | `true` para no rechazar fechas fuera del año del recibo (DC-14). Solo se respeta si quien guarda es administrador; de otro usuario se ignora y se deja una traza (DC-29) | No |
| `permitirPagados` | Boolean | `true` para cambiar un cargo pagado fuera del mes en que vence (DC-21, DC-100). Solo se respeta si quien guarda es administrador; de otro usuario se ignora | No |
| `es_privado` | Number | `0` compartido, `1` privado (DC-48, DC-75). **Omitido**: se conserva el valor guardado (`COALESCE`). Un valor distinto del actual solo lo escribe el propietario del recibo o un administrador: si no, 403 con `codigo: PRIVACIDAD_NO_PERMITIDA`. En Recibos el valor se aplica a todos los años del mismo recibo (cadena `recibo_origen_id`) | No |

Cada elemento del array `cargo` debe contener:

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `id` | Number | ID de la fecha de cargo, entero positivo (solo para actualización: en el alta se ignora) |
| `fecha` | String | Fecha del cargo: de calendario, `YYYY-MM-DD`, entre los años 1000 y 9999 (DC-96). Un cargo sin fecha (vacía) ni `id`, o con `1970-01-01`, se ignora: no se guarda ni se validan sus demás campos, salvo el `activo` del primero. Sin fecha pero con `id`, al editar se actualiza el resto y se conserva la fecha |
| `estado` | String | Estado del cargo: `pendiente`, `cargado` o `rechazado` (DC-01). Obligatorio con fecha, donde `''` equivale a `pendiente`; al editar sin fecha, si se omite se conserva |
| `importe` | Number o texto decimal | Importe real del cargo: de 0 a `99999999.99` y con dos decimales como máximo. Omitido, `null` o `''` cuenta como no indicado; un texto no válido, como un espacio, responde 400 y no se toma por 0 (F-75). Al pasarlo a cargado siempre se guarda; en un cargo pendiente solo si difiere del importe del recibo (si coincide, el cargo sigue al recibo). Si no se indica, se conserva el que ya tuviera o, al pagar, el del recibo (DC-15) |
| `comentario` | String | Comentario opcional, texto bien formado de hasta 65 535 bytes UTF-8, medidos sobre el texto tal como se guarda (F-71). Al editar, omitido o `null` conserva el guardado y `''` lo borra (DC-109, F-99); en un alta se guarda vacío |
| `activo` | Boolean/Number | Solo cuenta el del **primer elemento**, que es el del recibo (ver debajo). En los demás se valida y no tiene efecto |

#### `activo` del recibo (F-97, DC-118)

Es del recibo (`recibos.activo`), no de cada cargo. Lo decide el **primer elemento** de `cargo`, aunque no lleve `id` ni fecha y no se guarde:

| Primer elemento | En un alta, manual o automática | Al editar |
|---|---|---|
| `activo` 0, 1 o booleano | El recibo nace así | El recibo pasa a ese valor |
| No hay, o `activo` omitido o `null` | Nace activo | No cambia |
| Cualquier otro `activo` | `400`, «El campo activo del cargo debe ser 0 o 1.», sin escribir nada | Igual |

El `activo` de los demás elementos **no tiene efecto**: se valida y la petición responde `201`. Así, guardar un formulario abierto antes de que otra persona desactivara el recibo guarda lo demás y no lo reactiva. Hasta `F-97`, cada cargo tenía el suyo y ese guardado reactivaba el recibo entero o a medias, sin aplicar DC-102.

La pantalla depende de que el primero pueda ir sin `activo`: si no se toca el interruptor, envía delante `{ id: null, fecha: null, activo: null }` (`U-44`). En un alta automática envía solo ese elemento, con el valor del interruptor (`U-37`). Lo fijan pruebas en `backend/test/httpApi.test.mjs`.

Activar o desactivar cambia el autor del recibo, no el de sus cargos.

#### Modo de fechas (`modoFechas`)

- `manual`: se guardan las fechas recibidas. Las que traen `id` se actualizan solo si pertenecen al recibo que se guarda; un identificador de otro recibo (o inexistente) responde 400 con «El cargo indicado no pertenece a este recibo.» y no se escribe nada (S-25). Las demás se insertan y las entradas sin fecha se ignoran.
- `auto` en un recibo nuevo: el servidor genera las fechas desde `fecha_inicial` hasta el 31 de diciembre de ese año (DC-16); en un año completo son 12 mensuales, 6 bimestrales, 4 trimestrales o 1 anual.
- `auto` al actualizar un recibo con fechas: se reescriben solo las fechas en estado `pendiente`, siguiendo la secuencia generada desde `fecha_inicial`. Las fechas con cualquier otro estado (incluido `rechazado`, DC-01) no se tocan (DC-11) y el log registra cada cambio.

La respuesta 201 incluye, además de `message`, `fechasReescritas` y `fechasConservadas`: ambos valen 0 salvo en modo automático sobre un recibo con fechas.

Al reactivar un recibo inactivo, incluye además `replica` (DC-101, DC-102):

| Recibo inactivo, al que se envía `activo` 1 | `replicar` | `replica` |
|---|---|---|
| Del año en curso o posterior | Pasa a 1 | `true` |
| De un año anterior | Pasa a 0: copiarlo crearía cargos atrasados | `false` |
| Con un recibo posterior, de cualquier año | No cambia: la serie sigue por el otro | No aparece |

En cualquier otra edición (sin `activo` en el primer elemento o con el recibo ya activo) no cambia nada y `replica` no aparece. Cada cambio de `activo` deja traza: `recibos - activo: recibo N pasa a activo` o `a inactivo`. Al reactivarlo, además, `recibos - reactivación: recibo N de AAAA, vuelve a replicarse` o `sigue sin replicarse`.

#### Año del recibo (DC-14, DC-29)

Todas las fechas de un recibo deben caer en su año natural (el de su `fecha_inicial`; en un alta manual sin ella, el de la primera fecha de `cargo`). «Primera» es la primera informada en el orden de la lista, no la más antigua, y es la que se guarda como `fecha_inicial`. Un alta que no sea automática y no traiga ninguna fecha responde 400 «Indica al menos una fecha de cargo.» (F-75, F-86). Si alguna cae fuera —una fecha de `cargo`, una `fecha_inicial` de otro año al editar, o fechas pendientes que el modo `auto` desplazaría al año siguiente—, `pushRecibo` lanza un error y la ruta responde 400 con el mensaje «Todas las fechas de un recibo deben ser del año AAAA…» en el campo `error`, sin modificar el recibo. Para otro año se usa otro recibo.

Excepción: con `permitirFueraDeAnio: true` en el cuerpo, la ruta omite la comprobación solo si el usuario del token es administrador (`rol` = `admin`). La pantalla lo envía cuando está activo el interruptor de sesión «Permitir declarar fechas fuera del año en curso» (Ajustes › Administrar recibos).

#### Un cargo por recibo y día (F-98, DC-117)

Un recibo no puede tener dos cargos en la misma fecha, sea cual sea su estado y aunque alguno esté inactivo. Si el guardado los dejaría así, responde `400` «El recibo ya tiene un cargo el DD/MM/AAAA.» y no escribe nada. Se aplica al alta, a añadir o mover un cargo y al modo automático, que se rechaza entero si una fecha nueva cae en un cargo pagado o rechazado, porque esos no se mueven.

Solo cuenta cómo queda el conjunto: en una misma petición se pueden intercambiar fechas, correrlas o reutilizar la que deja libre otro cargo. Un cargo `rechazado` se resuelve en él mismo, cambiando su estado, no añadiendo otro ese día.

#### Cargos pagados al editar (DC-21, DC-100, F-91)

Un cargo guardado como `cargado` solo se puede cambiar durante el mes en que vence, en la zona horaria de los ajustes. Fuera de ese mes, antes o después, la ruta responde **409** en el campo `error`, sin escribir nada de la petición:

> Un cargo pagado solo se puede cambiar durante el mes en que vence. *(administrador)* Para hacerlo ahora, activa «Permitir editar/borrar recibos pagados» en Ajustes › Administrar recibos. *(los demás)* Pide a un administrador que lo haga.

Se compara lo que quedaría guardado con la fila actual, leída con bloqueo; no importa qué campos viajen:

| Campo | Qué se compara | No es un cambio |
|---|---|---|
| `estado` | El texto; con fecha, `''` es `pendiente` | `cargado`, u omitido en un elemento sin fecha |
| `fecha` | `AAAA-MM-DD`. Con hora no llega a compararse: es un 400 de campo | La misma fecha, u omitida |
| `importe` | El valor numérico: `10`, `'10'` y `'10.00'` son iguales. Si el guardado está vacío, se compara con el del recibo antes de editar, que es el que se ve | Omitido, `null` o `''`, que conservan el guardado (DC-15) |
| `comentario` | El texto exacto; `''` lo borra | El mismo texto, omitido o `null`, que conservan el guardado (DC-109, F-99) |

- **Sin cambios** se admite, y el cargo conserva su importe aunque esté vacío y cambie el del recibo.
- **No se bloquea** pagar un cargo atrasado, editar uno sin pagar ni el `activo` del recibo; tampoco, si su año no está cerrado, sus datos ni añadir fechas. Un atrasado recién pagado queda protegido en el acto.
- **Automático** y `generar-fechas` nunca cambian un pagado, tampoco con `permitirPagados`.
- Con `permitirPagados: true`, un administrador puede hacer cualquiera de esos cambios y queda traza.

#### Ejercicio cerrado (DC-20, DC-119, F-92)

Un recibo es de un ejercicio cerrado si el año de su `fecha_inicial` es anterior al actual, en la zona horaria de los ajustes. No cuenta el año de sus cargos. No hay permiso que lo salte, tampoco para un administrador.

| Petición sobre un año cerrado | Respuesta |
|---|---|
| Cambiar un cargo pendiente o rechazado: estado, importe, comentario o fecha dentro de su año | Se admite |
| `activo` del primer elemento y `es_privado` | Se admite |
| Un cargo pagado | Su propia regla (sección anterior) |
| Cambiar `concepto`, `periodicidad`, `importe`, `categoria`, `cuenta_id` o `fecha_inicial` | `409` «El ejercicio AAAA está cerrado: solo se pueden cambiar los cargos sin pagar y activar o desactivar el recibo.» |
| Un cargo sin `id`, o `modoFechas: 'auto'` | El mismo `409` |
| Mover un cargo, pagado o no, fuera del año del recibo | Sin `permitirFueraDeAnio`, el `400` de DC-14. Con él, `409` «El ejercicio AAAA está cerrado: sus cargos no pueden pasar a otro año.» Uno que ya estaba fuera se puede devolver a su año |
| Crear un recibo | `400` «No se puede crear un recibo de AAAA: ese ejercicio está cerrado.» |
| Pasar a un año cerrado uno abierto (solo posible con `permitirFueraDeAnio`) | `400` «No se puede pasar el recibo a AAAA: ese ejercicio está cerrado.» |

- **Los datos siguen siendo obligatorios** y se comparan con los guardados, leídos con bloqueo. Reenviarlos iguales no es un cambio: `50` y `'50.00'` lo son, y el concepto se compara normalizado. Lo que estaba vacío se puede completar.
- **Un rechazo no escribe nada**, tampoco los cargos válidos de la misma petición.
- **Borrar y limpiar** no cambian.

### Eliminar un recibo (DELETE /api/recibos/:id)

Esta ruta permite eliminar un recibo completo o solo una fecha de cargo específica, dependiendo de los parámetros proporcionados:

- Si se proporciona solo el ID, se elimina el recibo completo y todas sus fechas de cargo.
- Si se proporcionan el ID y la fecha (la periodicidad es opcional):
  - Con `fecha`, se elimina solo ese cargo, sea cual sea la periodicidad.
  - Si hay dos cargos en esa fecha, se eliminan los dos.
  - Si era la última fecha de cargo, se elimina también el recibo.
  - Si el recibo no tiene ningún cargo en esa fecha, responde 404 «El recibo no tiene ningún cargo en esa fecha.» y no escribe nada (F-87). También si el recibo no tiene cargos: ese se elimina sin `fecha`.
- Si el recibo (o la fecha indicada) tiene cargos pagados, responde 409 y no borra nada (DC-18), salvo que un administrador envíe `permitirPagados=1` (DC-21). Un cargo pagado suelto sí se borra durante el mes en que vence; fuera de él, antes o después, el mensaje es el de la edición con «borrar» (DC-100). También responde 409 si el recibo tiene recibos de años posteriores. Al borrar un recibo que procede de otro, el origen queda con `replicar = 0`.
- El mensaje de un recibo entero con pagados dice cómo seguir: limpiar lo que quedó sin pagar, si lo hay, y cómo borrarlo todo según el rol (DC-101).
- Los cargos que se van a borrar se leen con bloqueo, también los que no están pagados: ninguno puede pagarse antes del borrado (F-89).
- **No comprueba si el recibo está activo.** Para uno inactivo, la ruta siguiente sí lo hace.

**Validación (F-87).** Un `id` que no sea un entero positivo, o una `fecha` informada que no sea de calendario con el formato `YYYY-MM-DD`, responde 400 antes que el 404 y el 403 del registro (DC-91). Los errores usan el campo `message`. Medido antes del cambio en `conta_hogar_http_test`:

| Petición | Antes | Ahora |
|---|---|---|
| `fecha=2026-02-31` | Borraba el cargo del 3 de marzo | 400 |
| `fecha=` vacía | Borraba el recibo entero | 400: solo la ausencia de `fecha` borra el recibo |
| `/12x`, `/12.0` o `/012` | Borraba el recibo 12 | 400 |
| `fecha` válida sin cargo | 200 «Recibo eliminado correctamente», y cambiaba `modificado_por` | 404 |
| `2026-3-10`, `2026/03/10`, con espacios o con hora | Borraba el cargo de ese día | 400. **Incompatibilidad:** la pantalla no envía estos formatos |
| `no-fecha` o `fecha` repetida | 500 | 400 |

#### Parámetros de consulta para DELETE:

| Parámetro | Tipo | Descripción | Requerido |
|-----------|------|-------------|-----------|
| `fecha` | String | Fecha del cargo a eliminar (`YYYY-MM-DD`). Omitida, se elimina el recibo entero | No |
| `periodicidad` | String | Periodicidad del recibo | No |
| `permitirPagados` | String | `1` para permitir borrar cargos pagados fuera del mes en que vencen y recibos enteros con pagados; solo se aplica si el usuario es administrador (opción de sesión de Ajustes, DC-21) | No |

### Generar nuevas fechas (POST /api/recibos/:id/generar-fechas)

Añade, pendientes y activas, las fechas que faltan en el año en curso (DC-22). Exige permiso de escritura. Se decide con el recibo bloqueado: si otra petición lo está activando o desactivando, espera a lo que confirme.

| Estado | Cuándo |
|---|---|
| 200 | `creadas` indica cuántas se han añadido; 0 si no faltaba ninguna |
| 400 | «El parámetro id debe ser un número entero positivo». Antes la base leía `15abc` como 15 y actuaba sobre ese recibo (`F-94`) |
| 404 | El recibo no existe o no es visible |
| 409 | «El ejercicio de este recibo está cerrado.»: el año del recibo, o el de su último cargo, es anterior al actual |
| 409 | «El recibo está inactivo. Reactívalo para añadir fechas.» (`F-93`, DC-102) |
| 409 | El recibo no tiene fechas de cargo |

Un rechazo no escribe nada. Trazas: `recibos - generar-fechas: recibo N, M fecha(s) añadidas` y `recibos - generar-fechas rechazada: motivo`.

### Limpiar los cargos sin pagar (POST /api/recibos/:id/limpiar-sin-pagar)

Borra los cargos pendientes y rechazados de un recibo **inactivo** y conserva los pagados, de cualquier fecha (F-89, DC-101). Exige permiso de borrado. Ningún rol ni parámetro permite borrar aquí un pagado: `permitirPagados` se ignora.

El cuerpo lleva **todos** los cargos del recibo, también los pagados, tal como los vio el usuario. Si el id, el estado o la fecha de alguno ya no coinciden, no se escribe nada:

```json
{ "cargos": [{ "id": 10, "estado": "cargado", "fecha": "2026-03-10" }, { "id": 11, "estado": "pendiente", "fecha": "2026-06-10" }] }
```

| Situación | Resultado |
|---|---|
| Tiene pagados | Se conservan intactos; el recibo queda con `replicar = 0` y no se copia a los años siguientes. Un recibo posterior no lo impide ni cambia |
| No tiene pagados | Se borra el recibo, y su origen queda con `replicar = 0` (DC-18) |

Respuesta `200`: `message`, `borrados`, `conservados`, `fechasConservadas` y `reciboEliminado`.

Errores, en el campo `error` y en este orden (DC-91):

| Código | Causa |
|---|---|
| 403 | El rol no puede borrar |
| 400 | `id` no válido; `cargos` vacío, repetido o con un `id`, `estado` o `fecha` no válidos |
| 404 / 403 | El recibo no existe, o no se puede borrar por ser privado de otro |
| 409 | «El recibo ha cambiado. Revisa los cargos y vuelve a intentarlo.» |
| 409 | «El recibo tiene cargos activos. Desactívalo entero antes de limpiarlo.»: el recibo está activo |
| 409 | «El recibo no tiene cargos sin pagar: no hay nada que limpiar.» |
| 409 | «No se puede borrar un recibo que tiene recibos de años posteriores.», si no tiene pagados |

## Sistema de Propiedad y Acceso

### Asignación Automática de Propietario

Cuando se crea un nuevo recibo a través del endpoint POST, el sistema:

1. Obtiene el ID del usuario desde el token JWT presente en la cabecera de autenticación
2. Asigna automáticamente este ID como `propietario_id` del recibo
3. El cuerpo no decide el propietario en esta ruta. Al editar, `pushRecibo` conserva el propietario original: los dos `UPDATE` no escriben `propietario_id` (S-01)

```javascript
// Extracto del código que maneja la asignación del propietario
const propietarioId = req.user.id; // Obtenemos el ID del usuario del token JWT
await pushRecibo(id, concepto, periodicidad, importe, categoria, cargo, propietarioId, cuenta_id);
```

### Autorización

Las rutas usan `autorizar('recibos', …)` con la matriz DC-48. `GET /` filtra con `filtrarVisibles`; editar y borrar exigen visibilidad y permiso (`propiedad.mjs`). `permitirPagados` (al editar y al borrar) y `permitirFueraDeAnio` solo se admiten si el rol vigente del usuario es `admin` (`req.usuario`, no el rol congelado en el JWT; F-51).

La privacidad tiene su propia comprobación (DC-75): `asegurarCambioPrivacidad` devuelve 403
`PRIVACIDAD_NO_PERMITIDA` si llega un valor distinto del actual de quien no puede cambiarla, y
`privacidadParaGuardar` decide con el rol y `propietario_id` qué valor se escribe: `null` si el usuario
no puede cambiarla, para que la privacidad de un registro ajeno no se escriba ni siquiera cuando el
valor pedido coincide con el leído. `pushRecibo` bloquea entonces la cadena completa de años, relee el
recibo con `FOR UPDATE` y cascada el valor a los eslabones del mismo propietario.

### Validación de Cuenta Bancaria

El endpoint POST comprueba que se haya proporcionado `cuenta_id` y que sea un entero positivo. La existencia la respalda la clave foránea: si la cuenta no existe, `pushRecibo` deshace la transacción y responde 400 «La cuenta indicada no existe» (F-75).

```javascript
if (!cuenta_id) {
    return res.status(400).json({ error: 'El campo cuenta_id es obligatorio.' });
}
```

Este campo asocia el recibo con una cuenta bancaria específica, lo que permite el seguimiento financiero adecuado de todos los cargos asociados.

## Validaciones

La API implementa las siguientes validaciones:
- El campo `cargo` debe ser un array de objetos, salvo en modo automático, donde solo cuenta el `activo` del primer elemento
- La ruta exige `cuenta_id` y `cargo` o `fecha_inicial` según el modo. Después, y otra vez al entrar en `pushRecibo`, `validarRecibo` (`backend/src/utils/validacionRecibos.mjs`) valida `concepto` antes de comprobar el resto de campos obligatorios, de consultar catálogos en BD o de abrir conexión: si falta `concepto` (o solo contiene espacios/NBSP) responde `400` («El concepto del recibo es obligatorio.») antes que «Faltan campos obligatorios: …»; valores no texto (`0`, `false`, `true`, números, objetos) responden `400` («El concepto del recibo debe ser texto.»); los sustitutos UTF-16 sueltos responden `400` («El concepto del recibo contiene caracteres no válidos.»); y más de 30 puntos de código Unicode sobre el valor normalizado responden `400` («El concepto del recibo no puede superar los 30 caracteres.») (`F-69`, `DC-91`).
- **Orden (F-75, DC-91):** `403` de rol; `400` de modo, `cargo` y cuenta ausente; `es_privado`; `400` de campos; `404` y `403` del registro; `400` de periodicidad, categoría y estado; y, por último, año (DC-14), existencia de la cuenta y, cargo a cargo en el orden de la lista, su pertenencia al recibo (S-25) y el `409` de un pagado (DC-100). `pushRecibo` repite la validación al entrar. Ningún rechazo deja cambios escritos.
- Si falta alguno de periodicidad, importe o categoría, `Faltan campos obligatorios: …` nombra los campos ausentes; un importe vacío o 0 cuenta como falta. El propietario no se envía: lo asigna el servidor desde el token
- El campo `propietario_id` se obtiene automáticamente del token JWT del usuario autenticado
- Periodicidad, categoría y estado se contrastan con la base en `pushRecibo`, después del `404` y el `403`
- Todas las fechas deben caer en el año natural del recibo (DC-14): si no, 400 con el mensaje que nombra las fechas fuera de año; un administrador puede omitirlo con `permitirFueraDeAnio` (DC-29)
- Los cargos con `id` deben pertenecer al recibo que se guarda (S-25): la lectura y el `UPDATE` se acotan con `recibo_id` y un identificador ajeno responde 400 sin modificar el cargo ni el recibo

### Formatos que dejaron de admitirse (F-75)

La pantalla no envía ninguno. Medido antes y después en `conta_hogar_http_test`; todos respondían `201` y ahora responden `400`, solo cuando la operación usa el campo:

| Campo | Valores |
|---|---|
| `importe` y `cargo[].importe` | Más de dos decimales (se redondeaban); `99999999.994` |
| `cargo[].importe` | `' '`, espacio duro, `false` y `[]` (se guardaban como 0); `true` (como 1); `'1e3'`, `'0x10'`, `'5.'`, `[5]` y 5 con espacio duro o tabulador vertical |
| `cargo[].fecha` | `'2026/03/05'`, `'2026-3-5'`, con espacios o con hora, el número `20260305` y los años anteriores a 1000 |
| `cuenta_id`, `id` y `cargo[].id` | `'1.0'` y `'01'`; en `cuenta_id`, también `true` |
| `cargo[].comentario` | Números, booleanos, listas y objetos; sustitutos UTF-16 sueltos |
| `cargo[].activo` | `'0'`, `'1'`, `''`, `'true'`, `'false'` y cualquier otro valor que no sea 0, 1, booleano o `null`. `'0'` se guardaba como 1 en modo manual, pero como 0 al editar en automático: también ahí deja de admitirse. En el alta automática se ignoraba hasta `U-37`, y en el primer elemento sin fecha de un alta manual, hasta `F-97` |
| `modoFechas` | Valores distintos de `auto` y `manual` (se trataban como ausentes) |
| `cargo` | Una lista dentro de la lista; `''` al editar sin `modoFechas` |

Desde `F-86` también se rechaza un alta con `fecha_inicial`, sin `modoFechas` y con `cargo` omitido, `null` o `[]`: respondía `201` y guardaba el recibo sin ninguna fecha. Ni la pantalla ni las pruebas la enviaban.

Al revés, `importe` del recibo admite ahora texto decimal (`'10.00'`), como en los demás dominios, y `comentario: null` al editar ya no responde `500`.

**El límite del cuerpo es otro:** Express admite hasta 100 KB de JSON. Un cuerpo mayor, por ejemplo con dos comentarios de 65 535 bytes, no llega a esta ruta y responde `500`.

## Manejo de Errores

Las rutas usan la utilidad común `backend/src/utils/errorDeNegocio.mjs` (F-47):

1. **Error de negocio** (`ErrorDeNegocio`, `ErrorDeRecibo` y demás clases heredadas): se devuelve su mensaje con su código HTTP (400, 404 o 409) en el campo `error`. El borrado de un recibo conserva su contrato y usa el campo `message`.
2. **Error técnico**: se responde **500** con un texto genérico («No se pudieron obtener los recibos.», «No se pudo guardar el recibo.», «No se pudo eliminar el recibo.», «No se pudieron generar nuevas fechas.»), sin `details` ni mensaje del motor. El detalle completo queda en el log del servidor.

## Trazas en el log

Cada borrado deja `recibos - borrado: recibo N, cargo del AAAA-MM-DD` (o `entero`) y cada rechazo, `recibos - borrado rechazado: motivo` (F-87, DC-09).

Al cambiar un pagado fuera de su mes con `permitirPagados`, `recibos - edición de pagado fuera de su mes: recibo N, cargo M del AAAA-MM-DD, con permitirPagados`. Si se rechaza, `recibos - alta o edición: motivo` (DC-100).

Cada limpieza deja `recibos - limpieza: recibo N, borrados [id fecha estado, …], conservados M, recibo eliminado sí/no`, que es lo único que queda de los cargos borrados; cada rechazo, `recibos - limpieza rechazada: motivo` (DC-101).

Al guardar un recibo en modo automático, `pushRecibo` registra en el log cada fecha reescrita, conservada o sin cambios (DC-09); el detalle está en [db_utilsBill](../db/db_utilsBill.md#trazas-en-el-log).

## Dependencias

Este módulo depende directamente de las funciones de base de datos definidas en `db_utils.mjs`, que manejan todas las operaciones de base de datos relacionadas con recibos y sus fechas de cargo.

## Trazabilidad y borrado (F-50, F-10)

Desde la migración 0006, cada recibo incluye modificado_por, created_at y updated_at. Las escrituras de la ruta rellenan modificado_por con el usuario vigente; las fechas de cargo actualizan el padre en la misma transacción. Desde la 0010, `GET /api/recibos` devuelve además `cargo_modificado_por`, el autor de la fila de `fechas_cargo` (solo el id): se devuelve con alias porque la consulta combina `SELECT r.*` con campos explícitos de `fechas_cargo` y, sin él, ambas columnas `modificado_por` se pisarían. Las fechas creadas por `completarFechasAnio` quedan a NULL (DC-74). El borrado traduce defensivamente una clave foránea que impida borrar el recibo a un 409 con mensaje de negocio (F-10); el esquema actual ya borra las fechas y comprueba los sucesores antes.

## Referencias

- [Documentación de BillService](../services/BillService.md) - Cliente que consume esta API
- [Utilidades de Base de Datos para Recibos](../db/db_utilsBill.md) - Implementación de las funciones de base de datos
- [Componente ListBills](../components/ListBills.md) - Interfaz de usuario que interactúa con esta API
