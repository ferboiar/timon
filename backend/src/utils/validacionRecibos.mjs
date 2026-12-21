/**
 * Validación y normalización de recibos (F-69, DC-31, DC-91).
 *
 * El límite es el de la columna `recibos.concepto` (`VARCHAR(30)`, `0001_baseline.sql`):
 * obligatorio, tipo estricto (`400` a no texto), texto bien formado (`esTextoBienFormado`)
 * y medido en puntos de código Unicode sobre el valor normalizado (DC-31: recorte y minúsculas).
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';

export const LONGITUD_MAXIMA_CONCEPTO_RECIBO = 30;

/** Normaliza el concepto del recibo como se persiste en BD (DC-31): recorte y minúsculas. */
export function normalizarConceptoRecibo(concepto) {
    return normalizarTextoIdentificativo(concepto);
}

/** Valida el concepto del recibo; lanza ErrorDeNegocio 400 con un mensaje claro. */
export function validarRecibo({ concepto } = {}) {
    if (concepto === undefined || concepto === null || (typeof concepto === 'string' && concepto.trim() === '')) {
        throw new ErrorDeNegocio('El concepto del recibo es obligatorio.', 400);
    }
    if (typeof concepto !== 'string') {
        throw new ErrorDeNegocio('El concepto del recibo debe ser texto.', 400);
    }
    if (!esTextoBienFormado(concepto)) {
        throw new ErrorDeNegocio('El concepto del recibo contiene caracteres no válidos.', 400);
    }
    const conceptoNormalizado = normalizarConceptoRecibo(concepto);
    if (longitudCaracteres(conceptoNormalizado) > LONGITUD_MAXIMA_CONCEPTO_RECIBO) {
        throw new ErrorDeNegocio('El concepto del recibo no puede superar los ' + LONGITUD_MAXIMA_CONCEPTO_RECIBO + ' caracteres.', 400);
    }
}
