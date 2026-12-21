# Utilidades de Base de Datos para Categorías

## Descripción General

Este módulo contiene todas las funciones de acceso a la base de datos relacionadas con categorías. Implementa operaciones CRUD básicas para la gestión completa de categorías en la aplicación Timon.

## Características Principales

- Gestión completa de operaciones CRUD para categorías
- Ordenación alfabética de categorías con "Otros" siempre al final
- Compatibilidad con operaciones en lote (eliminación múltiple)
- Validación y transformación de parámetros
- Manejo eficiente de conexiones a la base de datos

## Estructura de Datos

### Tabla `categorias`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `id` | INT | Clave primaria |
| `nombre` | VARCHAR(30) | Nombre de la categoría; el servidor rechaza los de más de 30 caracteres con un 400 de negocio (F-55). Rechaza duplicados y el índice único `uq_categorias_nombre` (migración 0006) los impide también ante concurrencia o escrituras externas (F-22, DC-02) |
| `descripcion` | VARCHAR | Descripción detallada (opcional) |
| `propietario_id` | INT | Usuario que creó la categoría; no limita su visibilidad, las categorías son globales (DC-02) |
| `modificado_por` | INT | Autor de la última escritura directa (F-53, DC-74); clave foránea a `users` con `ON DELETE SET NULL`. Las filas anteriores a la 0010 quedan a NULL |
| `es_privado` | TINYINT | Sin efecto: las categorías son compartidas y visibles para todos (DC-02, DC-48) |

## Funciones Principales

### Gestión de Categorías

| Función | Descripción |
|---------|-------------|
| `getCategorias()` | Obtiene todas las categorías ordenadas alfabéticamente, con "Otros" al final |
| `pushCategoria(id, nombre, descripcion, propietario_id, usuarioId)` | Con `id` actualiza esa categoría (nombre y descripción); sin `id` crea una nueva. Normaliza el nombre a minúsculas (DC-31), lanza un error si otra categoría ya tiene ese nombre (F-22) y guarda `modificado_por` con `usuarioId` en el alta y en la edición (F-53) |
| `deleteCategorias(categoriaIds)` | Elimina una o más categorías por sus IDs |

## Características Especiales

### Ordenamiento de "Otros"

Una característica especial de la función `getCategorias()` es que siempre coloca la categoría "Otros" al final de la lista, independientemente del orden alfabético. Esto facilita la organización lógica de las categorías en la interfaz de usuario.

### Validación de Datos

La función `deleteCategorias()` convierte la entrada a array y aplica `Number` a cada elemento antes de construir la consulta. Esta conversión no comprueba que los identificadores sean enteros positivos ni finitos: no equivale a una validación completa y puede producir NaN. La función no debe documentarse como una garantía contra entradas mal formadas.

## Validaciones y Manejo de Errores

- Valida `nombre` (máx. 30 puntos de código Unicode sobre el valor normalizado `trim().toLowerCase()` mediante `normalizarNombreCategoria` y `validacionTexto.mjs`) y `descripcion` (máx. 255 puntos de código sin transformar), rechazando textos mal formados (sustitutos sueltos) y longitudes excesivas con `400` antes de abrir conexión (`F-41`, `F-55`, `F-69`, `DC-91`). Retirados en `F-69` el rescate `ER_DATA_TOO_LONG` (`traducirErrorDeCategoria`) y la guarda muerta `nombre || 'Sin nombre'`.
- Normaliza el nombre con `normalizarNombreCategoria` y comprueba si otra categoría lo tiene antes de insertar o actualizar; el índice único `uq_categorias_nombre` (migración 0006) cubre la concurrencia y el duplicado se traduce a 400 de negocio (F-22, DC-02).
- Convierte IDs con Number, sin verificar explícitamente que sean válidos
- Si el borrado choca con una clave foránea (ER_ROW_IS_REFERENCED_2), lanza «No se puede eliminar la categoría porque está en uso (recibos, presupuestos u otros registros)» (F-10)
- Trazas (DC-09): `pushCategoria - Nueva categoría: …`, `pushCategoria - Categoría ID: nombre A -> B`, `pushCategoria - Rechazado: …` y `deleteCategorias - Rechazado: …`; las dos primeras terminan con `autor <id>` o `autor sistema` (F-53)
- Transformación automática de tipos de datos para asegurar compatibilidad con la base de datos
- Manejo detallado de errores con mensajes específicos para facilitar la depuración

## Consideraciones de Rendimiento

- El ordenamiento alfabético se realiza a nivel de base de datos para optimizar el rendimiento
- Las operaciones de eliminación en lote utilizan una sola consulta SQL para mejorar la eficiencia
- Se implementa liberación inmediata de conexiones para maximizar la disponibilidad del pool

## Índice único y longitudes (F-22, F-41, F-55, F-69)

La migración 0006 añade el índice único `uq_categorias_nombre`. `pushCategoria` valida antes de abrir conexión que el nombre normalizado no supere 30 puntos de código Unicode y la descripción 255 (los límites de las columnas en `utf8mb4`), rechaza sustitutos sueltos con `400` y traduce `ER_DUP_ENTRY` a un 400 de negocio si dos peticiones concurren.

## Referencias

- [API de Categorías](../routes/categorias.md) - Rutas que utilizan estas funciones
- [Documentación de CatsService](../services/CatsService.md) - Cliente que eventualmente llama a estas funciones
- [Componente Categories](../components/Categories.md) - Interfaz de usuario para categorías
