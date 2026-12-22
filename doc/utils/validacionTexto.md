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

- **Activos:** Categorías ([`validacionCategorias.mjs`](../routes/categorias.md)), Cuentas ([`validacionCuentas.mjs`](../routes/cuentas.md)), Recibos ([`validacionRecibos.mjs`](../routes/recibos.md)), Anticipos y Pagos ([`validacionAnticipos.mjs`](../routes/anticipos.md)) y Ahorros ([`validacionAhorros.mjs`](../routes/ahorros.md)).
- **Pendientes:** ninguno. Usuarios no usa este módulo y su validación UTF-16 está registrada en `F-70` ([`#299`](https://github.com/ferboiar/timon/issues/299)).

## Referencias

- [API de Categorías](../routes/categorias.md) y [DB Utils Categorías](../db/db_utilsCats.md)
- [API de Anticipos](../routes/anticipos.md) y [DB Utils Anticipos](../db/db_utilsAdv.md)
- [Utilidad de errores de negocio](./errorDeNegocio.md)
- [Catálogo de causas de error](./catalogoErrores.md)
