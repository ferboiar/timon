# Utilidad de validación y normalización de texto (`utils/validacionTexto`)

Archivo: `backend/src/utils/validacionTexto.mjs`. Reúne las primitivas puras compartidas para validar y normalizar entradas de texto antes de consultar o escribir en la base de datos (`F-69`, `DC-91`).

## Funciones exportadas

| Función | Descripción |
|---|---|
| `esTextoBienFormado(texto)` | Comprueba que `texto` es una cadena sin sustitutos UTF-16 sueltos mediante `String.prototype.isWellFormed()` (disponible desde Node 20.0.0; el proyecto exige Node ≥ 20.9.0 en `engines` de `package.json`). |
| `longitudCaracteres(texto)` | Mide la longitud en puntos de código Unicode (`Array.from(texto).length`), equivalente a `CHAR_LENGTH()` en MariaDB `utf8mb4`. |
| `normalizarTextoIdentificativo(valor)` | Aplica `DC-31` (`trim().toLowerCase()`) cuando `valor` es `string`; los valores que no son cadena (`null`, `undefined`, etc.) pasan sin modificación. |

## Criterios aplicados (`DC-91`)

- **Medir lo que se guarda:** en campos identificativos (`DC-31`), la longitud se mide sobre el resultado ya normalizado (`U+0130`, `'İ'`, pasa de 1 a 2 puntos de código al pasar a minúsculas en Node 20 / ICU 78). En descripciones no normalizadas se mide el texto tal cual llega.
- **Sustitutos sueltos:** `mysql2`/MariaDB reemplazan los sustitutos UTF-16 sueltos por `U+FFFD`: se persiste un valor distinto del recibido y, en columnas con índice único, pueden además provocar colisiones (medido en `categorias.nombre` y `cuentas.iban`, como recoge DC-91); por eso se rechazan con `400`.
- **Trazas DC-09:** la utilidad es pura y no emite trazas; cada módulo `db_utils*` conserva sus propios registros de normalización.
- **Orden en `db_utils*`:** la validación de texto se ejecuta al inicio de la función de escritura, dentro de su `try` y antes de `getConnection()`/`enTransaccion()`, y precede a las comprobaciones internas de existencia y de `PADRE_INCORRECTO` (en llamadas directas, 400 antes que 404; por HTTP la ruta decide antes).

## Consumidores

- **Activos:** Categorías ([`validacionCategorias.mjs`](../routes/categorias.md)), Cuentas ([`validacionCuentas.mjs`](../routes/cuentas.md)), Recibos ([`validacionRecibos.mjs`](../routes/recibos.md)), Anticipos y Pagos ([`validacionAnticipos.mjs`](../routes/anticipos.md)), Ahorros ([`validacionAhorros.mjs`](../routes/ahorros.md)) y Usuarios ([`validacionUsuarios.mjs`](../routes/users.md)), que valida en la ruta porque la contraseña se cifra antes de llegar a la base (F-70).
- **Pendientes:** ninguno.

## Primitivas de fecha y decimal (`utils/validacionFechaDecimal`)

Archivo: `backend/src/utils/validacionFechaDecimal.mjs` (`O-40`, `F-78`, `DC-96`). Cada dominio aporta su máximo y sus mensajes; la regla vive solo aquí.

| Función | Descripción |
|---|---|
| `esFechaCalendarioISO(valor)` | Devuelve `true` si `valor` es una cadena `YYYY-MM-DD` con una fecha de calendario real entre `1000-01-01` y `9999-12-31`, el rango que MariaDB documenta para `DATE` (`DC-96`). No usa `Date.UTC`, que interpreta los años 0000-0099 como 1900-1999. |
| `validarDecimal(valor, opciones)` | Acepta un número finito o una cadena decimal estándar, sin exponente y con espacios ASCII exteriores admitidos (`F-84`). Lanza `ErrorDeNegocio` `400` con el mensaje de la primera regla que falle: ausencia, formato, finitud, rango, signo y decimales. |

Opciones de `validarDecimal`:

| Opción | Valor | Por defecto |
|---|---|---|
| `maximo` | Valor absoluto máximo, incluido | Sin valor: hay que indicarlo |
| `obligatorio` | `true` rechaza `undefined` y `null` con `mensajeInvalido` | `false` |
| `signo` | `'libre'`, `'noNegativo'` (`>= 0`) o `'positivo'` (`> 0`) | `'libre'` |
| `mensajeDecimales` | Si se indica, rechaza con ese texto más de dos decimales (`12.345`; `12.340` se acepta) | Sin valor: se aceptan |
| `mensajeInvalido`, `mensajeRango`, `mensajeSigno` | Texto de cada rechazo; `mensajeSigno` solo hace falta si `signo` no es `'libre'` | Sin valor |

- **Más de dos decimales (`DC-97`):** la política común es rechazarlos con `mensajeDecimales`. La aplican Anticipos y Pagos (`F-76`), Ahorros y Cuentas (`F-83`) y Recibos (`F-75`). Límite conocido: cerca del máximo, JavaScript no distingue un exceso ínfimo en una cadena, y `'9999999999.9800001'` se acepta como `9999999999.98`.
- **`signo: 'positivo'`:** por sí solo acepta `0.001`, que se guardaría como `0.00`. Lo rechaza la regla de decimales, así que conviene usarlo siempre con `mensajeDecimales`.
- **Espacios (`F-84`):** alrededor del importe solo se admiten espacio, tabulador, salto de línea y retorno de carro. Los demás que quita `trim()` (`U+00A0`, `U+2003`, `U+FEFF`…, el tabulador vertical y el salto de página) se rechazan con `mensajeInvalido`. MariaDB no admite los que no son ASCII y respondía `500`.

| Consumidor | Campo | Máximo | Signo | Obligatorio |
|---|---|---|---|---|
| `validarAhorro` | `ahorrado` | `99999999.99` | `libre` | No |
| `validarAhorro` | `importe_periodico` | `99999999.99` | `noNegativo` | No |
| `validarMovimientoAhorro` | `importe` | `99999999.99` | `libre` | Sí |
| `validarCuenta` | `saldo_actual` | `9999999999.99` | `libre` | No |
| `validarAnticipo` | `importe_original` | `99999999.99` | `noNegativo` | Sí |
| `validarAnticipo` | `pago_sugerido` | `99999999.99` | `noNegativo` | No |
| `validarPago` y `validarSustitucionPago` | `importe` | `99999999.99` | `positivo` | Sí |
| `validarRecibo` | `importe` | `99999999.99` | `positivo` | Sí (lo comprueba el dominio) |
| `validarRecibo` | `cargo[].importe` | `99999999.99` | `noNegativo` | No |

`esFechaCalendarioISO` la usan `validarAhorro` (`fecha_objetivo`), `validarMovimientoAhorro` (`fecha`), `validarAnticipo` (`fecha_inicio` y `fecha_fin_prevista`), `validarPago` (`fecha`), `validarSustitucionPago` (`fecha`) y `validarRecibo` (`fecha_inicial` y `cargo[].fecha`).

## Referencias

- [API de Categorías](../routes/categorias.md) y [DB Utils Categorías](../db/db_utilsCats.md)
- [API de Anticipos](../routes/anticipos.md) y [DB Utils Anticipos](../db/db_utilsAdv.md)
- [Utilidad de errores de negocio](./errorDeNegocio.md)
- [Catálogo de causas de error](./catalogoErrores.md)
