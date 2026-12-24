/**
 * Lógica pura de reparto y cuadre del plan de pagos de Anticipos en céntimos enteros (F-80, DC-94).
 *
 * Sin acceso a base de datos ni efectos secundarios: convierte una vez a céntimos enteros al entrar,
 * opera íntegramente con enteros y devuelve importes redondeados a 2 decimales al salir.
 */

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

/** Indica si la suma de pendientes iguala exactamente el importe pendiente del anticipo (DC-40, DC-94). */
export function planCuadraCentimos(pendiente, sumaPendientes) {
    return aCentimos(pendiente) === aCentimos(sumaPendientes);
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
 *   respetando el mínimo de 0,01 € por cuota (D-2a).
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
                    pago.nuevoImporteC = Math.max(1, pago.importeC - reduccionC);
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
            const disponibleC = Math.max(0, actualC - 1);
            const quitarC = Math.min(porQuitarC, disponibleC);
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
