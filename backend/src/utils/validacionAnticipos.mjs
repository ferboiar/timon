/**
 * Validación y normalización de anticipos y pagos (F-69, F-72, F-76, DC-31, DC-91, DC-97).
 *
 * Los límites son los de las columnas (`0001_baseline.sql`):
 * - `anticipos.concepto` (`VARCHAR(30)`): obligatorio, tipo estricto (`400` a no texto), texto bien
 *   formado (`esTextoBienFormado`) y medido en puntos de código Unicode sobre el valor normalizado
 *   (DC-31: recorte y minúsculas).
 * - `anticipos.descripcion` y `anticipos_pagos.descripcion` (`VARCHAR(255)`): opcionales (`undefined` y
 *   `null` conservan la semántica de edición de cada operación), tipo estricto si se informan, texto
 *   bien formado y medido en puntos de código Unicode sin transformar.
 *
 * - Importes (`DECIMAL(10,2)`): hasta `IMPORTE_MAXIMO_ANTICIPO` y con dos decimales como máximo (DC-97).
 * - Fechas con `esFechaCalendarioISO`; `estado` y `tipo`, valores de su `ENUM` sin distinguir mayúsculas. Solo la
 *   sustitución exige `tipo` en minúsculas (DC-97).
 * - La lista de periodicidades se lee de la base: la comprueba `pushAdvance` con `validarPeriodicidadAnticipo`.
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';
import { leerEnteroPositivo } from './parametros.mjs';
import { esFechaCalendarioISO, validarDecimal } from './validacionFechaDecimal.mjs';
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';

export const LONGITUD_MAXIMA_CONCEPTO_ANTICIPO = 30;
export const LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO = 255;
export const LONGITUD_MAXIMA_DESCRIPCION_PAGO = 255;
export const IMPORTE_MAXIMO_ANTICIPO = 99999999.99;
export const ESTADOS_ANTICIPO = ['activo', 'pausado', 'cancelado', 'completado'];
export const TIPOS_PAGO = ['regular', 'extraordinario'];
export const ESTADOS_PAGO = ['pendiente', 'pagado', 'cancelado'];
const ID_MAXIMO = 2147483647; // INT de MariaDB: un id mayor no puede existir

/** Valida un importe; `mensaje` cubre ausencia, formato y signo. */
function validarImporte(valor, nombre, mensaje, { signo = 'noNegativo', obligatorio = true } = {}) {
    // validarDecimal recorta con trim(), que también quita el espacio duro: aquí solo se admiten espacios ASCII
    if (typeof valor === 'string' && /[^\t\n\r -~]/.test(valor)) throw new ErrorDeNegocio(mensaje, 400);
    validarDecimal(valor, {
        maximo: IMPORTE_MAXIMO_ANTICIPO,
        obligatorio,
        signo,
        mensajeInvalido: mensaje,
        mensajeSigno: mensaje,
        mensajeRango: nombre + ' supera el límite permitido.',
        mensajeDecimales: nombre + ' admite como máximo 2 decimales.'
    });
}

function validarFecha(valor, nombre) {
    if (!esFechaCalendarioISO(valor)) {
        throw new ErrorDeNegocio(nombre + ' debe ser una fecha válida con el formato AAAA-MM-DD', 400);
    }
}

function validarOpcion(valor, permitidas, mensaje) {
    if (typeof valor !== 'string' || !permitidas.includes(valor.toLowerCase())) throw new ErrorDeNegocio(mensaje, 400);
}

function validarCuentaAsociada(valor, campo, mensajeFalta, mensajeInexistente) {
    if (valor === undefined || valor === null || valor === '') throw new ErrorDeNegocio(mensajeFalta, 400);
    if (leerEnteroPositivo(valor, campo) > ID_MAXIMO) throw new ErrorDeNegocio(mensajeInexistente, 400);
}

/** Normaliza el concepto del anticipo como se persiste en BD (DC-31): recorte y minúsculas. */
export function normalizarConceptoAnticipo(concepto) {
    return normalizarTextoIdentificativo(concepto);
}

function validarTextosAnticipo({ concepto, descripcion }) {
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

function validarDescripcionPago(descripcion) {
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

/** Valida los campos de un anticipo en alta y edición, salvo la periodicidad; lanza ErrorDeNegocio 400. */
export function validarAnticipo({ concepto, descripcion, importe_original, pago_sugerido, fecha_inicio, fecha_fin_prevista, estado, cuenta_origen_id } = {}) {
    validarTextosAnticipo({ concepto, descripcion });
    validarImporte(importe_original, 'El importe del anticipo', 'El importe del anticipo debe ser un número mayor o igual que 0');
    validarImporte(pago_sugerido, 'El pago sugerido', 'El pago sugerido debe ser un número mayor o igual que 0', { obligatorio: false });
    validarFecha(fecha_inicio, 'La fecha de inicio');
    if (fecha_fin_prevista !== undefined && fecha_fin_prevista !== null) validarFecha(fecha_fin_prevista, 'La fecha fin prevista');
    if (estado !== undefined) validarOpcion(estado, ESTADOS_ANTICIPO, 'El estado del anticipo debe ser uno de: ' + ESTADOS_ANTICIPO.join(', ') + '.');
    validarCuentaAsociada(cuenta_origen_id, 'cuenta_origen_id', 'La cuenta de origen es obligatoria', 'La cuenta indicada no existe');
}

/** Comprueba la periodicidad (opcional) contra los valores del ENUM leídos de la base. */
export function validarPeriodicidadAnticipo(periodicidad, permitidas) {
    if (periodicidad === undefined || periodicidad === null) return;
    validarOpcion(periodicidad, permitidas, 'La periodicidad debe ser una de: ' + permitidas.join(', ') + '.');
}

/** Valida los campos de un pago en alta y edición; lanza ErrorDeNegocio 400. */
export function validarPago({ descripcion, importe, fecha, tipo, estado, cuenta_destino_id } = {}) {
    validarDescripcionPago(descripcion);
    validarImporte(importe, 'El importe del pago', 'El importe del pago debe ser un número mayor que 0', { signo: 'positivo' });
    validarFecha(fecha, 'La fecha del pago');
    validarOpcion(tipo, TIPOS_PAGO, 'El tipo del pago debe ser regular o extraordinario.');
    if (estado !== undefined) validarOpcion(estado, ESTADOS_PAGO, 'El estado del pago debe ser uno de: ' + ESTADOS_PAGO.join(', ') + '.');
    validarCuentaAsociada(cuenta_destino_id, 'cuenta_destino_id', 'La cuenta destino es obligatoria', 'La cuenta indicada no existe');
}

/** Valida los datos del pago nuevo de una sustitución (F-25, F-72); lanza ErrorDeNegocio 400. */
export function validarSustitucionPago({ descripcion, importe, fecha, tipo = 'regular', cuenta_destino_id } = {}) {
    validarDescripcionPago(descripcion);
    validarImporte(importe, 'El importe del pago nuevo', 'El importe del pago nuevo debe ser un número mayor que 0', { signo: 'positivo' });
    validarFecha(fecha, 'La fecha del pago nuevo');
    if (!TIPOS_PAGO.includes(tipo)) throw new ErrorDeNegocio('El tipo del pago nuevo debe ser regular o extraordinario', 400);
    // 0 cuenta como ausencia, igual que antes de F-76
    validarCuentaAsociada(cuenta_destino_id || null, 'cuenta_destino_id', 'La cuenta destino del pago nuevo es obligatoria', 'La cuenta destino indicada no existe');
}
