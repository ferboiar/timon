/**
 * Validación de ahorros y movimientos (F-66, F-69, O-44, DC-91, U-30).
 *
 * Los límites proceden del esquema vigente (`0001_baseline.sql`):
 * - `ahorros.concepto`: VARCHAR(30) NOT NULL
 * - `ahorros.descripcion` y `ahorros_movimientos.descripcion`: VARCHAR(255)
 * - `ahorrado`, `importe_periodico` e `importe`: DECIMAL(10,2)
 * - `ahorros_movimientos.tipo`: ENUM('regular', 'extraordinario')
 *
 * Las longitudes se miden en puntos de código Unicode con `longitudCaracteres` de
 * `validacionTexto.mjs`, equivalente a `CHAR_LENGTH()` en MariaDB `utf8mb4`. La longitud de
 * `ahorros.concepto` se mide sobre el valor ya normalizado (`normalizarConceptoAhorro`:
 * recorte y minúsculas, DC-31 / F-68) compartido con la capa de persistencia. Los sustitutos
 * UTF-16 sueltos se rechazan con `esTextoBienFormado` (DC-91): `mysql2`/MariaDB los
 * convertirían en `U+FFFD` y se persistiría otro texto.
 *
 * Las fechas y los importes usan las primitivas de `validacionFechaDecimal.mjs` (O-40, DC-96). Más de dos
 * decimales se rechazan (F-83, DC-97).
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';
import { esFechaCalendarioISO, validarDecimal } from './validacionFechaDecimal.mjs';
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';

export const LONGITUD_MAXIMA_CONCEPTO_AHORRO = 30;
export const LONGITUD_MAXIMA_DESCRIPCION_AHORRO = 255;
export const IMPORTE_MAXIMO_AHORRO = 99999999.99;
export const TIPOS_MOVIMIENTO_AHORRO = ['regular', 'extraordinario'];
export const MENSAJE_SALDO_DESBORDADO = 'La operación hace que el saldo ahorrado supere el límite permitido.';
/** Mismo texto que la pantalla (`src/utils/importeFormato.js`, DC-93, DC-97). */
const MENSAJE_DECIMALES = 'El importe admite como máximo 2 decimales.';

function validarDescripcion(descripcion) {
    if (descripcion === undefined || descripcion === null) return;
    if (typeof descripcion !== 'string') {
        throw new ErrorDeNegocio('La descripción debe ser texto.', 400);
    }
    if (!esTextoBienFormado(descripcion)) {
        throw new ErrorDeNegocio('La descripción contiene caracteres no válidos.', 400);
    }
    if (longitudCaracteres(descripcion) > LONGITUD_MAXIMA_DESCRIPCION_AHORRO) {
        throw new ErrorDeNegocio('La descripción no puede superar los ' + LONGITUD_MAXIMA_DESCRIPCION_AHORRO + ' caracteres.', 400);
    }
}

/** Normaliza el concepto del ahorro como se persiste en BD (DC-31): recorte y minúsculas. */
export function normalizarConceptoAhorro(concepto) {
    return normalizarTextoIdentificativo(concepto);
}

function validarConcepto(concepto) {
    if (concepto === undefined || concepto === null || (typeof concepto === 'string' && concepto.trim() === '')) {
        throw new ErrorDeNegocio('El concepto del ahorro es obligatorio.', 400);
    }
    if (typeof concepto !== 'string') {
        throw new ErrorDeNegocio('El concepto del ahorro debe ser texto.', 400);
    }
    if (!esTextoBienFormado(concepto)) {
        throw new ErrorDeNegocio('El concepto del ahorro contiene caracteres no válidos.', 400);
    }
    const normalizado = normalizarConceptoAhorro(concepto);
    if (longitudCaracteres(normalizado) > LONGITUD_MAXIMA_CONCEPTO_AHORRO) {
        throw new ErrorDeNegocio('El concepto del ahorro no puede superar los ' + LONGITUD_MAXIMA_CONCEPTO_AHORRO + ' caracteres.', 400);
    }
}

function validarActivo(activo) {
    if (activo === undefined) return;
    if (activo === 0 || activo === 1 || activo === '0' || activo === '1') return;
    throw new ErrorDeNegocio('El campo activo debe ser 0 o 1.', 400);
}

/** Comprueba que la periodicidad (si llega) es un texto no vacío perteneciente al ENUM vigente (sin distinguir mayúsculas). */
export function validarPeriodicidad(periodicidad, permitidas = null) {
    if (periodicidad === undefined || periodicidad === null) return;
    if (typeof periodicidad !== 'string' || periodicidad.trim() === '') {
        throw new ErrorDeNegocio('La periodicidad no es válida.', 400);
    }
    if (Array.isArray(permitidas)) {
        const normalizadas = permitidas.map((valor) => String(valor).toLowerCase());
        if (!normalizadas.includes(periodicidad.toLowerCase())) {
            throw new ErrorDeNegocio(`La periodicidad debe ser una de: ${permitidas.join(', ')}.`, 400);
        }
    }
}

/** Valida los campos de un ahorro en alta y edición; lanza ErrorDeNegocio 400. */
export function validarAhorro({ concepto, descripcion, ahorrado, fecha_objetivo, periodicidad, importe_periodico, activo } = {}) {
    validarConcepto(concepto);
    validarDescripcion(descripcion);
    validarDecimal(ahorrado, {
        maximo: IMPORTE_MAXIMO_AHORRO,
        mensajeInvalido: 'El importe ahorrado no es válido',
        mensajeRango: 'El importe ahorrado supera el límite permitido.',
        mensajeDecimales: MENSAJE_DECIMALES
    });
    if (fecha_objetivo !== undefined && fecha_objetivo !== null && !esFechaCalendarioISO(fecha_objetivo)) {
        throw new ErrorDeNegocio('La fecha objetivo debe ser una fecha válida (YYYY-MM-DD).', 400);
    }
    validarPeriodicidad(periodicidad);
    validarDecimal(importe_periodico, {
        maximo: IMPORTE_MAXIMO_AHORRO,
        signo: 'noNegativo',
        mensajeInvalido: 'El ahorro sugerido no es válido.',
        mensajeRango: 'El ahorro sugerido supera el límite permitido.',
        mensajeSigno: 'El ahorro sugerido no puede ser negativo.',
        mensajeDecimales: MENSAJE_DECIMALES
    });
    validarActivo(activo);
}

/** Valida los campos de un movimiento de ahorro en alta y edición; lanza ErrorDeNegocio 400. */
export function validarMovimientoAhorro({ importe, fecha, tipo, descripcion } = {}) {
    if (!fecha || !tipo) {
        throw new ErrorDeNegocio('Faltan campos obligatorios: fecha y tipo', 400);
    }
    validarDecimal(importe, {
        maximo: IMPORTE_MAXIMO_AHORRO,
        obligatorio: true,
        mensajeInvalido: 'El importe del movimiento no es válido',
        mensajeRango: 'El importe del movimiento supera el límite permitido.',
        mensajeDecimales: MENSAJE_DECIMALES
    });
    if (!esFechaCalendarioISO(fecha)) {
        throw new ErrorDeNegocio('La fecha del movimiento debe ser una fecha válida (YYYY-MM-DD).', 400);
    }
    if (typeof tipo !== 'string' || !TIPOS_MOVIMIENTO_AHORRO.includes(tipo.toLowerCase())) {
        throw new ErrorDeNegocio('El tipo de movimiento debe ser regular o extraordinario.', 400);
    }
    validarDescripcion(descripcion);
}
