/**
 * Utilidades para la gestión de usuarios en la base de datos
 *
 * Este módulo proporciona funciones para interactuar con la tabla 'users' de la base de datos.
 * Incluye operaciones como obtener usuarios por nombre o email, verificar credenciales,
 * crear nuevos usuarios, y otras operaciones relacionadas con la autenticación y
 * gestión de cuentas de usuario.
 *
 * @module db_utilsUsers
 */

import crypto from 'node:crypto';

import bcrypt from 'bcrypt';
import { enTransaccion, getConnection } from './db_connection.mjs';
import { campoDuplicado, codigoDeError } from '../utils/catalogoErrores.mjs';
import { ErrorDeNegocio } from '../utils/errorDeNegocio.mjs';

/** Columnas de usuario que necesita la sesión y la edición. */
const CAMPOS_USUARIO = `id, username, email, rol, token_version, created_at, updated_at,
                   perm_recibos, perm_presupuestos, perm_ahorros,
                   perm_anticipos, perm_transacciones, perm_categorias, perm_cuentas`;

/** Lee un usuario por ID con la conexión indicada; 404 si no existe. */
async function leerUsuario(connection, userId) {
    const [rows] = await connection.query(`SELECT ${CAMPOS_USUARIO} FROM users WHERE id = ?`, [userId]);
    if (rows.length === 0) {
        throw new ErrorDeNegocio('No se ha encontrado el usuario. Puede que otro administrador ya lo haya eliminado.', 404, 'USUARIO_NO_ENCONTRADO');
    }
    return rows[0];
}

/**
 * Obtener todos los usuarios
 * @returns {Promise<Array>} - Lista de usuarios
 */
export const getUsers = async () => {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.query(`
            SELECT id, username, email, rol, created_at, updated_at,
                   perm_recibos, perm_presupuestos, perm_ahorros, 
                   perm_anticipos, perm_transacciones, perm_categorias, perm_cuentas
            FROM users
        `);
        return rows;
    } finally {
        if (connection) connection.release();
    }
};

/**
 * Obtener un usuario por su ID
 * @param {number} userId - ID del usuario
 * @returns {Promise<Object>} - Datos del usuario
 */
export const getUserById = async (userId) => {
    let connection;
    try {
        connection = await getConnection();
        return await leerUsuario(connection, userId);
    } finally {
        if (connection) connection.release();
    }
};

/**
 * Crear un nuevo usuario
 * @param {Object} userData - Datos del nuevo usuario
 * @returns {Promise<Object>} - Resultado de la operación
 */
export const createUser = async (userData) => {
    let connection;
    try {
        connection = await getConnection();
        const {
            username,
            email,
            password,
            rol,
            perm_recibos = 'escritura',
            perm_presupuestos = 'escritura',
            perm_ahorros = 'escritura',
            perm_anticipos = 'escritura',
            perm_transacciones = 'escritura',
            perm_categorias = 'escritura',
            perm_cuentas = 'escritura'
        } = userData;

        const [result] = await connection.query(
            `INSERT INTO users (
                username, email, password, rol,
                perm_recibos, perm_presupuestos, perm_ahorros, 
                perm_anticipos, perm_transacciones, perm_categorias, perm_cuentas
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [username, email, password, rol, perm_recibos, perm_presupuestos, perm_ahorros, perm_anticipos, perm_transacciones, perm_categorias, perm_cuentas]
        );

        return {
            id: result.insertId,
            username,
            email,
            rol,
            perm_recibos,
            perm_presupuestos,
            perm_ahorros,
            perm_anticipos,
            perm_transacciones,
            perm_categorias,
            perm_cuentas
        };
    } catch (error) {
        // F-48: el duplicado se resuelve por el nombre del índice único, nunca por el texto
        const campo = campoDuplicado(error);
        if (campo === 'nombre de usuario') {
            throw new ErrorDeNegocio('No se ha podido crear el usuario porque ya existe uno con el nombre «' + String(userData?.username ?? '') + '».', 409, 'USUARIO_DUPLICADO');
        }
        if (campo === 'correo') {
            throw new ErrorDeNegocio('No se ha podido guardar el usuario porque el correo «' + String(userData?.email ?? '') + '» ya está asociado a otra cuenta.', 409, 'CORREO_DUPLICADO');
        }
        throw error;
    } finally {
        if (connection) connection.release();
    }
};

/**
 * Actualizar datos de un usuario
 * @param {number} userId - ID del usuario a actualizar
 * @param {Object} userData - Nuevos datos del usuario
 * @returns {Promise<Object>} - Resultado de la operación
 */
export const updateUser = async (userId, userData) => {
    try {
        return await enTransaccion(null, async (connection) => {
            const [filas] = await connection.query('SELECT id, rol FROM users WHERE id = ? FOR UPDATE', [userId]);
            if (filas.length === 0) {
                throw new ErrorDeNegocio('No se ha encontrado el usuario. Puede que otro administrador ya lo haya eliminado.', 404, 'USUARIO_NO_ENCONTRADO');
            }

            const anterior = filas[0];
            if (anterior.rol === 'admin' && userData.rol !== 'admin') {
                const [admins] = await connection.query("SELECT id FROM users WHERE rol = 'admin' FOR UPDATE");
                const otros = admins.filter((admin) => Number(admin.id) !== Number(userId));
                if (otros.length === 0) {
                    throw new ErrorDeNegocio('No se puede cambiar el rol del último administrador.', 409, 'ULTIMO_ADMIN');
                }
            }

            const { username, email, rol, perm_recibos, perm_presupuestos, perm_ahorros, perm_anticipos, perm_transacciones, perm_categorias, perm_cuentas } = userData;

            let query = 'UPDATE users SET username = ?, email = ?, rol = ?';
            let params = [username, email, rol];

            // Añadir los permisos al query solo si están definidos
            if (perm_recibos !== undefined) {
                query += ', perm_recibos = ?';
                params.push(perm_recibos);
            }
            if (perm_presupuestos !== undefined) {
                query += ', perm_presupuestos = ?';
                params.push(perm_presupuestos);
            }
            if (perm_ahorros !== undefined) {
                query += ', perm_ahorros = ?';
                params.push(perm_ahorros);
            }
            if (perm_anticipos !== undefined) {
                query += ', perm_anticipos = ?';
                params.push(perm_anticipos);
            }
            if (perm_transacciones !== undefined) {
                query += ', perm_transacciones = ?';
                params.push(perm_transacciones);
            }
            if (perm_categorias !== undefined) {
                query += ', perm_categorias = ?';
                params.push(perm_categorias);
            }
            if (perm_cuentas !== undefined) {
                query += ', perm_cuentas = ?';
                params.push(perm_cuentas);
            }

            query += ', updated_at = CURRENT_TIMESTAMP WHERE id = ?';
            params.push(userId);

            await connection.query(query, params);

            const actualizado = await leerUsuario(connection, userId);
            delete actualizado.token_version;
            return actualizado;
        });
    } catch (error) {
        const campo = campoDuplicado(error);
        if (campo === 'nombre de usuario') {
            throw new ErrorDeNegocio('No se ha podido guardar el usuario porque ya existe uno con el nombre «' + String(userData?.username ?? '') + '».', 409, 'USUARIO_DUPLICADO');
        }
        if (campo === 'correo') {
            throw new ErrorDeNegocio('No se ha podido guardar el usuario porque el correo «' + String(userData?.email ?? '') + '» ya está asociado a otra cuenta.', 409, 'CORREO_DUPLICADO');
        }
        throw error;
    }
};

/**
 * Cambiar la contraseña de un usuario
 * @param {number} userId - ID del usuario
 * @param {string} password - Nueva contraseña (ya hash)
 * @returns {Promise<number>} - Nueva versión de token
 */
export const changePassword = async (userId, password) => {
    return await enTransaccion(null, async (connection) => {
        const [resultado] = await connection.query('UPDATE users SET password = ?, token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [password, userId]);

        if (resultado.affectedRows === 0) {
            throw new ErrorDeNegocio('No se ha encontrado el usuario. Puede que otro administrador ya lo haya eliminado.', 404, 'USUARIO_NO_ENCONTRADO');
        }

        const [filas] = await connection.query('SELECT token_version FROM users WHERE id = ?', [userId]);
        return filas[0].token_version;
    });
};

/**
 * Revocar todas las sesiones de un usuario (S-04a, DC-62).
 * @param {number} userId - ID del usuario
 * @returns {Promise<number>} - Nueva versión de token
 */
export const revocarSesiones = async (userId) => {
    return await enTransaccion(null, async (connection) => {
        const [resultado] = await connection.query('UPDATE users SET token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [userId]);

        if (resultado.affectedRows === 0) {
            throw new ErrorDeNegocio('No se ha encontrado el usuario. Puede que otro administrador ya lo haya eliminado.', 404, 'USUARIO_NO_ENCONTRADO');
        }

        const [filas] = await connection.query('SELECT token_version FROM users WHERE id = ?', [userId]);
        return filas[0].token_version;
    });
};

/**
 * Eliminar usuarios
 * @param {Array<number>} userIds - IDs de los usuarios a eliminar
 * @returns {Promise<boolean>} - Resultado de la operación
 */
export const deleteUsers = async (userIds) => {
    let nombre = null;
    try {
        return await enTransaccion(null, async (connection) => {
            // F-48: el nombre solo se usa para el mensaje del borrado bloqueado por datos asociados
            const [filas] = await connection.query('SELECT id, username FROM users WHERE id IN (?) FOR UPDATE', [userIds]);
            nombre = filas.length === 1 ? filas[0].username : null;

            const [admins] = await connection.query("SELECT id FROM users WHERE rol = 'admin' FOR UPDATE");
            const ids = new Set(userIds.map(Number));
            const restantes = admins.filter((admin) => !ids.has(Number(admin.id)));
            if (admins.length > 0 && restantes.length === 0) {
                throw new ErrorDeNegocio('No se puede eliminar el último administrador.', 409, 'ULTIMO_ADMIN');
            }

            await connection.query('DELETE FROM users WHERE id IN (?)', [userIds]);
            return true;
        });
    } catch (error) {
        const codigo = codigoDeError(error);
        if (codigo === 'ER_ROW_IS_REFERENCED_2' || codigo === 'ER_ROW_IS_REFERENCED') {
            throw new ErrorDeNegocio(nombre ? 'No se puede eliminar al usuario «' + nombre + '» porque tiene datos asociados.' : 'No se puede eliminar el usuario porque tiene datos asociados.', 409, 'USUARIO_CON_DATOS');
        }
        throw error;
    }
};

/**
 * Guardar preferencias de estilo del usuario
 * @param {number} userId - ID del usuario
 * @param {Object} stylePrefs - Preferencias de estilo a guardar
 * @returns {Promise<boolean>} - Resultado de la operación
 */
export const saveStylePreferences = async (userId, stylePrefs) => {
    let connection;
    try {
        connection = await getConnection();
        // Comprobar si existe una entrada en users_style_preferences
        const [rows] = await connection.query('SELECT user_id FROM users_style_preferences WHERE user_id = ?', [userId]);

        // Convertir objeto de preferencias a formato JSON
        const prefsJSON = JSON.stringify(stylePrefs);

        if (rows.length > 0) {
            // Actualizar preferencias existentes
            await connection.query('UPDATE users_style_preferences SET preferences = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?', [prefsJSON, userId]);
        } else {
            // Crear nuevas preferencias
            await connection.query('INSERT INTO users_style_preferences (user_id, preferences) VALUES (?, ?)', [userId, prefsJSON]);
        }

        return true;
    } finally {
        if (connection) connection.release();
    }
};

/**
 * Obtener preferencias de estilo del usuario
 * @param {number} userId - ID del usuario
 * @returns {Promise<Object|null>} - Preferencias de estilo o null si no existen
 */
export const getStylePreferences = async (userId) => {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.query('SELECT preferences FROM users_style_preferences WHERE user_id = ?', [userId]);

        if (rows.length > 0) {
            // Comprobar si las preferencias ya son un objeto o necesitan ser parseadas
            const preferences = rows[0].preferences;

            if (preferences === null) {
                return null;
            }

            // Si ya es un objeto (MySQL devuelve JSON como objeto si la columna es de tipo JSON)
            if (typeof preferences === 'object') {
                return preferences;
            }

            // Si es una cadena, intentar parsearla
            try {
                return JSON.parse(preferences);
            } catch (parseError) {
                console.error('Error al parsear preferencias JSON:', parseError);
                return null;
            }
        }

        return null;
    } finally {
        if (connection) connection.release();
    }
};

// Función para obtener un usuario por su nombre de usuario
async function getUserByUsername(username) {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.execute('SELECT * FROM users WHERE username = ?', [username]);
        return rows.length > 0 ? rows[0] : null;
    } catch (error) {
        console.error('Error al buscar usuario por nombre de usuario:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

// Función para obtener un usuario por su email (para compatibilidad)
async function getUserByEmail(email) {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.execute('SELECT * FROM users WHERE email = ?', [email]);
        return rows.length > 0 ? rows[0] : null;
    } catch (error) {
        console.error('Error al buscar usuario por email:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

/** Colación de `users.username`: decide qué nombres son el mismo usuario. Una prueba la compara con la columna. */
export const COLACION_USUARIO = 'utf8mb4_spanish_ci';

/**
 * Resumen que coincide para dos nombres si, y solo si, la base los considera el mismo usuario (S-39, DC-63): iguala
 * mayúsculas, acentos y caracteres invisibles como ella. No busca el usuario, así que no revela si existe.
 */
export async function identidadDeUsuario(username) {
    let connection;
    try {
        connection = await getConnection();
        const [[{ peso }]] = await connection.execute(`SELECT HEX(WEIGHT_STRING(CONVERT(? USING utf8mb4) COLLATE ${COLACION_USUARIO})) AS peso`, [username]);
        // 0209 es el peso del espacio: al comparar, la base ignora los del final. En bucle: una expresión regular tardaría
        // segundos con un nombre lleno de espacios
        let fin = peso.length;
        while (fin > 0 && peso.slice(fin - 4, fin) === '0209') fin -= 4;
        return crypto.createHash('sha256').update(peso.slice(0, fin)).digest('hex');
    } finally {
        if (connection) connection.release();
    }
}

// F-59: hash bcrypt ficticio de coste 10, el mismo coste que la ruta de usuarios usa al crear
// o cambiar la contraseña (bcrypt.hash(..., 10)). Se compara también cuando el usuario no existe
// para que los dos caminos pasen por bcrypt y tarden lo mismo, y el tiempo de respuesta no revele
// qué nombres de usuario existen.
const HASH_FICTICIO = '$2b$10$mmSr/Ye5jTYyDJc1jqhnfOJjWvVcmyC6fBZ.4fcdt/Oh5gF90Rt5.';

// Función para verificar las credenciales del usuario
async function verifyCredentials(username, password) {
    try {
        const user = await getUserByUsername(username);

        // Se compara siempre con un hash de coste 10 (el real o el ficticio): el camino de
        // usuario inexistente y el de contraseña incorrecta cuestan lo mismo.
        const passwordMatch = await bcrypt.compare(password, user?.password ?? HASH_FICTICIO);

        if (!user || !passwordMatch) {
            return null; // Usuario no encontrado o contraseña incorrecta
        }

        // No devolvemos la contraseña en la respuesta
        const userWithoutPassword = { ...user };
        delete userWithoutPassword.password;
        return userWithoutPassword;
    } catch (error) {
        console.error('Error al verificar credenciales:', error);
        throw error;
    }
}

export { getUserByEmail, getUserByUsername, verifyCredentials };
