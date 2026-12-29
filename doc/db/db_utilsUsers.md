# Utilidades de Base de Datos para Usuarios

## Descripción General

Este módulo contiene todas las funciones de acceso a la base de datos relacionadas con usuarios y sus preferencias. Implementa operaciones CRUD básicas para la gestión completa de usuarios en la aplicación Timon, incluyendo creación, consulta, actualización y eliminación de usuarios, así como gestión de preferencias de estilo personalizadas.

## Características Principales

- Gestión completa de operaciones CRUD para usuarios
- Autenticación y verificación de credenciales
- Verifica hashes con bcrypt; las rutas generan el hash antes de llamar a este módulo
- Gestión de permisos granulares por módulo (recibos, presupuestos, ahorros, etc.)
- Gestión de preferencias de estilo personalizadas
- Manejo eficiente de conexiones a la base de datos
- Validación y transformación de parámetros
- Manejo detallado de errores y excepciones

## Estructura de Datos

### Tabla `users`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `id` | INT | Clave primaria |
| `username` | VARCHAR(50) | Nombre de usuario único |
| `email` | VARCHAR(100) | Correo electrónico único |
| `password` | VARCHAR(100) | Contraseña encriptada (hash bcrypt de 60 caracteres) |
| `rol` | ENUM | Rol del usuario ('admin', 'user', 'limited_user', 'reader') |
| `token_version` | INT | Versión de token; se incrementa al cerrar sesión o cambiar la contraseña (S-04a) |
| `perm_recibos` | ENUM | Nivel de permiso para recibos ('no', 'lectura', 'escritura') |
| `perm_presupuestos` | ENUM | Nivel de permiso para presupuestos ('no', 'lectura', 'escritura') |
| `perm_ahorros` | ENUM | Nivel de permiso para ahorros ('no', 'lectura', 'escritura') |
| `perm_anticipos` | ENUM | Nivel de permiso para anticipos ('no', 'lectura', 'escritura') |
| `perm_transacciones` | ENUM | Nivel de permiso para transacciones ('no', 'lectura', 'escritura') |
| `perm_categorias` | ENUM | Nivel de permiso para categorías ('no', 'lectura', 'escritura') |
| `perm_cuentas` | ENUM | Nivel de permiso para cuentas ('no', 'lectura', 'escritura') |
| `created_at` | TIMESTAMP | Fecha de creación |
| `updated_at` | TIMESTAMP | Fecha de última actualización |

### Tabla `users_style_preferences`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `id` | INT | Clave primaria |
| `user_id` | INT | Clave foránea a users.id |
| `preferences` | JSON | Preferencias de estilo almacenadas como JSON |
| `created_at` | TIMESTAMP | Fecha de creación |
| `updated_at` | TIMESTAMP | Fecha de última actualización |

## Funciones Principales

### Gestión de Usuarios

| Función | Descripción |
|---------|-------------|
| `getUsers()` | Obtiene todos los usuarios registrados con sus permisos (sin devolver contraseñas) |
| `getUserById(userId)` | Obtiene un usuario específico por su ID, incluyendo sus permisos |
| `getUserByUsername(username)` | Obtiene un usuario por su nombre de usuario |
| `getUserByEmail(email)` | Obtiene un usuario por su correo electrónico |
| `createUser(userData)` | Crea un nuevo usuario con permisos específicos para cada módulo |
| `updateUser(userId, userData)` | Actualiza los datos de un usuario existente, incluyendo sus permisos granulares; rechaza con 409 `ULTIMO_ADMIN` si degrada al último administrador |
| `changePassword(userId, password)` | Cambia la contraseña, incrementa `token_version` y devuelve la versión nueva |
| `deleteUsers(userIds)` | Elimina uno o más usuarios por sus IDs; rechaza con 409 `ULTIMO_ADMIN` si dejaría cero administradores |
| `revocarSesiones(userId)` | Incrementa `token_version` y devuelve la versión nueva (logout) |
| `verifyCredentials(username, password)` | Verifica las credenciales de un usuario para autenticación; compara siempre con bcrypt (hash ficticio de coste 10 si el usuario no existe, F-59) |
| `identidadDeUsuario(username)` | Resumen que coincide para dos nombres si, y solo si, la base los considera el mismo (S-39). Es la clave del límite de intentos de login; no busca el usuario ni revela si existe |

### Sesión revocable y último administrador (S-04)

- `getUserById` devuelve `token_version` para que la sesión compare el `ver` del JWT con la base; `getUsers` no expone esa columna.
- `changePassword` y `revocarSesiones` usan una transacción y devuelven la versión nueva.
- `updateUser` y `deleteUsers` usan `enTransaccion` y `SELECT … FOR UPDATE` (DC-39): bloquean las filas afectadas y las de los administradores antes de escribir. La comprobación cubre PUT, DELETE, borrado en lote y autodegradación; si quedaría cero administradores, lanzan `ErrorDeNegocio` 409 `ULTIMO_ADMIN` y la transacción se revierte.

### Gestión de Preferencias de Estilo

| Función | Descripción |
|---------|-------------|
| `saveStylePreferences(userId, stylePrefs)` | Guarda las preferencias de estilo de un usuario |
| `getStylePreferences(userId)` | Obtiene las preferencias de estilo de un usuario |

## Características Especiales

### Encriptación de Contraseñas

El módulo utiliza la biblioteca bcrypt para el manejo seguro de contraseñas:
- createUser y changePassword guardan el hash recibido de las rutas; no cifran su argumento
- Verificación de contraseñas durante la autenticación; si el usuario no existe, `verifyCredentials` compara también contra un hash ficticio de coste 10 (F-59) para no delatar por tiempo qué nombres de usuario existen
- Las rutas generan hash y salt con bcrypt.hash(password, 10), fuera de este módulo

### Validación de Datos

Incluye validaciones robustas para garantizar la integridad de los datos:
- Unicidad de nombres de usuario y correos electrónicos
- No valida formato de correo en este módulo
- Conversión de tipos para evitar errores de tipo
- deleteUsers usa DELETE WHERE id IN (?) sin validar por separado cada ID

### Manejo de Preferencias de Estilo

El sistema permite almacenar y recuperar preferencias de interfaz personalizadas:
- Almacenamiento en formato JSON para máxima flexibilidad
- Sustituye el JSON completo: no fusiona campos de preferencias
- Conversión automática entre formatos string y objeto JSON

## Errores (F-48)

Lanza `ErrorDeNegocio` (ver [la utilidad de errores](../utils/errorDeNegocio.md)) y deja que la ruta componga el mensaje técnico con el [catálogo de causas](../utils/catalogoErrores.md):

| Situación | Estado | Código |
|---|---|---|
| Nombre de usuario duplicado (`username_UNIQUE`) | 409 | `USUARIO_DUPLICADO` |
| Correo duplicado (`email`) | 409 | `CORREO_DUPLICADO` |
| Usuario inexistente | 404 | `USUARIO_NO_ENCONTRADO` |
| Borrado bloqueado por datos asociados | 409 | `USUARIO_CON_DATOS` |

El duplicado se resuelve con `campoDuplicado(error)`, que lee el **nombre del índice** que informa el motor. Las funciones ya no envuelven el error del motor en un texto genérico: lo relanzan para que el catálogo identifique la causa. Para el borrado bloqueado, el nombre del usuario se lee antes de borrar y solo se usa en el mensaje.

## Validación y datos (F-42, DC-51)

createUser y updateUser reciben los datos ya validados por la ruta. La validación vive en backend/src/utils/validacionUsuarios.mjs, con una copia para la pantalla en src/utils/validacionUsuarios.js; las compara backend/test/paridadValidacionUsuarios.test.mjs. La columna users.password es VARCHAR(100) (el hash bcrypt ocupa 60 caracteres) y los permisos usan no, lectura y escritura; la documentación anterior que citaba VARCHAR(255) o ninguno queda corregida.

## Referencias

- [API de Usuarios](../routes/users.md) - Endpoints que utilizan estas funciones
- [Servicio de Usuarios](../services/UsersService.md) - Cliente para consumir la API de usuarios
- [Componente de Gestión de Usuarios](../components/ProfileSettings.md) - Interfaz de usuario para gestión de usuarios
- [API de Autenticación](../routes/auth.md) - Sistema de autenticación que utiliza estas funciones
