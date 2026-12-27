import { mesCorto } from './resumenPlanPago.js';

const contar = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/** «(mar-25)» o «(de mar-25 a nov-25)»; vacío si no hay fechas. */
function rango(fechas) {
    const orden = fechas.filter(Boolean).sort();
    if (orden.length === 0) return '';
    const desde = mesCorto(orden[0]);
    const hasta = mesCorto(orden.at(-1));

    return ` (${desde === hasta ? desde : `de ${desde} a ${hasta}`})`;
}

/** Año del recibo (DC-14): el de su fecha inicial o, si no la tiene, el de su cargo (el primero, en una fila agrupada). */
export function anioDe({ fecha_inicial, fecha, bills }) {
    const texto = fecha_inicial ?? fecha ?? bills?.[0]?.fecha;

    return texto ? Number(String(texto).slice(0, 4)) : null;
}

/**
 * Cargos y recibo posterior de un recibo, a partir de todas las filas de `GET /api/recibos`.
 * `cargos` es lo que se envía al limpiar: el servidor comprueba que siga siendo así (DC-101).
 * @returns {{total: number, activos: number, cargos: Object[], pagados: string[], sinPagar: string[], rechazados: string[], anioPosterior: number|null}|null} null si ya no existe.
 */
export function situacionDelRecibo(filas, id) {
    const propias = filas.filter((f) => f.id === id);
    if (propias.length === 0) return null;

    const cargos = propias.filter((f) => f.fc_id);
    const posterior = filas.find((f) => f.recibo_origen_id === id);
    const fechas = (cumple) => cargos.filter(({ estado }) => cumple(estado)).map((f) => f.fecha);

    return {
        total: cargos.length,
        activos: cargos.filter((f) => f.activo).length,
        cargos: cargos.map(({ fc_id, estado, fecha }) => ({ id: fc_id, estado, fecha })),
        pagados: fechas((e) => e === 'cargado'),
        sinPagar: fechas((e) => e !== 'cargado'),
        rechazados: fechas((e) => e === 'rechazado'),
        anioPosterior: posterior ? anioDe(posterior) : null
    };
}

/** Por qué no se puede limpiar o borrar un recibo inactivo; null si se puede. El servidor lo repite (DC-18, DC-101). */
export function motivoNoBorrable({ activos, sinPagar, anioPosterior }, { concepto, anio }, limpiar) {
    if (activos > 0) return `Tiene ${contar(activos, 'cargo activo', 'cargos activos')}. Edítalo y desactívalo entero antes de borrarlo.`;
    if (limpiar) return sinPagar.length > 0 ? null : `No hay nada que limpiar en «${concepto}» (${anio}): solo tiene cargos pagados.`;
    if (anioPosterior) return `No se puede borrar «${concepto}» (${anio}): ya existe el de ${anioPosterior}. Borra antes el de ${anioPosterior}.`;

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

/** Pregunta antes de limpiar: qué se borra, qué se conserva y que el recibo posterior no cambia (DC-101). */
export function preguntaLimpieza({ sinPagar, pagados, anioPosterior }, { concepto, anio }) {
    const borra = `${sinPagar.length === 1 ? 'Se borrará' : 'Se borrarán'} ${contar(sinPagar.length, 'cargo', 'cargos')} sin pagar${rango(sinPagar)}`;
    const conserva = `${pagados.length === 1 ? 'se conservará' : 'se conservarán'} ${contar(pagados.length, 'pagado', 'pagados')}${rango(pagados)}`;

    return `¿Seguro que quieres limpiar el recibo «${concepto}» (${anio})? ${borra} y ${conserva}.${anioPosterior ? ` El recibo de ${anioPosterior} no cambia.` : ''} No se puede deshacer.`;
}

/** Aviso de los rechazados que se borran, porque siguen debiéndose (DC-01); vacío si no hay ninguno. */
export function avisoRechazados(fechas) {
    if (fechas.length === 0) return '';
    const uno = fechas.length === 1;

    return `Se ${uno ? 'borrará' : 'borrarán'} ${contar(fechas.length, 'cargo rechazado', 'cargos rechazados')}${rango(fechas)}, que ${uno ? 'sigue' : 'siguen'} debiéndose.`;
}

/** Resultado de una limpieza, a partir de la respuesta del servidor. */
export function resumenLimpieza({ borrados, conservados, fechasConservadas, reciboEliminado }) {
    if (reciboEliminado) return 'Recibo eliminado';
    const borra = `${borrados === 1 ? 'Se ha borrado' : 'Se han borrado'} ${contar(borrados, 'cargo', 'cargos')} sin pagar`;
    const conserva = `${conservados === 1 ? 'se ha conservado' : 'se han conservado'} ${contar(conservados, 'pagado', 'pagados')}${rango(fechasConservadas)}`;

    return `${borra} y ${conserva}. El recibo no se creará en los años siguientes.`;
}

/** Aviso de los pagos que se perderían con el interruptor de DC-21; vacío si no hay ninguno. */
export function avisoPagados(fechas) {
    if (fechas.length === 0) return '';

    return `Se ${fechas.length === 1 ? 'perderá' : 'perderán'} ${contar(fechas.length, 'cargo pagado', 'cargos pagados')}${rango(fechas)}.`;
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
