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
 * - `sustituirPago.fecha` (F-72): fecha de calendario real `YYYY-MM-DD` que MariaDB guarda en `DATE`
 *   (`esFechaCalendarioISO`), antes de abrir la transacción.
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';

export const LONGITUD_MAXIMA_CONCEPTO_ANTICIPO = 30;
export const LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO = 255;
export const LONGITUD_MAXIMA_DESCRIPCION_PAGO = 255;

const PATRON_FECHA_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DIAS_POR_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Indica si `valor` es una fecha de calendario real `YYYY-MM-DD` que MariaDB puede guardar en una
 * columna `DATE` (F-72): años 0000 a 9999, meses 1 a 12 y días según el mes y el bisiesto gregoriano.
 *
 * No usa `Date.UTC` porque interpreta los años 0000-0099 como 1900-1999. El año 0000 se trata como
 * no bisiesto porque es lo que acepta MariaDB con el `sql_mode` medido (`0000-02-29` se rechaza),
 * no por una convención de calendario (ver F-78 y O-40).
 */
export function esFechaCalendarioISO(valor) {
    if (typeof valor !== 'string') return false;
    const coincidencia = PATRON_FECHA_ISO.exec(valor);
    if (!coincidencia) return false;
    const anio = Number(coincidencia[1]);
    const mes = Number(coincidencia[2]);
    const dia = Number(coincidencia[3]);
    if (mes < 1 || mes > 12 || dia < 1) return false;
    const bisiesto = anio !== 0 && ((anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0);
    const diaMaximo = mes === 2 ? (bisiesto ? 29 : 28) : DIAS_POR_MES[mes - 1];
    return dia <= diaMaximo;
}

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
