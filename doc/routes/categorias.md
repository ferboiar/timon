# API de Categorías

## Descripción General

Este módulo implementa las rutas de la API REST para la gestión de categorías en el sistema. Sirve como capa intermedia entre la interfaz de usuario y las funciones de acceso a la base de datos.

## Rutas Implementadas

| Método HTTP | Ruta | Descripción |
|-------------|------|-------------|
| `GET` | `/api/categorias` | Obtiene todas las categorías |
| `POST` | `/api/categorias` | Crea o actualiza una categoría |
| `DELETE` | `/api/categorias` | Elimina una o más categorías |

## Características Principales

- Gestión completa de operaciones CRUD para categorías
- Ordenación alfabética de categorías con "Otros" siempre al final
- Validación de parámetros obligatorios
- Manejo detallado de errores con mensajes descriptivos
- La lectura responde a un fallo técnico con la utilidad común `responderError`, sin texto 500 propio (F-60)
- Soporte para operaciones en lote (eliminación múltiple)

## Detalles de Implementación

### Obtener todas las categorías (GET /api/categorias)

Esta ruta devuelve un array con todas las categorías registradas en el sistema. Los datos son obtenidos desde la función `getCategorias()` del módulo de utilidades de base de datos, que asegura que la categoría "Otros" siempre aparezca al final de la lista. Desde la migración 0010, cada objeto incluye además `modificado_por` (id del autor de la última escritura directa), porque `getCategorias` usa `SELECT *`; no se muestra en la pantalla (F-53, DC-74).

### Crear o actualizar una categoría (POST /api/categorias)

Esta ruta crea una nueva categoría (sin `id`) o actualiza la categoría indicada por `id`, incluido su nombre (F-09). El servidor guarda el nombre en minúsculas (DC-31) y responde 400 si otra categoría ya lo tiene (F-22).

#### Campos del cuerpo de la solicitud:

| Campo | Tipo | Descripción | Requerido |
|-------|------|-------------|-----------|
| `id` | Number | ID de la categoría a actualizar (vacío para crear una nueva) | No |
| `nombre` | String | Nombre de la categoría, máximo 30 caracteres (se guarda en minúsculas, DC-31; F-55) | Sí |
| `descripcion` | String | Descripción de la categoría | No |

Al crear una categoría, el propietario (`propietario_id`) se toma del usuario autenticado (`req.user.id`); las categorías son visibles para todos (DC-02).

### Eliminar categorías (DELETE /api/categorias)

Esta ruta permite eliminar una o más categorías basándose en sus IDs. Acepta un array de IDs en el cuerpo de la petición bajo la propiedad `categoriaIds`. Si una categoría está en uso (clave foránea), responde 409 con el mensaje «No se puede eliminar la categoría porque está en uso…» (F-10).

## Validaciones

La API implementa las siguientes validaciones:
- `routes/categorias.mjs` conserva la comprobación `if (!nombre)` (`400` «El nombre de la categoría es obligatorio», sin punto) antes de llamar a `pushCategoria`.
- Un nombre que ya tiene otra categoría se rechaza con 400 (F-22); desde la migración 0006 existe el índice único `uq_categorias_nombre`.
- `pushCategoria` valida `nombre` y `descripcion` al entrar, antes de abrir conexión (`F-41`, `F-55`, `F-69`, `DC-91`): mide puntos de código Unicode (`Array.from`) sobre el valor exacto que se guarda (`trim().toLowerCase()` en `nombre`, sin transformar en `descripcion`), rechaza con `400` los textos mal formados (sustitutos UTF-16 sueltos) y los excesos de longitud (30/255). Un `id` inexistente con un cuerpo inválido responde `400` antes que `404`.
- `DELETE /api/categorias` valida `categoriaIds` con `leerListaEnterosPositivos` (lista no vacía de enteros positivos) antes de consultar la base y responde `400` con `{ error }` y sin `received` (F-65, F-43)

## Manejo de Errores

Las rutas usan la utilidad común `backend/src/utils/errorDeNegocio.mjs` (F-47):

1. **Error de negocio** (`ErrorDeNegocio`): se devuelve su mensaje con su código HTTP. Un nombre repetido responde 400 con «Ya existe otra categoría con el nombre «nombre».»; una categoría en uso responde 409; y los `400` de validación de `categoriaIds` en `DELETE` también pasan por `ErrorDeNegocio` y `responderError` (`{ error }`).
2. **Error técnico**: se responde **500** con un texto genérico («No se pudieron obtener las categorías.», «No se pudo guardar la categoría.», «No se pudieron eliminar las categorías.»), sin detalle interno. El detalle saneado queda en el log del servidor con el contexto de la operación (`categorias - GET`, `categorias - POST`, …; F-60, DC-09).

## Dependencias

Este módulo depende directamente de las funciones de base de datos definidas en [`db_utilsCats.mjs`](../db/db_utilsCats.md), que manejan todas las operaciones de base de datos relacionadas con categorías.

## Límites e índice único (F-41, F-55, F-22)

El nombre admite como máximo 30 caracteres (categorias.nombre, VARCHAR(30)) y la descripción 255 (VARCHAR(255)), los mismos límites de los controles de la pantalla. El servidor valida antes de escribir y responde 400 de negocio si se superan; ya no hay 500 por un nombre largo. El índice único uq_categorias_nombre (migración 0006) garantiza la unicidad también ante concurrencia; pushCategoria traduce el duplicado a un 400 de negocio.

## Referencias

- [Documentación de CatsService](../services/CatsService.md) - Cliente que consume esta API
- [Utilidades de Base de Datos para Categorías](../db/db_utilsCats.md) - Implementación de las funciones de base de datos
- [Componente Categories](../components/Categories.md) - Interfaz de usuario que interactúa con esta API

## Autorización implementada

Las rutas usan `autorizar('categorias', …)`: escritura y borrado según `perm_categorias` y el rol (DC-48). Las categorías son globales (DC-02): no aplica propietario ni `es_privado`. La lectura está disponible con cualquier sesión válida (DC-49); por eso un usuario con `perm_recibos = escritura` y `perm_categorias = no` sí carga el desplegable de categorías en Recibos (U-18).

## Compatibilidad del borrado

La ruta admite `categoriaIds` directamente y también el cuerpo anidado que produce actualmente la pantalla: `{ categoriaIds: { categoriaIds: [...] } }`. Tras desenvolverlo, valida la lista con `leerListaEnterosPositivos` antes de llamar a `deleteCategorias` (F-65, F-43). El cliente sigue enviando el doble envoltorio y su limpieza queda para la unidad frontend de Categorías.
