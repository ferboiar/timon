/**
 * Validación y normalización de recibos y sus cargos (F-69, F-71, F-75, DC-31, DC-91, DC-97).
 *
 * Los límites son los de las columnas (`0001_baseline.sql` y `0002_recibos_por_anio.sql`):
 * - `recibos.concepto` (`VARCHAR(30)`): obligatorio, tipo estricto (`400` a no texto), texto bien formado
 *   (`esTextoBienFormado`) y medido en puntos de código Unicode sobre el valor normalizado (DC-31).
 * - `recibos.importe` y `fechas_cargo.importe` (`DECIMAL(10,2)`): hasta `IMPORTE_MAXIMO_RECIBO` y dos decimales. El del
 *   recibo es mayor que 0; el del cargo admite 0, y omitido, `null` o `''` conserva lo que diga DC-15.
 * - `fechas_cargo.comentario` (`TEXT`): opcional, texto bien formado y medido en bytes UTF-8 sin transformar.
 * - Fechas con `esFechaCalendarioISO`.
 *
 * Solo se valida lo que la operación usa. En automático los cargos los genera el servidor: de `cargo` solo cuenta el
 * `activo` del primero. En un alta no se usa `cargo[].id`. Un cargo sin fecha ni `id` no se guarda.
 * Periodicidad, categoría y estado se contrastan con la base en `pushRecibo`.
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';
import { leerEnteroPositivo } from './parametros.mjs';
import { esFechaCalendarioISO, validarDecimal } from './validacionFechaDecimal.mjs';
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';

export const LONGITUD_MAXIMA_CONCEPTO_RECIBO = 30;
export const IMPORTE_MAXIMO_RECIBO = 99999999.99;
export const BYTES_MAXIMOS_COMENTARIO_CARGO = 65535;
export const ESTADOS_CARGO = ['pendiente', 'cargado', 'rechazado']; // Los del ENUM de `fechas_cargo.estado` (DC-01)
const FALTA_FECHA = 'Indica al menos una fecha de cargo.';
const ID_MAXIMO = 2147483647; // INT de MariaDB: un id mayor no puede existir

/** Normaliza el concepto del recibo como se persiste en BD (DC-31): recorte y minúsculas. */
export function normalizarConceptoRecibo(concepto) {
    return normalizarTextoIdentificativo(concepto);
}

/** Fechas informadas de los cargos, en el orden de la lista; `1970-01-01` marca una fecha vacía. */
export function fechasInformadas(cargo) {
    return cargo.map((c) => c.fecha).filter((f) => f && f !== '1970-01-01');
}

function validarConcepto(concepto) {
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

function validarImporte(valor, nombre, signo, mensaje) {
    validarDecimal(valor, {
        maximo: IMPORTE_MAXIMO_RECIBO,
        signo,
        mensajeInvalido: mensaje,
        mensajeSigno: mensaje,
        mensajeRango: nombre + ' supera el límite permitido.',
        mensajeDecimales: nombre + ' admite como máximo 2 decimales.'
    });
}

function validarFecha(valor, nombre) {
    if (!esFechaCalendarioISO(valor)) {
        throw new ErrorDeNegocio(nombre + ' debe ser una fecha válida con el formato AAAA-MM-DD.', 400);
    }
}

function validarActivo(activo) {
    if (activo === undefined || activo === null || typeof activo === 'boolean' || activo === 0 || activo === 1) return;
    throw new ErrorDeNegocio('El campo activo del cargo debe ser 0 o 1.', 400);
}

function validarComentario(comentario) {
    if (comentario === undefined || comentario === null) return;
    if (typeof comentario !== 'string') {
        throw new ErrorDeNegocio('El comentario del cargo debe ser texto.', 400);
    }
    if (!esTextoBienFormado(comentario)) {
        throw new ErrorDeNegocio('El comentario del cargo contiene caracteres no válidos.', 400);
    }
    if (Buffer.byteLength(comentario) > BYTES_MAXIMOS_COMENTARIO_CARGO) {
        throw new ErrorDeNegocio('El comentario del cargo es demasiado largo.', 400);
    }
}

function validarCargos(cargo, esEdicion) {
    if (!Array.isArray(cargo)) throw new ErrorDeNegocio('El campo cargo debe ser un array.', 400);

    cargo.forEach((c, i) => {
        if (c === null || typeof c !== 'object' || Array.isArray(c)) {
            throw new ErrorDeNegocio('Cada elemento de cargo debe ser un objeto.', 400);
        }
        // El activo del primer elemento es el del recibo (DC-118), aunque ese elemento no se guarde
        if (i === 0) validarActivo(c.activo);
        if (c.fecha === '1970-01-01' || (!c.fecha && !(esEdicion && c.id))) return;

        if (esEdicion && c.id) leerEnteroPositivo(c.id, 'cargo.id');
        if (c.fecha) validarFecha(c.fecha, 'La fecha del cargo');
        // Sin fecha se conserva el estado guardado si no llega; con ella, '' equivale a pendiente
        if (!c.estado && c.estado !== (c.fecha ? '' : undefined)) throw new ErrorDeNegocio('El estado del cargo es obligatorio.', 400);
        validarImporte(c.importe === '' ? null : c.importe, 'El importe del cargo', 'noNegativo', 'El importe del cargo debe ser un número mayor o igual que 0.');
        validarComentario(c.comentario);
        validarActivo(c.activo);
    });

    if (!esEdicion && fechasInformadas(cargo).length === 0) throw new ErrorDeNegocio(FALTA_FECHA, 400);
}

/** Valida los campos de un recibo y sus cargos en alta y edición; lanza ErrorDeNegocio 400. */
export function validarRecibo({ id, concepto, periodicidad, importe, categoria, cuenta_id, fecha_inicial, modoFechas, cargo } = {}) {
    if (id) leerEnteroPositivo(id, 'id');
    validarConcepto(concepto);

    const faltantes = [];
    if (!periodicidad) faltantes.push('periodicidad');
    if (!importe) faltantes.push('importe (vacío o 0)');
    if (!categoria) faltantes.push('categoría');
    if (!cuenta_id) faltantes.push('cuenta');
    if (faltantes.length > 0) {
        throw new ErrorDeNegocio('Faltan campos obligatorios: ' + faltantes.join(', ') + '.', 400);
    }

    validarImporte(importe, 'El importe', 'positivo', 'El importe debe ser un número positivo.');
    if (leerEnteroPositivo(cuenta_id, 'cuenta_id') > ID_MAXIMO) throw new ErrorDeNegocio('La cuenta indicada no existe', 400);
    if (fecha_inicial) validarFecha(fecha_inicial, 'La fecha inicial');

    if (modoFechas && modoFechas !== 'auto' && modoFechas !== 'manual') {
        throw new ErrorDeNegocio('El campo modoFechas debe ser auto o manual.', 400);
    }
    if (modoFechas === 'auto') {
        validarActivo(cargo?.[0]?.activo);
    } else if (cargo) {
        validarCargos(cargo, Boolean(id));
    } else if (id) {
        throw new ErrorDeNegocio('Para editar un recibo en modo manual hay que indicar cargo.', 400);
    } else {
        throw new ErrorDeNegocio(FALTA_FECHA, 400); // DC-105: solo el modo automático genera las fechas
    }
}

/**
 * Indica si lo que se va a guardar cambia un cargo pagado (F-91, DC-100). Ambos llegan ya validados.
 * El importe omitido, `null` o `''` conserva el guardado (DC-15), y uno guardado vacío equivale al del recibo, que es el
 * que se ve. El comentario omitido o `null` equivale a `''`. El `activo` no cuenta: es del recibo, no del pago.
 * @param {Object} guardado - Fila de `fechas_cargo`
 * @param {Object} nuevo - `estado`, `fecha`, `comentario` e `importe` que quedarían
 * @param {number|string} importeRecibo - Importe del recibo antes de esta edición
 */
export function cambiaCargoPagado(guardado, nuevo, importeRecibo) {
    const indicaImporte = nuevo.importe !== undefined && nuevo.importe !== null && nuevo.importe !== '';
    return (
        nuevo.estado !== guardado.estado ||
        nuevo.fecha !== guardado.fecha ||
        (nuevo.comentario ?? '') !== (guardado.comentario ?? '') ||
        (indicaImporte && Number(nuevo.importe) !== Number(guardado.importe ?? importeRecibo))
    );
}

/**
 * ¿Cambiaría `nuevo` los datos de un recibo guardado? (DC-119). La pantalla los reenvía todos al pagar un cargo, así que solo
 * cuenta lo que difiere. Lo que estaba vacío se puede completar: la API lo exige y, si no, no se podría pagar.
 */
export function cambiaDatosRecibo(guardado, nuevo) {
    const difiere = (campo, leer = (v) => v) => guardado[campo] !== null && leer(guardado[campo]) !== leer(nuevo[campo]);
    return (
        difiere('concepto', normalizarConceptoRecibo) ||
        difiere('periodicidad') ||
        difiere('importe', Number) ||
        difiere('categoria_id', Number) ||
        difiere('cuenta_id', Number) ||
        (Boolean(nuevo.fecha_inicial) && difiere('fecha_inicial'))
    );
}

/** Valida el id y la fecha de un borrado (F-87); sin fecha se borra el recibo entero, así que una vacía se rechaza. */
export function validarBorradoRecibo({ id, fecha } = {}) {
    leerEnteroPositivo(id, 'id');
    if (fecha !== undefined && fecha !== null) validarFecha(fecha, 'La fecha del cargo');
}

/** Valida el id y los cargos que anunció el aviso de una limpieza (F-89, DC-101): todos los del recibo, también los pagados. */
export function validarLimpieza({ id, cargos } = {}) {
    leerEnteroPositivo(id, 'id');
    if (!Array.isArray(cargos) || cargos.length === 0) throw new ErrorDeNegocio('El campo cargos debe ser una lista no vacía.', 400);

    const ids = cargos.map((c) => {
        if (c === null || typeof c !== 'object' || Array.isArray(c)) throw new ErrorDeNegocio('Cada elemento de cargos debe ser un objeto.', 400);
        const cargoId = leerEnteroPositivo(c.id, 'cargos.id');
        if (!ESTADOS_CARGO.includes(c.estado)) throw new ErrorDeNegocio('El estado del cargo debe ser uno de los siguientes: ' + ESTADOS_CARGO.join(', ') + '.', 400);
        if (c.fecha !== null) validarFecha(c.fecha, 'La fecha del cargo'); // La columna admite nulos
        return cargoId;
    });
    if (new Set(ids).size !== ids.length) throw new ErrorDeNegocio('El campo cargos no puede repetir un cargo.', 400);
}
