/**
 * Primitivas compartidas de validación de fecha y decimal (O-40, F-78, DC-96).
 *
 * Cada dominio aporta su máximo y sus mensajes; aquí solo vive la regla.
 *
 * - Más de dos decimales solo se rechazan si el dominio pasa `mensajeDecimales` (DC-97); sin él se aceptan y
 *   MariaDB redondea al guardar. `signo: 'positivo'` sin `mensajeDecimales` acepta `0.001`, que se guardaría
 *   como `0.00`.
 * - Alrededor de un importe en texto solo se admiten espacio, tabulador, salto de línea y retorno de carro
 *   (F-84). No se usa `trim()`, que quita también espacios que MariaDB no admite, como `U+00A0`.
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';

/** Primer año del rango que MariaDB documenta para `DATE` (1000-01-01 a 9999-12-31, DC-96). */
const ANIO_MINIMO = 1000;
const PATRON_FECHA_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DIAS_POR_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const PATRON_DECIMAL = /^[ \t\n\r]*[+-]?(?:\d+(?:\.\d+)?|\.\d+)[ \t\n\r]*$/;

/** Indica si `valor` es una fecha de calendario real `YYYY-MM-DD` entre 1000-01-01 y 9999-12-31. */
export function esFechaCalendarioISO(valor) {
    if (typeof valor !== 'string') return false;
    const coincidencia = PATRON_FECHA_ISO.exec(valor);
    if (!coincidencia) return false;
    const anio = Number(coincidencia[1]);
    const mes = Number(coincidencia[2]);
    const dia = Number(coincidencia[3]);
    if (anio < ANIO_MINIMO || mes < 1 || mes > 12 || dia < 1) return false;
    const bisiesto = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
    const diaMaximo = mes === 2 && bisiesto ? 29 : DIAS_POR_MES[mes - 1];
    return dia <= diaMaximo;
}

/**
 * Valida un número finito o una cadena decimal estándar; lanza `ErrorDeNegocio` 400.
 * El orden decide qué mensaje se ve: ausencia, formato, finitud, rango, signo y decimales.
 *
 * @param {unknown} valor Valor recibido; `undefined` y `null` cuentan como ausencia.
 * @param {object} opciones
 * @param {number} opciones.maximo Valor absoluto máximo, incluido (el de la columna).
 * @param {boolean} [opciones.obligatorio] Si es `true`, la ausencia se rechaza con `mensajeInvalido`.
 * @param {'libre'|'noNegativo'|'positivo'} [opciones.signo] `noNegativo` exige `>= 0` y `positivo`, `> 0`.
 * @param {string} opciones.mensajeInvalido
 * @param {string} opciones.mensajeRango
 * @param {string} [opciones.mensajeSigno] Necesario si `signo` no es `libre`.
 * @param {string} [opciones.mensajeDecimales] Si se indica, rechaza más de dos decimales (`12.340` se acepta).
 */
export function validarDecimal(valor, { maximo, obligatorio = false, signo = 'libre', mensajeInvalido, mensajeRango, mensajeSigno, mensajeDecimales }) {
    if (valor === undefined || valor === null) {
        if (obligatorio) throw new ErrorDeNegocio(mensajeInvalido, 400);
        return;
    }
    let numero;
    if (typeof valor === 'number') {
        numero = valor;
    } else if (typeof valor === 'string') {
        if (!PATRON_DECIMAL.test(valor)) throw new ErrorDeNegocio(mensajeInvalido, 400);
        numero = Number(valor);
    } else {
        throw new ErrorDeNegocio(mensajeInvalido, 400);
    }
    if (!Number.isFinite(numero)) throw new ErrorDeNegocio(mensajeInvalido, 400);
    if (Math.abs(numero) > maximo) throw new ErrorDeNegocio(mensajeRango, 400);
    if ((signo === 'noNegativo' && numero < 0) || (signo === 'positivo' && numero <= 0)) {
        throw new ErrorDeNegocio(mensajeSigno, 400);
    }
    if (mensajeDecimales && Math.round(numero * 100) / 100 !== numero) throw new ErrorDeNegocio(mensajeDecimales, 400);
}
