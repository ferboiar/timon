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
