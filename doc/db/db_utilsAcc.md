# Utilidades de Base de Datos para Cuentas

## Descripción General

Este módulo contiene todas las funciones de acceso a la base de datos relacionadas con cuentas bancarias y financieras. Implementa operaciones CRUD básicas para la gestión completa de cuentas en la aplicación Timon.

## Características Principales

- Gestión completa de operaciones CRUD para cuentas bancarias y financieras
- Soporte para múltiples tipos de cuentas (corriente, ahorro, efectivo, etc.)
- Normalización del IBAN (trim y vacío a NULL) y detección de duplicados por índice único; no valida dígitos de control ni formato
- Control de estado de cuentas (activas e inactivas)
- El saldo (`saldo_actual`) se edita a mano; ninguna operación lo actualiza (F-21, DC-43)

## Estructura de Datos

### Tabla `cuentas`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `id` | INT | Clave primaria |
| `nombre` | VARCHAR | Nombre descriptivo de la cuenta |
| `tipo` | ENUM | Opciones obtenidas por getTipos del esquema, sin catálogo fijo en el frontend; no se infieren de las filas de prueba |
| `iban` | VARCHAR | Código IBAN de la cuenta (opcional y único). Sin IBAN se guarda NULL, no una cadena vacía |
| `saldo_actual` | DECIMAL | Saldo actual de la cuenta |
| `descripcion` | TEXT | Descripción detallada (opcional) |
| `activa` | TINYINT | Estado de la cuenta (1 activa, 0 inactiva) |
| `propietario_id` | INT | Usuario que creó la cuenta; se guarda al crearla (F-01) |
| `modificado_por` | INT | Autor de la última escritura directa (F-53, DC-74); clave foránea a `users` con `ON DELETE SET NULL` |
| `es_privado` | TINYINT | Sin efecto: las cuentas son compartidas y visibles para todos (DC-48) |

## Funciones Principales

### Gestión de Cuentas

| Función | Descripción |
|---------|-------------|
| `getAccounts()` | Recupera todas las cuentas ordenadas alfabéticamente por nombre |
| `pushAccount(id, nombre, tipo, ..., usuarioId)` | Crea o actualiza una cuenta con todos sus atributos. Guarda el nombre sin espacios sobrantes y en minúsculas (DC-31, F-44) y el IBAN vacío como NULL (F-06). Valida todos los campos (F-69, F-74) y, si hay `id`, comprueba que la cuenta existe antes del `UPDATE` (`404`, F-73). El último parámetro, `usuarioId`, se guarda en `modificado_por` en el alta y en la edición (F-53) |
| `deleteAccounts(accounts)` | Elimina una o más cuentas especificadas por sus IDs |
| `getTipos()` | Obtiene los tipos de cuenta definidos en el esquema |

## Características Especiales

### Validación de IBAN

El IBAN es opcional y único (`UNIQUE KEY iban`). El índice rechaza dos cuentas con el mismo código y `pushAccount` traduce el error de duplicado en un error con código `IBAN_DUPLICADO` y el mensaje «El IBAN … ya está asignado a la cuenta «…».», para que la ruta responda 409.

El índice único admite varios NULL pero no varias cadenas vacías. Por eso `pushAccount` guarda NULL cuando el IBAN llega vacío o con solo espacios y elimina los espacios de los extremos (F-06). Así puede haber varias cuentas sin IBAN.

### Manejo de Estado

Las cuentas pueden marcarse como activas o inactivas, permitiendo a los usuarios mantener un registro histórico sin eliminar información importante.

## Validaciones y Manejo de Errores

- `pushAccount` valida todos los campos con `validarCuenta` (`backend/src/utils/validacionCuentas.mjs`) **antes de abrir conexión** (`getConnection()`): `nombre` e `iban` (F-69: obligatorio el nombre y opcional el IBAN, texto estricto, bien formado y 50/34 puntos de código Unicode sobre el valor que se persiste, DC-91) y `tipo`, `saldo_actual`, `activa` y `descripcion` (F-74: tipo en el `ENUM`, saldo decimal `DECIMAL(12,2)` con `null` admitido (`validarDecimal` de `validacionFechaDecimal.mjs`, O-40) y dos decimales como máximo (F-83), activa `0`/`1` sin `null`, descripción de texto bien formado sin sustitutos sueltos). Lanza `ErrorDeNegocio` `400` con el mensaje del campo; la ruta repite la misma validación antes de llamar a `pushAccount` (defensa en profundidad y 0 conexiones en los rechazos HTTP).
- Existencia antes de editar (F-73): si hay `id`, `pushAccount` ejecuta `SELECT id FROM cuentas WHERE id = ?` y responde `404` «Cuenta con ID N no encontrada» (traza `pushAccount - Rechazado: la cuenta con ID … no existe`). Tras el `UPDATE` exige `affectedRows !== 0` como segunda barrera ante una baja concurrente; `mysql2` activa `FOUND_ROWS` por defecto, así que `affectedRows` cuenta filas encontradas aunque los valores no cambien (una edición sin cambios responde `201`, cubierto por `httpApi.test.mjs`).
- Detección de IBAN duplicado mediante el índice único (`409 IBAN_DUPLICADO`)
- `cuentas.descripcion` (`TEXT`) admite hasta 65 535 bytes UTF-8 de texto bien formado (F-71, F-74); más, `400`.
- Al editar, un campo opcional omitido (`undefined`) conserva lo guardado (F-77, DC-109). Lo resuelve el propio `UPDATE`, sin leer antes la fila, para no pisar un cambio simultáneo. En un alta, omitir `saldo_actual` guarda `0.00` y omitir `activa`, `1`. Detalle por campo en [`doc/routes/cuentas.md`](../routes/cuentas.md).
- Captura y reporte detallado de errores para facilitar la depuración
- Mensajes específicos para cada tipo de error en las operaciones de base de datos

## Consideraciones de Rendimiento

- Las operaciones de lectura y escritura están optimizadas mediante el uso de índices en los campos más consultados
- Se utiliza un pool de conexiones para minimizar el tiempo de establecimiento de conexiones a la base de datos

## Trazas en el log

Cada operación deja trazas en el log del backend con el formato «módulo - acción: datos» (DC-09):

| Traza | Cuándo |
|-------|--------|
| `pushAccount - Nueva cuenta: … IBAN: …` | Al crear una cuenta; «sin IBAN» si no tiene |
| `pushAccount - Actualizando la cuenta …` | Al editar una cuenta |
| `pushAccount - Rechazado: la cuenta con ID … no existe` | Al intentar editar una cuenta inexistente (404, F-73) |
| `pushAccount - IBAN normalizado: "" -> null` | Cuando el IBAN llega vacío o con espacios |
| `pushAccount - Nombre normalizado a minúsculas: …` | Cuando el nombre llega con mayúsculas o espacios; se guarda en minúsculas y sin espacios sobrantes (F-44, DC-31) |
| `Error: Entrada duplicada para IBAN: …` | Cuando el IBAN ya existe |

## Borrado bloqueado por FK (F-10)

deleteAccounts traduce ER_ROW_IS_REFERENCED_2 y ER_ROW_IS_REFERENCED a un ErrorDeNegocio 409 con el mensaje «No se puede eliminar la cuenta porque está en uso (recibos, anticipos o presupuestos).». Es el caso real de las cuatro claves foráneas RESTRICT que apuntan a cuentas.

## Referencias

- [API de Cuentas](../routes/cuentas.md) - Rutas que utilizan estas funciones
- [Documentación de AccService](../services/AccService.md) - Cliente que eventualmente llama a estas funciones
- [Componente Accounts](../components/Accounts.md) - Interfaz de usuario para cuentas
