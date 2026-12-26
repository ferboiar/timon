/**
 * Lógica pura de reparto y conciliación del plan de pagos de Anticipos en céntimos enteros (F-80, F-82, DC-94, DC-98).
 *
 * Sin acceso a base de datos ni efectos secundarios: convierte una vez a céntimos enteros al entrar,
 * opera íntegramente con enteros y devuelve importes redondeados a 2 decimales al salir.
 */

/**
 * Tope de pagos (DC-94, DC-98). Al planificar cuenta solo las cuotas nuevas (`calcularCuotasPlan`); al conciliar una
 * edición, el total de pagos del anticipo en cualquier estado (`calcularCuotasConciliacion`).
 */
export const MAXIMO_PAGOS = 1200;
/** Una última cuota nueva menor de 1 € se une a la anterior al conciliar una edición (DC-98). */
export const RESTO_MINIMO_C = 100;

const PATRON_DECIMAL_2 = /^\s*(-?)(\d+)(?:\.(\d{1,2}))?\s*$/;

/** Convierte un importe en euros (número o cadena DECIMAL) a céntimos enteros. */
export function aCentimos(valor) {
    if (valor === null || valor === undefined || valor === '') {
        throw new TypeError('Importe no válido para convertir a céntimos');
    }
    if (typeof valor === 'string') {
        const coincidencia = PATRON_DECIMAL_2.exec(valor);
        if (coincidencia) {
            const signo = coincidencia[1] === '-' ? -1 : 1;
            const enteros = Number(coincidencia[2]);
            const decimales = Number((coincidencia[3] || '').padEnd(2, '0'));
            const centimos = signo * (enteros * 100 + decimales);
            if (!Number.isSafeInteger(centimos)) {
                throw new RangeError('Importe fuera de rango entero seguro en céntimos');
            }
            return Object.is(centimos, -0) || centimos === 0 ? 0 : centimos;
        }
    }
    const numero = Number(valor);
    if (!Number.isFinite(numero)) {
        throw new TypeError('Importe no válido para convertir a céntimos');
    }
    const centimos = Math.round(numero * 100);
    return Object.is(centimos, -0) || centimos === 0 ? 0 : centimos;
}

/** Convierte un entero en céntimos a euros con 2 decimales. */
export function deCentimos(centimos) {
    const euros = Number((centimos / 100).toFixed(2));
    return Object.is(euros, -0) || euros === 0 ? 0 : euros;
}

/** Indica si dos importes difieren en al menos un céntimo (D-3). */
export function importeCambiaCentimos(anterior, nuevo) {
    return aCentimos(anterior) !== aCentimos(nuevo);
}

/** Indica si una cuota cabe en el límite de 1,5 × pago sugerido, incluido (DC-98). Compara enteros. */
function cabeEnLimite(cuotaC, sugeridoC) {
    return 2 * cuotaC <= 3 * sugeridoC;
}

/**
 * Calcula las cuotas nuevas necesarias para completar un plan de pagos en céntimos enteros.
 * Comprueba el límite de cuotas mediante producto entero (`porPlanificarC > limiteCuotas * pagoSugeridoC`).
 */
export function calcularCuotasPlan(pendiente, importesPendientes, pagoSugerido, limiteCuotas = 1200) {
    const pendienteC = aCentimos(pendiente);
    const sumaPendientesC = importesPendientes.reduce((s, imp) => s + aCentimos(imp), 0);
    const porPlanificarC = pendienteC - sumaPendientesC;

    if (porPlanificarC <= 0) {
        return { porPlanificarC, sugeridoValido: true, superaLimite: false, cuotas: [] };
    }

    const sugeridoNum = Number(pagoSugerido);
    if (pagoSugerido === null || pagoSugerido === undefined || pagoSugerido === '' || !Number.isFinite(sugeridoNum)) {
        return { porPlanificarC, sugeridoValido: false, superaLimite: false, cuotas: [] };
    }
    const pagoSugeridoC = aCentimos(pagoSugerido);
    if (pagoSugeridoC <= 0) {
        return { porPlanificarC, sugeridoValido: false, superaLimite: false, cuotas: [] };
    }

    if (porPlanificarC > limiteCuotas * pagoSugeridoC) {
        return { porPlanificarC, sugeridoValido: true, superaLimite: true, cuotas: [] };
    }

    const cuotas = [];
    let restanteC = porPlanificarC;
    while (restanteC > 0) {
        const cuotaC = restanteC > pagoSugeridoC ? pagoSugeridoC : restanteC;
        cuotas.push(deCentimos(cuotaC));
        restanteC -= cuotaC;
    }

    return { porPlanificarC, sugeridoValido: true, superaLimite: false, cuotas };
}

/**
 * Calcula los ajustes sobre pagos pendientes tras borrar un pago con reparto (DC-12, DC-94).
 * Sube las cuotas por debajo del pago sugerido hasta ese tope; el resto se cubre con cuotas nuevas.
 */
export function calcularAjustesTrasBorrado(pendiente, pagoSugerido, pagosPendientes) {
    const pendienteC = aCentimos(pendiente);
    const pagoSugeridoC = aCentimos(pagoSugerido);
    const sumaPendientesC = pagosPendientes.reduce((s, p) => s + aCentimos(p.importe), 0);
    const restanteInicialC = pendienteC - sumaPendientesC;

    let restanteC = restanteInicialC;
    const ajustes = [];

    for (const pago of pagosPendientes) {
        if (restanteC <= 0) break;
        const actualC = aCentimos(pago.importe);
        if (actualC >= pagoSugeridoC) continue;
        const incrementoC = Math.min(restanteC, pagoSugeridoC - actualC);
        const nuevoC = actualC + incrementoC;
        ajustes.push({
            id: pago.id,
            anteriorC: actualC,
            nuevoC,
            incrementoC,
            nuevoImporte: deCentimos(nuevoC)
        });
        restanteC -= incrementoC;
    }

    return {
        pendienteC,
        pagoSugeridoC,
        sumaPendientesC,
        restanteInicialC,
        restanteFinalC: restanteC,
        ajustes
    };
}

/**
 * Reparte la diferencia tras editar un pago entre los pagos pendientes posteriores (DC-08, DC-94).
 *
 * - Conserva el orden y la lógica de escalón + euros enteros + céntimos de los Pasos 1 y 2.
 * - El Paso Final ajusta exactamente en céntimos sobre las cuotas posteriores: si falta importe,
 *   lo absorbe la última cuota posterior (D-1a); si sobra, reduce desde la última hacia la primera
 *   hasta 0, y quien la llama elimina las cuotas que quedan a cero (DC-98).
 */
export function calcularRepartoPostEdicion({ previousImporte, newImporte, pendienteTotal, pagoSugerido, pendientesPosteriores, sumaOtrosPendientes }) {
    const diferenciaC = aCentimos(previousImporte) - aCentimos(newImporte);
    const pendienteTotalC = aCentimos(pendienteTotal);

    if (diferenciaC === 0) {
        return {
            sinCambio: true,
            sinPosteriores: false,
            ajustes: [],
            pagosFinales: [],
            conciliado: true,
            descuadreCentimos: 0,
            totalFinalC: null,
            pendienteTotalC
        };
    }

    const sumaOtrosC = aCentimos(sumaOtrosPendientes);

    if (!pendientesPosteriores || pendientesPosteriores.length === 0) {
        return {
            sinCambio: false,
            sinPosteriores: true,
            ajustes: [],
            pagosFinales: [],
            conciliado: false,
            descuadreCentimos: pendienteTotalC - sumaOtrosC,
            totalFinalC: sumaOtrosC,
            pendienteTotalC
        };
    }

    const sugVal = pagoSugerido !== null && pagoSugerido !== undefined && pagoSugerido !== '' && Number.isFinite(Number(pagoSugerido));
    const sugC = sugVal ? aCentimos(pagoSugerido) : null;

    const pagos = pendientesPosteriores.map((p) => ({
        id: p.id,
        importeC: aCentimos(p.importe),
        nuevoImporteC: null
    }));

    if (diferenciaC > 0) {
        let diferenciaRestanteC = diferenciaC;

        if (sugC !== null) {
            const ordenados = [...pagos].sort((a, b) => a.importeC - b.importeC);
            for (const pago of ordenados) {
                if (diferenciaRestanteC <= 0) break;
                if (pago.importeC < sugC) {
                    const incrementoC = Math.min(diferenciaRestanteC, sugC - pago.importeC);
                    pago.nuevoImporteC = pago.importeC + incrementoC;
                    diferenciaRestanteC -= incrementoC;
                }
            }
        }

        if (diferenciaRestanteC > 0) {
            const numeroPagos = pagos.length;
            const eurosBase = Math.floor(diferenciaRestanteC / 100);
            const eurosPorPago = Math.floor(eurosBase / numeroPagos);
            const restoEuros = eurosBase - eurosPorPago * numeroPagos;
            const centavosExtra = diferenciaRestanteC - eurosBase * 100;

            for (let i = 0; i < numeroPagos; i++) {
                const pago = pagos[i];
                const ajusteC = eurosPorPago * 100 + (i < restoEuros ? 100 : 0) + (i < centavosExtra ? 1 : 0);
                const baseC = pago.nuevoImporteC !== null ? pago.nuevoImporteC : pago.importeC;
                pago.nuevoImporteC = baseC + ajusteC;
            }
        }
    } else {
        const diferenciaAbsC = -diferenciaC;
        let reduccionAplicadaC = 0;

        if (sugC !== null) {
            const pagosAltos = pagos.filter((p) => p.importeC > sugC).sort((a, b) => b.importeC - a.importeC);
            for (const pago of pagosAltos) {
                const reduccionMaxC = Math.min(diferenciaAbsC - reduccionAplicadaC, pago.importeC - sugC);
                if (reduccionMaxC <= 0) continue;
                pago.nuevoImporteC = pago.importeC - reduccionMaxC;
                reduccionAplicadaC += reduccionMaxC;
                if (reduccionAplicadaC >= diferenciaAbsC) break;
            }
        }

        const restantePorReducirC = diferenciaAbsC - reduccionAplicadaC;
        if (restantePorReducirC > 0) {
            const pagosRestantes = pagos.filter((p) => p.nuevoImporteC === null);
            if (pagosRestantes.length > 0) {
                const numeroRestantes = pagosRestantes.length;
                const eurosBase = Math.floor(restantePorReducirC / 100);
                const eurosPorPago = Math.floor(eurosBase / numeroRestantes);
                const restoEuros = eurosBase - eurosPorPago * numeroRestantes;
                const centavosExtra = restantePorReducirC - eurosBase * 100;

                for (let i = 0; i < numeroRestantes; i++) {
                    const pago = pagosRestantes[i];
                    const reduccionC = eurosPorPago * 100 + (i < restoEuros ? 100 : 0) + (i < centavosExtra ? 1 : 0);
                    pago.nuevoImporteC = Math.max(0, pago.importeC - reduccionC);
                }
            }
        }
    }

    const importeEfectivo = (p) => (p.nuevoImporteC !== null ? p.nuevoImporteC : p.importeC);
    const totalActualC = sumaOtrosC + pagos.reduce((s, p) => s + importeEfectivo(p), 0);
    const diferenciaTotalesC = pendienteTotalC - totalActualC;

    if (diferenciaTotalesC > 0) {
        const ultimo = pagos[pagos.length - 1];
        ultimo.nuevoImporteC = importeEfectivo(ultimo) + diferenciaTotalesC;
    } else if (diferenciaTotalesC < 0) {
        let porQuitarC = -diferenciaTotalesC;
        for (let i = pagos.length - 1; i >= 0 && porQuitarC > 0; i--) {
            const actualC = importeEfectivo(pagos[i]);
            const quitarC = Math.min(porQuitarC, actualC);
            if (quitarC > 0) {
                pagos[i].nuevoImporteC = actualC - quitarC;
                porQuitarC -= quitarC;
            }
        }
    }

    const totalFinalC = sumaOtrosC + pagos.reduce((s, p) => s + importeEfectivo(p), 0);
    const descuadreCentimos = pendienteTotalC - totalFinalC;
    const ajustes = pagos
        .filter((p) => p.nuevoImporteC !== null)
        .map((p) => ({
            id: p.id,
            importeC: p.nuevoImporteC,
            importe: deCentimos(p.nuevoImporteC)
        }));

    return {
        sinCambio: false,
        sinPosteriores: false,
        ajustes,
        pagosFinales: pagos.map((p) => ({
            id: p.id,
            importeC: importeEfectivo(p),
            importe: deCentimos(importeEfectivo(p))
        })),
        conciliado: descuadreCentimos === 0,
        descuadreCentimos,
        totalFinalC,
        pendienteTotalC
    };
}

/**
 * Decide cómo queda el plan tras editar o cancelar un pago (F-82, DC-98). No escribe nada.
 *
 * El hueco es el principal menos los pagos pagados y pendientes, con el pago ya editado. Solo cambian los pagos
 * pendientes con fecha posterior a la que tenía el editado, nunca él (F-62). Si falta importe:
 * - se aplica el reparto normal (`calcularRepartoPostEdicion`) si ninguna cuota que suba pasa de 1,5 × sugerido;
 * - si alguna pasaría, los posteriores no se tocan y todo el hueco va a cuotas nuevas (`porCrearC`);
 * - sin sugerido, el último absorbe sin límite; con sugerido y sin periodicidad, suben hasta el límite y el resto queda
 *   en `sinPlanificarC`.
 * Si sobra, se aplica el reparto normal, que puede dejar cuotas a cero.
 *
 * El reparto normal se descarta en dos casos, porque va en contra del hueco, y este se aplica directamente al final del plan:
 * - falta importe y dejaría a cero alguna cuota: el hueco entero va al último posterior, con el mismo límite;
 * - sobra importe y alguna cuota subiría por encima del límite: se recorta desde el último posterior hacia atrás.
 *
 * @param {object} datos
 * @param {{id: number, fecha: string, estado: string, importe: number|string}[]} datos.pagos Todos los del anticipo, ya con la edición, por fecha e id.
 * @param {{importe: number|string, estado: string, fecha: string}} datos.previo El pago editado antes de la edición.
 * @returns {{rechazo: {maximoC: number}|null, huecoC?: number, ajustes?: {id: number, fecha: string, anteriorC: number, nuevoC: number}[], porCrearC?: number, sinPlanificarC?: number, sobranteC?: number}}
 */
export function planificarConciliacion({ importeOriginal, pagoSugerido, conPeriodicidad, pagos, pagoEditadoId, previo }) {
    const editado = pagos.find((p) => p.id === pagoEditadoId);
    const posteriores = pagos.filter((p) => p.estado === 'pendiente' && p.id !== pagoEditadoId && p.fecha > previo.fecha);
    const intocables = pagos.filter((p) => p.estado !== 'cancelado' && p.id !== pagoEditadoId && !posteriores.includes(p));
    const sumar = (lista) => lista.reduce((s, p) => s + aCentimos(p.importe), 0);

    // Lo máximo que admite el pago editado: lo que queda tras los pagos que no se pueden recortar
    const maximoC = aCentimos(importeOriginal) - sumar(intocables);
    const editadoC = editado.estado === 'cancelado' ? 0 : aCentimos(editado.importe);
    if (editado.estado !== 'cancelado' && editadoC > maximoC) return { rechazo: { maximoC } };

    const actualesC = posteriores.map((p) => aCentimos(p.importe));
    const total = (lista) => lista.reduce((s, c) => s + c, 0);
    const objetivoC = maximoC - editadoC;
    const huecoC = objetivoC - total(actualesC);
    const sugeridoC = pagoSugerido === null ? 0 : aCentimos(pagoSugerido);
    const superaLimite = (importes) => sugeridoC > 0 && importes.some((c, i) => c > actualesC[i] && !cabeEnLimite(c, sugeridoC));

    let nuevosC = actualesC;
    if (huecoC !== 0 && posteriores.length > 0 && objetivoC >= 0) {
        const pendientes = pagos.filter((p) => p.estado === 'pendiente' && !posteriores.includes(p));
        nuevosC = calcularRepartoPostEdicion({
            previousImporte: previo.estado === 'cancelado' ? 0 : previo.importe,
            newImporte: deCentimos(editadoC),
            pendienteTotal: deCentimos(aCentimos(importeOriginal) - sumar(pagos.filter((p) => p.estado === 'pagado'))),
            pagoSugerido,
            pendientesPosteriores: posteriores,
            sumaOtrosPendientes: deCentimos(sumar(pendientes))
        }).pagosFinales.map((p) => p.importeC);
    }

    if (huecoC > 0 && nuevosC.includes(0)) {
        nuevosC = actualesC.map((c, i) => (i === actualesC.length - 1 ? c + huecoC : c));
    }
    let porCrearC = 0;
    if (huecoC < 0 && (objetivoC < 0 || superaLimite(nuevosC))) {
        nuevosC = recortarDesdeElFinal(actualesC, -huecoC);
    } else if (huecoC > 0 && superaLimite(nuevosC)) {
        nuevosC = conPeriodicidad ? actualesC : limitarSubidas(nuevosC, actualesC, sugeridoC);
    }
    const restoC = objetivoC - total(nuevosC);
    if (restoC > 0 && sugeridoC > 0 && conPeriodicidad) porCrearC = restoC;

    return {
        rechazo: null,
        huecoC,
        ajustes: posteriores.map((p, i) => ({ id: p.id, fecha: p.fecha, anteriorC: actualesC[i], nuevoC: nuevosC[i] })).filter((a) => a.nuevoC !== a.anteriorC),
        porCrearC,
        sinPlanificarC: Math.max(0, restoC) - porCrearC,
        sobranteC: Math.max(0, -restoC)
    };
}

function recortarDesdeElFinal(importesC, porQuitarC) {
    const resultado = [...importesC];
    for (let i = resultado.length - 1; i >= 0 && porQuitarC > 0; i--) {
        const quitarC = Math.min(porQuitarC, resultado[i]);
        resultado[i] -= quitarC;
        porQuitarC -= quitarC;
    }
    return resultado;
}

/** Deja cada cuota que sube en el límite como mucho y pasa el exceso, desde la última, a las que aún tienen margen. */
function limitarSubidas(nuevosC, actualesC, sugeridoC) {
    const topeC = Math.floor((3 * sugeridoC) / 2);
    const resultado = nuevosC.map((c, i) => Math.min(c, Math.max(actualesC[i], topeC)));
    let excesoC = nuevosC.reduce((s, c, i) => s + c - resultado[i], 0);
    for (let i = resultado.length - 1; i >= 0 && excesoC > 0; i--) {
        const cabeC = Math.min(excesoC, Math.max(0, topeC - resultado[i]));
        resultado[i] += cabeC;
        excesoC -= cabeC;
    }
    return resultado;
}

/**
 * Cuotas nuevas al conciliar una edición (F-82, DC-98): como `calcularCuotasPlan`, pero el tope cuenta el total de pagos
 * del anticipo y una última cuota menor de 1 € se une a la anterior si cabe en 1,5 × sugerido.
 */
export function calcularCuotasConciliacion(pendiente, importesPendientes, pagoSugerido, pagosExistentes) {
    const disponibles = MAXIMO_PAGOS - pagosExistentes;
    // Una de más: el resto que se une a la anterior no cuenta como pago
    const plan = calcularCuotasPlan(pendiente, importesPendientes, pagoSugerido, disponibles + 1);
    const cuotas = [...plan.cuotas];
    if (cuotas.length > 1) {
        const restoC = aCentimos(cuotas.at(-1));
        const sugeridoC = aCentimos(pagoSugerido);
        if (restoC < RESTO_MINIMO_C && cabeEnLimite(sugeridoC + restoC, sugeridoC)) cuotas.splice(-2, 2, deCentimos(sugeridoC + restoC));
    }
    return { ...plan, cuotas, superaLimite: plan.superaLimite || cuotas.length > disponibles };
}

/**
 * Reparte un importe pendiente a partes iguales entre `numPagos` cuotas en céntimos enteros.
 * Los céntimos sobrantes se asignan de uno en uno a las primeras cuotas (diferencia máxima de 0,01 €).
 */
export function calcularRepartoEquitativo(importePendiente, numPagos) {
    if (numPagos <= 0) return [];
    const pendienteC = aCentimos(importePendiente);
    if (pendienteC >= 0) {
        const baseC = Math.floor(pendienteC / numPagos);
        const restoC = pendienteC - baseC * numPagos;
        return Array.from({ length: numPagos }, (_, i) => deCentimos(baseC + (i < restoC ? 1 : 0)));
    }
    const baseC = Math.trunc(pendienteC / numPagos);
    const restoC = pendienteC - baseC * numPagos;
    return Array.from({ length: numPagos }, (_, i) => deCentimos(baseC - (i < -restoC ? 1 : 0)));
}
