/**
 * Validación y normalización de anticipos y pagos (F-69, DC-31, DC-91).
 *
 * Los límites son los de las columnas (`0001_baseline.sql`):
 * - `anticipos.concepto` (`VARCHAR(30)`): obligatorio, tipo estricto (`400` a no texto), texto bien
 *   formado (`esTextoBienFormado`) y medido en puntos de código Unicode sobre el valor normalizado
 *   (DC-31: recorte y minúsculas).
 * - `anticipos.descripcion` y `anticipos_pagos.descripcion` (`VARCHAR(255)`): opcionales (`undefined` y
 *   `null` conservan la semántica de edición de cada operación), tipo estricto si se informan, texto
 *   bien formado y medido en puntos de código Unicode sin transformar.
 *
 * La fecha de `sustituirPago` (F-72) se valida con `esFechaCalendarioISO` de `validacionFechaDecimal.mjs`.
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';

export const LONGITUD_MAXIMA_CONCEPTO_ANTICIPO = 30;
export const LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO = 255;
export const LONGITUD_MAXIMA_DESCRIPCION_PAGO = 255;

/** Normaliza el concepto del anticipo como se persiste en BD (DC-31): recorte y minúsculas. */
export function normalizarConceptoAnticipo(concepto) {
    return normalizarTextoIdentificativo(concepto);
}

/** Valida concepto y descripción del anticipo; lanza ErrorDeNegocio 400 con un mensaje claro. */
export function validarAnticipo({ concepto, descripcion } = {}) {
    if (concepto === undefined || concepto === null || (typeof concepto === 'string' && concepto.trim() === '')) {
        throw new ErrorDeNegocio('El concepto del anticipo es obligatorio.', 400);
    }
    if (typeof concepto !== 'string') {
        throw new ErrorDeNegocio('El concepto del anticipo debe ser texto.', 400);
    }
    if (!esTextoBienFormado(concepto)) {
        throw new ErrorDeNegocio('El concepto del anticipo contiene caracteres no válidos.', 400);
    }
    const conceptoNormalizado = normalizarConceptoAnticipo(concepto);
    if (longitudCaracteres(conceptoNormalizado) > LONGITUD_MAXIMA_CONCEPTO_ANTICIPO) {
        throw new ErrorDeNegocio('El concepto del anticipo no puede superar los ' + LONGITUD_MAXIMA_CONCEPTO_ANTICIPO + ' caracteres.', 400);
    }

    if (descripcion === undefined || descripcion === null) return;
    if (typeof descripcion !== 'string') {
        throw new ErrorDeNegocio('La descripción del anticipo debe ser texto.', 400);
    }
    if (!esTextoBienFormado(descripcion)) {
        throw new ErrorDeNegocio('La descripción del anticipo contiene caracteres no válidos.', 400);
    }
    if (longitudCaracteres(descripcion) > LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO) {
        throw new ErrorDeNegocio('La descripción del anticipo no puede superar los ' + LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO + ' caracteres.', 400);
    }
}

/** Valida la descripción de un pago; lanza ErrorDeNegocio 400 con un mensaje claro. */
export function validarPago({ descripcion } = {}) {
    if (descripcion === undefined || descripcion === null) return;
    if (typeof descripcion !== 'string') {
        throw new ErrorDeNegocio('La descripción del pago debe ser texto.', 400);
    }
    if (!esTextoBienFormado(descripcion)) {
        throw new ErrorDeNegocio('La descripción del pago contiene caracteres no válidos.', 400);
    }
    if (longitudCaracteres(descripcion) > LONGITUD_MAXIMA_DESCRIPCION_PAGO) {
        throw new ErrorDeNegocio('La descripción del pago no puede superar los ' + LONGITUD_MAXIMA_DESCRIPCION_PAGO + ' caracteres.', 400);
    }
}
