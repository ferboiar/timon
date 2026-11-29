/**
 * Guarda de réplica de las pruebas que escriben sobre la base de datos (S-27).
 * ============================================================================
 *
 * Vive aquí, y no en `fixtures.mjs`, a propósito: no importa Playwright, así que la suite E2E y
 * la prueba del backend (`backend/test/basePruebasE2E.test.mjs`) comparten la misma función.
 *
 * Regla 30-tests: una prueba destructiva solo se ejecuta contra bases cuyo nombre termina en
 * `_test`. El nombre se lee de la configuración de la aplicación, no de una variable de entorno:
 * `E2E_DB_CONFIG` puede apuntar a cualquier base y por sí solo no demuestra nada.
 */

/**
 * ¿Es `nombre` una base de pruebas?
 *
 * Solo una cadena que, sin espacios alrededor y sin distinguir mayúsculas, termina en `_test`.
 * `conta_hogar` se rechaza explícitamente aunque la regla del sufijo ya lo cubra: es la base con
 * datos reales y la guarda no debe depender de una sola comprobación.
 *
 * @param {unknown} nombre Nombre de la base tal y como lo da la pantalla o la API.
 * @returns {boolean} `true` solo si se puede escribir sin riesgo sobre esa base.
 */
export function baseEsDePrueba(nombre) {
    if (typeof nombre !== 'string') return false;

    const limpio = nombre.trim().toLowerCase();

    return limpio !== '' && limpio !== 'conta_hogar' && limpio.endsWith('_test');
}

/**
 * Base de la respuesta de `GET /api/db-config`.
 *
 * La ruta devuelve `{ config, backupExists }` (`routes/conexionDB.mjs` sobre `getDbConfig()` de
 * `db_utilsConn.mjs`), así que la base viaja en `config.DB_DATABASE`; la forma plana no se admite
 * para no leer un campo que la ruta no devuelve. Devuelve `''` si no hay base legible.
 *
 * @param {unknown} datos Cuerpo JSON de la respuesta.
 * @returns {string} Nombre de la base configurada, sin espacios alrededor.
 */
export function baseDeConfiguracion(datos) {
    const config = datos?.config;
    const nombre = config && typeof config === 'object' ? config.DB_DATABASE : '';

    return typeof nombre === 'string' ? nombre.trim() : '';
}
