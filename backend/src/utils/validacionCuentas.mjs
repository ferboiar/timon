/**
 * Validación y normalización de cuentas (F-06, F-69, DC-31, DC-91).
 *
 * Los límites son los de las columnas (`0001_baseline.sql`):
 * - `cuentas.nombre` (`VARCHAR(50)`): obligatorio, texto bien formado y medido en puntos de código
 *   Unicode sobre el valor normalizado (DC-31: recorte y minúsculas).
 * - `cuentas.iban` (`VARCHAR(34)`): opcional (`undefined`, `null`, vacío o solo espacios → `NULL`, F-06),
 *   tipo estricto si se informa (`400` a valores no texto), texto bien formado y medido en puntos de
 *   código Unicode sobre el valor recortado (conserva mayúsculas).
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';

export const LONGITUD_MAXIMA_NOMBRE_CUENTA = 50;
export const LONGITUD_MAXIMA_IBAN_CUENTA = 34;

/** Normaliza el nombre de cuenta como se persiste en BD (DC-31): recorte y minúsculas. */
export function normalizarNombreCuenta(nombre) {
    return normalizarTextoIdentificativo(nombre);
}

/** Normaliza el IBAN de cuenta (F-06): recorte local; vacío o solo espacios → null. */
export function normalizarIbanCuenta(iban) {
    if (iban === undefined || iban === null) return null;
    return typeof iban === 'string' ? (iban.trim() || null) : iban;
}

/** Valida nombre e IBAN de cuenta; lanza ErrorDeNegocio 400 con un mensaje claro. */
export function validarCuenta({ nombre, iban } = {}) {
    if (nombre === undefined || nombre === null || (typeof nombre === 'string' && nombre.trim() === '')) {
        throw new ErrorDeNegocio('El nombre de la cuenta es obligatorio.', 400);
    }
    if (typeof nombre !== 'string') {
        throw new ErrorDeNegocio('El nombre de la cuenta debe ser texto.', 400);
    }
    if (!esTextoBienFormado(nombre)) {
        throw new ErrorDeNegocio('El nombre de la cuenta contiene caracteres no válidos.', 400);
    }
    const nombreNormalizado = normalizarNombreCuenta(nombre);
    if (longitudCaracteres(nombreNormalizado) > LONGITUD_MAXIMA_NOMBRE_CUENTA) {
        throw new ErrorDeNegocio('El nombre de la cuenta no puede superar los ' + LONGITUD_MAXIMA_NOMBRE_CUENTA + ' caracteres.', 400);
    }

    if (iban === undefined || iban === null) return;
    if (typeof iban !== 'string') {
        throw new ErrorDeNegocio('El IBAN de la cuenta debe ser texto.', 400);
    }
    if (!esTextoBienFormado(iban)) {
        throw new ErrorDeNegocio('El IBAN de la cuenta contiene caracteres no válidos.', 400);
    }
    const ibanNormalizado = normalizarIbanCuenta(iban);
    if (ibanNormalizado !== null && longitudCaracteres(ibanNormalizado) > LONGITUD_MAXIMA_IBAN_CUENTA) {
        throw new ErrorDeNegocio('El IBAN de la cuenta no puede superar los ' + LONGITUD_MAXIMA_IBAN_CUENTA + ' caracteres.', 400);
    }
}
