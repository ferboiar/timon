import { fechaIsoDeCalendario } from '../../utils/fechasFormulario.js';
import { formatearImporte } from '../../utils/importeFormato.js';

// Tabla fija y no Intl: la abreviatura de septiembre cambia con la versión de ICU del navegador
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** «mar-25» a partir de una fecha AAAA-MM-DD. */
export const mesCorto = (fecha) => `${MESES[Number(fecha.slice(5, 7)) - 1]}-${fecha.slice(2, 4)}`;

/** «Se ha creado 1 cuota de 34,00 € (sep-27).» o «Se han creado 3 cuotas (de sep-27 a nov-27).»; vacío si no hay cuotas. */
function contarCuotas(participio, cuotas) {
    if (!cuotas?.length) return '';

    if (cuotas.length === 1) {
        const [{ fecha, importe, importeAnterior }] = cuotas;
        const cambio = participio === 'ajustado' ? `${formatearImporte(importeAnterior)} a ${formatearImporte(importe)}` : formatearImporte(importe);

        return `Se ha ${participio} 1 cuota de ${cambio} (${mesCorto(fecha)}).`;
    }

    const fechas = cuotas.map((c) => c.fecha).sort();
    const desde = mesCorto(fechas[0]);
    const hasta = mesCorto(fechas.at(-1));

    return `Se han ${participio} ${cuotas.length} cuotas (${desde === hasta ? desde : `de ${desde} a ${hasta}`}).`;
}

/**
 * Texto que explica cómo queda el plan tras editar o cancelar un pago (F-82, U-36, DC-98).
 * @param {object|null|undefined} plan El `plan` de `POST /api/anticipos/pagos`; puede faltar o venir incompleto.
 * @param {{concepto: string, fecha_fin_prevista: Date|string|null}|undefined} anticipo El anticipo antes de guardar.
 * @returns {{texto: string, advertencia: boolean}|null} null si no hay nada que contar.
 */
export function resumirPlanPago(plan, anticipo) {
    if (!plan) return null;

    const { creados, modificados, eliminados, sinPlanificar, sobrante, fechaFinPrevista } = plan;
    const frases = [contarCuotas('creado', creados), contarCuotas('eliminado', eliminados), contarCuotas('ajustado', modificados)];

    if (fechaFinPrevista && fechaFinPrevista !== fechaIsoDeCalendario(anticipo?.fecha_fin_prevista)) {
        const [anio, mesFin, dia] = fechaFinPrevista.split('-');

        frases.push(`Nueva fecha fin prevista: ${dia}/${mesFin}/${anio.slice(-2)}.`);
    }

    if (sinPlanificar > 0) frases.push(`Quedan ${formatearImporte(sinPlanificar)} sin planificar. Añade un pago o revisa el pago sugerido y la periodicidad.`);
    if (sobrante > 0) frases.push(`Los pagos superan el importe del anticipo en ${formatearImporte(sobrante)}. Revisa los pagos o el importe del anticipo.`);

    const texto = frases.filter(Boolean).join(' ');

    if (!texto) return null;

    return { texto: anticipo ? `Anticipo «${anticipo.concepto}»: ${texto}` : texto, advertencia: sinPlanificar > 0 || sobrante > 0 };
}
