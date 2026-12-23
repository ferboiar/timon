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
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';

export const LONGITUD_MAXIMA_CONCEPTO_AHORRO = 30;
export const LONGITUD_MAXIMA_DESCRIPCION_AHORRO = 255;
export const IMPORTE_MAXIMO_AHORRO = 99999999.99;
export const TIPOS_MOVIMIENTO_AHORRO = ['regular', 'extraordinario'];
export const MENSAJE_SALDO_DESBORDADO = 'La operación hace que el saldo ahorrado supere el límite permitido.';

const PATRON_DECIMAL = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const PATRON_FECHA_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function esFechaCalendarioISO(valor) {
    if (typeof valor !== 'string') return false;
    const coincidencia = PATRON_FECHA_ISO.exec(valor);
    if (!coincidencia) return false;
    const anio = Number(coincidencia[1]);
    const mes = Number(coincidencia[2]);
    const dia = Number(coincidencia[3]);
    if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
    const fecha = new Date(Date.UTC(anio, mes - 1, dia));
    return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

function validarDecimal10_2(valor, { obligatorio, mensajeInvalido, mensajeRango, permitirNegativo = true, mensajeNegativo }) {
    if (valor === undefined || valor === null) {
        if (obligatorio) throw new ErrorDeNegocio(mensajeInvalido, 400);
        return;
    }
    let numero;
    if (typeof valor === 'number') {
        numero = valor;
    } else if (typeof valor === 'string') {
        const texto = valor.trim();
        if (!PATRON_DECIMAL.test(texto)) throw new ErrorDeNegocio(mensajeInvalido, 400);
        numero = Number(texto);
    } else {
        throw new ErrorDeNegocio(mensajeInvalido, 400);
    }
    if (!Number.isFinite(numero)) throw new ErrorDeNegocio(mensajeInvalido, 400);
    if (Math.abs(numero) > IMPORTE_MAXIMO_AHORRO) throw new ErrorDeNegocio(mensajeRango, 400);
    if (!permitirNegativo && numero < 0) throw new ErrorDeNegocio(mensajeNegativo, 400);
}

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
    validarDecimal10_2(ahorrado, {
        obligatorio: false,
        mensajeInvalido: 'El importe ahorrado no es válido',
        mensajeRango: 'El importe ahorrado supera el límite permitido.'
    });
    if (fecha_objetivo !== undefined && fecha_objetivo !== null && !esFechaCalendarioISO(fecha_objetivo)) {
        throw new ErrorDeNegocio('La fecha objetivo debe ser una fecha válida (YYYY-MM-DD).', 400);
    }
    validarPeriodicidad(periodicidad);
    validarDecimal10_2(importe_periodico, {
        obligatorio: false,
        mensajeInvalido: 'El ahorro sugerido no es válido.',
        mensajeRango: 'El ahorro sugerido supera el límite permitido.',
        permitirNegativo: false,
        mensajeNegativo: 'El ahorro sugerido no puede ser negativo.'
    });
    validarActivo(activo);
}

/** Valida los campos de un movimiento de ahorro en alta y edición; lanza ErrorDeNegocio 400. */
export function validarMovimientoAhorro({ importe, fecha, tipo, descripcion } = {}) {
    if (!fecha || !tipo) {
        throw new ErrorDeNegocio('Faltan campos obligatorios: fecha y tipo', 400);
    }
    validarDecimal10_2(importe, {
        obligatorio: true,
        mensajeInvalido: 'El importe del movimiento no es válido',
        mensajeRango: 'El importe del movimiento supera el límite permitido.'
    });
    if (!esFechaCalendarioISO(fecha)) {
        throw new ErrorDeNegocio('La fecha del movimiento debe ser una fecha válida (YYYY-MM-DD).', 400);
    }
    if (typeof tipo !== 'string' || !TIPOS_MOVIMIENTO_AHORRO.includes(tipo.toLowerCase())) {
        throw new ErrorDeNegocio('El tipo de movimiento debe ser regular o extraordinario.', 400);
    }
    validarDescripcion(descripcion);
}
