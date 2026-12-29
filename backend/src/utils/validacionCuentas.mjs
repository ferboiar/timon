/**
 * Validación y normalización de cuentas (F-06, F-69, F-71, F-73, F-74, DC-31, DC-91).
 *
 * Los límites son los de las columnas (`0001_baseline.sql`):
 * - `cuentas.nombre` (`VARCHAR(50)`): obligatorio, texto bien formado y medido en puntos de código
 *   Unicode sobre el valor normalizado (DC-31: recorte y minúsculas).
 * - `cuentas.iban` (`VARCHAR(34)`): opcional (`undefined`, `null`, vacío o solo espacios → `NULL`, F-06),
 *   tipo estricto si se informa (`400` a valores no texto), texto bien formado y medido en puntos de
 *   código Unicode sobre el valor recortado (conserva mayúsculas).
 * - `cuentas.tipo` (`ENUM`): obligatorio y uno de `TIPOS_CUENTA` sin distinguir mayúsculas (F-74).
 * - `cuentas.saldo_actual` (`DECIMAL(12,2)`): opcional y admite `null`; número finito o cadena decimal
 *   estándar dentro de `±9999999999.99` y con dos decimales como máximo (`validarDecimal` de
 *   `validacionFechaDecimal.mjs`, O-40, F-83, DC-97).
 * - `cuentas.activa` (`TINYINT(1)`): `0` o `1` (o `'0'`/`'1'`); `null` no es válido.
 * - `cuentas.descripcion` (`TEXT`): opcional, texto estricto, bien formado y medido en bytes UTF-8 sin
 *   transformar (F-71).
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';
import { validarDecimal } from './validacionFechaDecimal.mjs';
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';

export const LONGITUD_MAXIMA_NOMBRE_CUENTA = 50;
export const LONGITUD_MAXIMA_IBAN_CUENTA = 34;
export const IMPORTE_MAXIMO_CUENTA = 9999999999.99;
export const BYTES_MAXIMOS_DESCRIPCION_CUENTA = 65535;
export const TIPOS_CUENTA = ['corriente', 'ahorro', 'inversión', 'conjunta', 'efectivo', 'tja crédito', 'otros'];
/** Mismo texto que la pantalla (`src/utils/importeFormato.js`, DC-93, DC-97). */
const MENSAJE_DECIMALES = 'El importe admite como máximo 2 decimales.';

/** Normaliza el nombre de cuenta como se persiste en BD (DC-31): recorte y minúsculas. */
export function normalizarNombreCuenta(nombre) {
    return normalizarTextoIdentificativo(nombre);
}

/** Normaliza el IBAN de cuenta (F-06): recorte local; vacío o solo espacios → null. */
export function normalizarIbanCuenta(iban) {
    if (iban === undefined || iban === null) return null;
    return typeof iban === 'string' ? (iban.trim() || null) : iban;
}

function validarTipo(tipo) {
    if (tipo === undefined || tipo === null || tipo === '') {
        throw new ErrorDeNegocio('El tipo de la cuenta es obligatorio.', 400);
    }
    if (typeof tipo !== 'string') {
        throw new ErrorDeNegocio('El tipo de la cuenta debe ser texto.', 400);
    }
    if (!TIPOS_CUENTA.includes(tipo.toLowerCase())) {
        throw new ErrorDeNegocio('El tipo de la cuenta debe ser uno de: ' + TIPOS_CUENTA.join(', ') + '.', 400);
    }
}

function validarActiva(activa) {
    if (activa === undefined) return;
    if (activa === 0 || activa === 1 || activa === '0' || activa === '1') return;
    throw new ErrorDeNegocio('El campo activa debe ser 0 o 1.', 400);
}

function validarDescripcionCuenta(descripcion) {
    if (descripcion === undefined || descripcion === null) return;
    if (typeof descripcion !== 'string') {
        throw new ErrorDeNegocio('La descripción de la cuenta debe ser texto.', 400);
    }
    if (!esTextoBienFormado(descripcion)) {
        throw new ErrorDeNegocio('La descripción de la cuenta contiene caracteres no válidos.', 400);
    }
    if (Buffer.byteLength(descripcion) > BYTES_MAXIMOS_DESCRIPCION_CUENTA) {
        throw new ErrorDeNegocio('La descripción de la cuenta es demasiado larga.', 400);
    }
}

/** Valida todos los campos de una cuenta en alta y edición; lanza ErrorDeNegocio 400. */
export function validarCuenta({ nombre, iban, tipo, saldo_actual, activa, descripcion } = {}) {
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

    if (iban !== undefined && iban !== null) {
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

    validarTipo(tipo);
    validarDecimal(saldo_actual, {
        maximo: IMPORTE_MAXIMO_CUENTA,
        mensajeInvalido: 'El saldo actual no es válido',
        mensajeRango: 'El saldo actual supera el límite permitido.',
        mensajeDecimales: MENSAJE_DECIMALES
    });
    validarActiva(activa);
    validarDescripcionCuenta(descripcion);
}
