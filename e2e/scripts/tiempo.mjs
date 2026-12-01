/**
 * Duración de los scripts propios (F1): `conTiempo` mide, imprime en un `finally` y deja pasar el
 * error, así la duración sale también cuando el comando falla.
 */

/** Milisegundos como «12,3 s», en formato español. */
export function segundos(milisegundos) {
    return (milisegundos / 1000).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' s';
}

/**
 * Ejecuta `fn` e imprime `[tiempo] <nombre>: N s` al terminar, con éxito o con error.
 *
 * @template T
 * @param {string} nombre Etiqueta de la fase medida.
 * @param {() => T | Promise<T>} fn Trabajo que se mide.
 * @returns {Promise<T>} Lo que devuelva `fn`.
 */
export async function conTiempo(nombre, fn) {
    const inicio = performance.now();

    try {
        return await fn();
    } finally {
        console.log(`[tiempo] ${nombre}: ${segundos(performance.now() - inicio)}`);
    }
}
