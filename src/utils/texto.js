/** Textos de los formularios: inicial en mayúscula y límites medidos como el servidor (U-31, U-32). */

/** Longitud en puntos de código Unicode, como la mide la base (DC-91): un emoji cuenta como uno. */
export function longitudCaracteres(texto) {
    return Array.from(texto ?? '').length;
}

/**
 * Pone la inicial en mayúscula (DC-31) solo si al guardarla en minúsculas vuelve a ser la misma: «ß» pasaría a «SS» y se
 * guardaría «ss» (U-32).
 */
export function capitalizar(texto) {
    const [inicial = ''] = texto ?? '';
    const mayuscula = inicial.toUpperCase();

    return mayuscula.toLowerCase() === inicial ? mayuscula + (texto ?? '').slice(inicial.length) : texto;
}

/** Aviso si `texto` supera `maximo` caracteres, o null. */
export function errorLongitud(campo, texto, maximo) {
    return longitudCaracteres(texto) > maximo ? `${campo} no puede superar los ${maximo} caracteres.` : null;
}

/** Igual, para nombres y conceptos: mide lo que se guarda, recortado y en minúsculas (DC-31, DC-91). */
export function errorIdentificativo(campo, texto, maximo) {
    return errorLongitud(campo, (texto ?? '').trim().toLowerCase(), maximo);
}

/** Aviso si `texto` no cabe en una columna `TEXT`, que mide bytes y no caracteres, o null (F-71). */
export function errorBytes(mensaje, texto) {
    return new TextEncoder().encode(texto ?? '').length > 65535 ? mensaje : null;
}
