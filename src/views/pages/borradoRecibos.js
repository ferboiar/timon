import { mesCorto } from './resumenPlanPago.js';

const contar = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/** Año del recibo (DC-14): el de su fecha inicial o, si no la tiene, el de su cargo (el primero, en una fila agrupada). */
export function anioDe({ fecha_inicial, fecha, bills }) {
    const texto = fecha_inicial ?? fecha ?? bills?.[0]?.fecha;

    return texto ? Number(String(texto).slice(0, 4)) : null;
}

/**
 * Cargos y recibo posterior de un recibo, a partir de todas las filas de `GET /api/recibos`.
 * @returns {{total: number, activos: number, pagados: string[], anioPosterior: number|null}|null} null si ya no existe.
 */
export function situacionDelRecibo(filas, id) {
    const propias = filas.filter((f) => f.id === id);
    if (propias.length === 0) return null;

    const cargos = propias.filter((f) => f.fc_id);
    const posterior = filas.find((f) => f.recibo_origen_id === id);

    return {
        total: cargos.length,
        activos: cargos.filter((f) => f.activo).length,
        pagados: cargos.filter((f) => f.estado === 'cargado').map((f) => f.fecha),
        anioPosterior: posterior ? anioDe(posterior) : null
    };
}

/**
 * Por qué no se puede borrar un recibo inactivo; null si se puede. El servidor repite lo del recibo posterior y los
 * pagados (DC-18, DC-21), pero no lo de los cargos activos: eso solo lo impide la pantalla (U-38).
 */
export function motivoNoBorrable({ activos, pagados, anioPosterior }, { concepto, anio }, permitirPagados) {
    if (activos > 0) return `Tiene ${contar(activos, 'cargo activo', 'cargos activos')}. Edítalo y desactívalo entero antes de borrarlo.`;
    if (anioPosterior) return `No se puede borrar «${concepto}» (${anio}): ya existe el de ${anioPosterior}. Borra antes el de ${anioPosterior}.`;
    if (pagados.length > 0 && !permitirPagados) return `No se puede borrar «${concepto}» (${anio}): tiene ${contar(pagados.length, 'cargo pagado', 'cargos pagados')}.`;

    return null;
}

/** Con `fecha` pregunta por ese cargo; sin ella, por el recibo entero. */
export function preguntaBorrado({ concepto, fecha, anio, total }) {
    if (fecha) {
        const [a, m, d] = fecha.split('-');

        return `¿Seguro que quieres borrar el cargo del ${d}/${m}/${a.slice(-2)} del recibo «${concepto}»?`;
    }

    const cargos = total === 0 ? '' : total === 1 ? ' con su único cargo' : ` con sus ${total} cargos`;

    return `¿Seguro que quieres borrar el recibo «${concepto}»${anio ? ` (${anio})` : ''}${cargos}?`;
}

/** Aviso de los pagos que se perderían con el interruptor de DC-21; vacío si no hay ninguno. */
export function avisoPagados(fechas) {
    if (fechas.length === 0) return '';

    const orden = [...fechas].sort();
    const desde = mesCorto(orden[0]);
    const hasta = mesCorto(orden.at(-1));

    return `Se ${fechas.length === 1 ? 'perderá' : 'perderán'} ${contar(fechas.length, 'cargo pagado', 'cargos pagados')} (${desde === hasta ? desde : `de ${desde} a ${hasta}`}).`;
}

/**
 * Filas agrupadas por año, del más reciente al más antiguo (U-41): el servidor no borra un recibo mientras exista el
 * de un año posterior, así que hay que esperar a que se borre este.
 */
export function porAnios(filas) {
    const anios = [...new Set(filas.map(anioDe))].sort((a, b) => b - a);

    return anios.map((anio) => filas.filter((f) => anioDe(f) === anio));
}

/** Resultado de un borrado múltiple. `fallos` trae una entrada por fila que no se ha borrado. */
export function resumenMultiple(total, fallos) {
    if (fallos.length === 0) return 'Recibos eliminados';

    const motivos = [...new Set(fallos.map(({ concepto, motivo }) => `«${concepto}»: ${motivo}`))];

    return `Borrados ${total - fallos.length} de ${total}. ${motivos.join(' ')}`;
}
