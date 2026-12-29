# API de Usuarios

## Descripción General

Este módulo implementa las rutas de la API REST para la gestión de usuarios en el sistema Timon. Sirve como capa intermedia entre la interfaz de usuario y las funciones de acceso a la base de datos. Proporciona endpoints para administrar usuarios, incluyendo operaciones CRUD completas y gestión de preferencias de estilo personalizadas.

## Rutas Implementadas

| Método HTTP | Ruta | Descripción |
|-------------|------|-------------|
| `GET` | `/api/users` | Obtiene todos los usuarios registrados |
| `POST` | `/api/users` | Crea un nuevo usuario |
| `PUT` | `/api/users` | Actualiza un usuario existente |
| `PUT` | `/api/users/password` | Cambia la contraseña de un usuario; si es la propia cuenta, devuelve un token nuevo |
| `DELETE` | `/api/users` | Elimina uno o más usuarios |
| `PUT` | `/api/users/style-preferences` | Guarda las preferencias de estilo del propio usuario (cualquier usuario autenticado); valida `colorScheme` (`system`, `light` o `dark`) |
| `GET` | `/api/users/style-preferences` | Obtiene las preferencias de estilo del propio usuario (cualquier usuario autenticado) |

## Características Principales

- Gestión completa de usuarios (administradores, usuarios estándar, usuarios limitados)
- Control de acceso mediante autenticación JWT
- Permisos granulares por módulo (recibos, presupuestos, ahorros, anticipos, etc.)
- Validación de datos de entrada con mensajes de error descriptivos
- Encriptación de contraseñas mediante bcrypt
- Soporte para operaciones en lote (eliminación múltiple)
- Persistencia de preferencias personalizadas de interfaz

## Seguridad

- Las rutas de gestión de usuarios (listado, alta, edición, contraseña y borrado) exigen administrador (`verifyAdmin`); las de preferencias de estilo solo exigen sesión (`verifyToken`), porque son del propio usuario
- Las contraseñas se almacenan encriptadas, nunca en texto plano
- Se utilizan medidas contra inyección SQL mediante consultas parametrizadas
- Validación en servidor antes de hashear: nombre de usuario, correo, contraseña, rol y permisos (F-42, DC-51). En la edición la contraseña es opcional; si llega, se valida igual
- No se devuelven contraseñas en las respuestas API
- El cambio de contraseña incrementa `users.token_version` y revoca las sesiones de ese usuario; si el cambio es de la propia cuenta, la respuesta incluye un token nuevo (S-04a)
- Borrar o degradar administradores comprueba, dentro de la misma transacción, que queda al menos uno (S-04c)

## Detalles de Implementación

### Creación de Usuarios

Para crear un nuevo usuario se requieren los siguientes campos:
- `username`: Nombre de usuario único
- `email`: Correo electrónico único
- `password`: Contraseña (será encriptada)
- `rol`: Rol del usuario (admin, user, limited_user, reader)
- `perm_recibos`: Nivel de permiso para recibos ('escritura', 'lectura', 'no')
- `perm_presupuestos`: Nivel de permiso para presupuestos ('escritura', 'lectura', 'no')
- `perm_ahorros`: Nivel de permiso para ahorros ('escritura', 'lectura', 'no')
- `perm_anticipos`: Nivel de permiso para anticipos ('escritura', 'lectura', 'no')
- `perm_transacciones`: Nivel de permiso para transacciones ('escritura', 'lectura', 'no')
- `perm_categorias`: Nivel de permiso para categorías ('escritura', 'lectura', 'no')
- `perm_cuentas`: Nivel de permiso para cuentas ('escritura', 'lectura', 'no')

La API verifica que no existan usuarios con el mismo nombre o correo electrónico y encripta la contraseña antes de almacenarla.

### Actualización de Usuarios

La actualización de usuarios permite modificar:
- Nombre de usuario
- Correo electrónico
- Rol
- Permisos granulares para cada módulo:
  - `perm_recibos`
  - `perm_presupuestos`
  - `perm_ahorros`
  - `perm_anticipos`
  - `perm_transacciones`
  - `perm_categorias`
  - `perm_cuentas`

La operación de cambio de contraseña se maneja por separado para mayor seguridad.

### Eliminación de Usuarios

Soporta la eliminación individual o en lote mediante un array de IDs de usuario.

### Preferencias de Estilo

Las preferencias de estilo son específicas para cada usuario y se almacenan en formato JSON, permitiendo personalizar:
- Tema visual (preset)
- Modo de menú
- Apariencia general (`colorScheme`: `system`, `light` o `dark`)
- Colores primarios y de superficie

## Validación (F-42, F-70, DC-51, DC-91)

Antes de hashear la contraseña, la ruta valida:

- Nombre de usuario: 1–50 caracteres, sin caracteres de control; se recortan los espacios de los extremos.
- Correo: 1–100 caracteres y formato local@dominio.tld; se recortan los espacios.
- Los caracteres se cuentan en puntos de código Unicode, como la base, y el nombre y el correo se miden ya recortados: un emoji cuenta como uno (F-70, DC-91). El nombre no pasa a minúsculas.
- Texto bien formado: medio emoji suelto (un sustituto UTF-16) responde 400 con «… contiene caracteres no válidos.», también en la contraseña. Antes se guardaba con el carácter de sustitución, y dos contraseñas así podían valer la una por la otra (F-70).
- Contraseña: 8–72 caracteres, máximo 72 bytes UTF-8 (límite de bcrypt), al menos una letra y un número. El login no aplica estas reglas: una contraseña anterior sigue sirviendo.
- Rol: admin, user, limited_user o reader.
- Permisos perm_*: no, lectura o escritura si se envían.

En la edición, la contraseña es opcional; si llega vacía se ignora y si llega con valor se valida igual. El cambio de contraseña tiene su propia ruta y exige la política completa. Los errores son 400 con el mensaje en message.

## Manejo de errores (F-48)

Las rutas de gestión exigen administrador; las de preferencias de estilo, solo sesión. El texto de cada error lo decide esa **audiencia**: las de gestión pueden hablar de configuración y del servicio de la base de datos; las de preferencias se redactan para cualquier usuario. Se usa la utilidad compartida [`responderError`](../utils/errorDeNegocio.md) con la clave `message`, que es la que envía este módulo, y el [catálogo de causas](../utils/catalogoErrores.md) traduce el error del motor. El detalle completo, saneado, va al log con el formato «módulo - acción: datos» (DC-09).

| Situación | Estado | Código |
|---|---|---|
| Falta un dato obligatorio | 400 | — |
| Dato inválido según F-42/DC-51 | 400 | — |
| Nombre de usuario ya usado | **409** (antes 500) | `USUARIO_DUPLICADO` |
| Correo ya registrado | **409** (antes 500) | `CORREO_DUPLICADO` |
| Usuario inexistente | **404** (antes 500) | `USUARIO_NO_ENCONTRADO` |
| Borrado bloqueado por datos asociados | **409** (antes 500) | `USUARIO_CON_DATOS` |
| Intento de dejar el sistema sin administradores | **409** | `ULTIMO_ADMIN` |
| Fallo técnico | 500 | — |

Los duplicados se reconocen por el **nombre del índice único** (`username_UNIQUE`, `email`), no por el texto del mensaje. Textos: «No se ha podido crear el usuario porque ya existe uno con el nombre «X».», «No se ha podido guardar el usuario porque el correo «X» ya está asociado a otra cuenta.», «No se puede eliminar al usuario «X» porque tiene datos asociados.» y «No se ha encontrado el usuario. Puede que otro administrador ya lo haya eliminado.». La guarda de último administrador añade «No se puede eliminar el último administrador.» y «No se puede cambiar el rol del último administrador.» (409 `ULTIMO_ADMIN`).

## Referencias

- [Servicio de Usuarios](../services/UsersService.md) - Cliente de API para consumir estos endpoints
- [Utilidades de Base de Datos para Usuarios](../db/db_utilsUsers.md) - Funciones de base de datos utilizadas por esta API
- [Componente de Gestión de Usuarios](../components/ProfileSettings.md) - Interfaz de usuario que interactúa con esta API
