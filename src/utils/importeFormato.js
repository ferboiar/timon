/**
 * Gramática pura, validación y formato de importes monetarios en euros (`es-ES`, DC-93).
 *
 * El formato canónico en la API es número decimal con punto y como máximo 2 decimales
 * (o cadena `DECIMAL` devuelta por MariaDB). La coma `,` y los puntos de miles `.`
 * pertenecen solo a la interfaz de usuario.
 */

export const MENSAJE_PUNTO_DECIMAL = 'Has usado punto (.) con 1 o 2 dígitos detrás. Usa la coma (,) para decimales (p. ej. 25,50); los puntos de miles se añaden solos.';
export const MENSAJE_MAS_DE_DOS_DECIMALES = 'El importe admite como máximo 2 decimales.';
export const MENSAJE_FORMATO_IMPORTE = 'Introduce un importe válido (p. ej. 1.234,56 o 25,50).';

const FORMATEADOR_EUR = new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    useGrouping: 'always',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
});

const RE_ENTERO_SIN_MILES = /^(\d+)(?:,(\d{0,2}))?$/;
const RE_ENTERO_CON_MILES = /^([1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d{0,2}))?$/;
const RE_ENTERO_PUNTO_FINAL = /^(\d+)\.$/;
const RE_SOLO_DECIMAL = /^,(\d{1,2})$/;
const RE_PUNTO_DECIMAL = /^\d*\.\d{1,2}$/;
const RE_MAS_DE_DOS_DECIMALES = /^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)?,\d{3,}$/;

function normalizarCero(numero) {
    return Object.is(numero, -0) || numero === 0 ? 0 : numero;
}

/**
 * Interpreta una entrada (texto de usuario, cadena DECIMAL o número) según la gramática es-ES (D6).
 *
 * Devuelve `{ ok: true, valor }` (con `valor` `Number` o `null` si está vacío) o
 * `{ ok: false, codigo: 'punto_decimal' | 'mas_de_dos_decimales' | 'formato', mensaje }`.
 */
export function interpretarImporte(entrada) {
    if (entrada === null || entrada === undefined) {
        return { ok: true, valor: null };
    }
    if (typeof entrada === 'number') {
        if (!Number.isFinite(entrada)) {
            return { ok: false, codigo: 'formato', mensaje: MENSAJE_FORMATO_IMPORTE };
        }
        return { ok: true, valor: normalizarCero(entrada) };
    }
    if (typeof entrada !== 'string') {
        return { ok: false, codigo: 'formato', mensaje: MENSAJE_FORMATO_IMPORTE };
    }

    let texto = entrada.replace(/\u00A0/g, ' ').trim();
    if (texto === '') {
        return { ok: true, valor: null };
    }

    if (texto.endsWith('€')) {
        texto = texto.slice(0, -1).trim();
        if (texto === '') {
            return { ok: false, codigo: 'formato', mensaje: MENSAJE_FORMATO_IMPORTE };
        }
    }

    const negativo = texto.startsWith('-');
    if (negativo) {
        texto = texto.slice(1).trim();
        if (texto === '') {
            return { ok: false, codigo: 'formato', mensaje: MENSAJE_FORMATO_IMPORTE };
        }
    }

    let entero = null;
    let decimales = '';

    let coincidencia = RE_ENTERO_SIN_MILES.exec(texto) || RE_ENTERO_CON_MILES.exec(texto);
    if (coincidencia) {
        entero = coincidencia[1].replaceAll('.', '');
        decimales = coincidencia[2] ?? '';
    } else if ((coincidencia = RE_ENTERO_PUNTO_FINAL.exec(texto))) {
        entero = coincidencia[1];
    } else if ((coincidencia = RE_SOLO_DECIMAL.exec(texto))) {
        entero = '0';
        decimales = coincidencia[1];
    } else if (RE_PUNTO_DECIMAL.test(texto)) {
        return { ok: false, codigo: 'punto_decimal', mensaje: MENSAJE_PUNTO_DECIMAL };
    } else if (RE_MAS_DE_DOS_DECIMALES.test(texto)) {
        return { ok: false, codigo: 'mas_de_dos_decimales', mensaje: MENSAJE_MAS_DE_DOS_DECIMALES };
    } else {
        return { ok: false, codigo: 'formato', mensaje: MENSAJE_FORMATO_IMPORTE };
    }

    const canonico = `${negativo ? '-' : ''}${entero}${decimales ? `.${decimales}` : ''}`;
    const numero = Number(canonico);
    if (!Number.isFinite(numero)) {
        return { ok: false, codigo: 'formato', mensaje: MENSAJE_FORMATO_IMPORTE };
    }

    return { ok: true, valor: normalizarCero(numero) };
}

/**
 * Valida una entrada frente a la gramática y, si existen, los límites `min` y `max` sin recortar (D-L).
 */
export function validarImporte(entrada, { min = null, max = null, mensajeRango = null, mensajeMinimo = null } = {}) {
    const interpretado = interpretarImporte(entrada);
    if (!interpretado.ok) return interpretado;

    const valor = interpretado.valor;
    if (valor === null) return interpretado;

    if (min !== null && valor < min) {
        if (min === 0) {
            return { ok: false, codigo: 'rango', mensaje: mensajeMinimo || 'El importe no puede ser negativo.' };
        }
        return {
            ok: false,
            codigo: 'rango',
            mensaje: mensajeRango || `El importe debe ser mayor o igual que ${formatearImporte(min)}.`
        };
    }

    if (max !== null && valor > max) {
        const msg = min !== null ? `El importe debe estar entre ${formatearImporte(min)} y ${formatearImporte(max)}.` : `El importe debe ser menor o igual que ${formatearImporte(max)}.`;
        return {
            ok: false,
            codigo: 'rango',
            mensaje: mensajeRango || msg
        };
    }

    return interpretado;
}

function convertirNumero(valor) {
    if (valor === null || valor === undefined || valor === '') return null;
    const numero = typeof valor === 'number' ? valor : Number(String(valor).trim());
    return Number.isFinite(numero) ? normalizarCero(numero) : null;
}

/** Formatea un número o cadena DECIMAL canónica como moneda `es-ES` (`1.234,56 €`), o `''` si es nulo. */
export function formatearImporte(valor) {
    const numero = convertirNumero(valor);
    if (numero === null) return '';
    return FORMATEADOR_EUR.format(numero);
}

/** Formatea un número o cadena DECIMAL canónica para edición directa sin `€` ni puntos de miles (`1234,56`). */
export function formatearImporteEditable(valor) {
    const numero = convertirNumero(valor);
    if (numero === null) return '';
    return numero.toFixed(2).replace('.', ',');
}
