// F-82 (#356), DC-98: conciliación del plan de pagos tras editar o cancelar un pago. Lógica pura, sin base de datos.
// Arnés versionado: recorre combinaciones de planes y ediciones, cuenta cada categoría antes y después y compara con una
// copia literal del reparto anterior (commit b91f5a8). Las sumas se comprueban sobre los resultados, sin usar sus fórmulas.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { MAXIMO_PAGOS, RESTO_MINIMO_C, aCentimos, calcularCuotasConciliacion, calcularCuotasPlan, deCentimos, planificarConciliacion } from '../src/utils/repartoAnticipos.mjs';

const suma = (lista) => lista.reduce((s, x) => s + x, 0);
const euros = (c) => c / 100;
/** Como assert.ok, pero solo construye el mensaje si falla: el arnés recorre cientos de miles de casos. */
const exigir = (condicion, texto, ...datos) => condicion || assert.fail(texto + ': ' + JSON.stringify(datos));

// --- Copia literal de calcularRepartoPostEdicion en b91f5a8: no la actualices ---
function repartoAnterior({ previousImporte, newImporte, pendienteTotal, pagoSugerido, pendientesPosteriores, sumaOtrosPendientes }) {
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
// --- Fin de la copia literal ---

/** Construye las filas del anticipo tras la edición: pagos previos, el editado, los anteriores y los posteriores. */
function filas({ pagOtros, otros, nuevo, estado, post }) {
    const pagos = [];
    if (pagOtros) pagos.push({ id: 100, fecha: '2026-01-01', estado: 'pagado', importe: euros(pagOtros) });
    otros.forEach((c, i) => pagos.push({ id: 200 + i, fecha: '2026-02-0' + (i + 1), estado: 'pendiente', importe: euros(c) }));
    pagos.push({ id: 1, fecha: '2026-03-01', estado, importe: euros(nuevo) });
    post.forEach((c, i) => pagos.push({ id: 300 + i, fecha: '2027-0' + (i + 1) + '-01', estado: 'pendiente', importe: euros(c) }));
    return pagos;
}
const conciliar = (c) =>
    planificarConciliacion({
        importeOriginal: euros(c.orig),
        pagoSugerido: c.sug === null ? null : euros(c.sug),
        conPeriodicidad: c.per ?? true,
        pagos: filas({ otros: [], pagOtros: 0, estado: 'pendiente', ...c }),
        pagoEditadoId: 1,
        previo: { importe: euros(c.previo), estado: c.estadoPrevio ?? 'pendiente', fecha: '2026-03-01' }
    });
/** Importes de los posteriores tras aplicar los ajustes, en céntimos (0 = eliminado). */
const finales = (c, r) => c.post.map((x, i) => r.ajustes.find((a) => a.id === 300 + i)?.nuevoC ?? x);

describe('F-82: reglas de la conciliación', () => {
    const base = { orig: 30000, sug: 10000, previo: 10000, post: [10000, 10000] };
    const ver = (extra) => {
        const c = { ...base, ...extra };
        const r = conciliar(c);
        return { r, fin: r.rechazo ? null : finales(c, r) };
    };

    test('D3: el reparto normal concilia y el último absorbe el residuo', () => {
        assert.deepEqual(ver({ nuevo: 1000 }).fin, [14500, 14500]);
        assert.deepEqual(ver({ nuevo: 9997 }).fin, [10001, 10002]);
        assert.equal(ver({ nuevo: 1000 }).r.porCrearC, 0);
    });

    test('D3 y D4: 1,5 × sugerido se admite; un céntimo más manda todo el hueco a cuotas nuevas', () => {
        // Con un solo posterior de importe igual al sugerido, bajar el editado x céntimos lo sube x céntimos
        for (const sug of [10000, 3333, 3334, 1, 2, 3, 101]) {
            const maximo = Math.floor((3 * sug) / 2) - sug;
            for (const [bajada, cabe] of [[maximo, true], [maximo + 1, false]]) {
                if (bajada === 0) continue;
                const c = { orig: 50000 + sug, sug, previo: 50000, nuevo: 50000 - bajada, post: [sug] };
                const r = conciliar(c);
                assert.deepEqual([finales(c, r)[0], r.porCrearC], cabe ? [sug + bajada, 0] : [sug, bajada], 'sugerido ' + sug + ', bajada ' + bajada);
            }
        }
    });

    test('D4: una cuota que ya superaba el límite y no sube no lo incumple', () => {
        // La de 25,00 pasa de 15,00 y no se toca; la de 5,00 absorbe la bajada
        const { r, fin } = ver({ orig: 4000, sug: 1000, previo: 1000, nuevo: 800, post: [2500, 500] });
        assert.deepEqual([fin, r.porCrearC], [[2500, 700], 0]);
    });

    test('D5 y N2: sobra importe; las cuotas que llegan a cero se eliminan y no quedan restos de 0,01 €', () => {
        assert.deepEqual(ver({ nuevo: 25000 }).fin, [2500, 2500]);
        assert.deepEqual(ver({ nuevo: 30000 }).fin, [0, 0]);
        assert.deepEqual(ver({ nuevo: 29999 }).fin.filter((c) => c > 0), [1], '0,01 € solo si es lo que falta para cuadrar');
        assert.deepEqual(ver({ orig: 2200, sug: 1000, previo: 1000, nuevo: 1600, post: [1000, 200] }).fin, [600, 0]);
    });

    test('D7 y P1: el editado no puede superar lo que queda, tampoco si baja; cancelar nunca se rechaza', () => {
        for (const estado of ['pendiente', 'pagado']) {
            assert.deepEqual(ver({ nuevo: 30001, estado }).r.rechazo, { maximoC: 30000 });
            assert.equal(ver({ nuevo: 30000, estado }).r.rechazo, null);
        }
        const treintaYDos = { orig: 95000, pagOtros: 6600, otros: Array(8).fill(10000), previo: 10000, post: [] };
        assert.deepEqual(ver({ ...treintaYDos, nuevo: 9000 }).r.rechazo, { maximoC: 8400 });
        assert.equal(ver({ ...treintaYDos, nuevo: 8400 }).r.huecoC, 0);
        assert.equal(ver({ ...treintaYDos, nuevo: 5000 }).r.porCrearC, 3400);
        assert.equal(ver({ orig: 5000, pagOtros: 6000, nuevo: 10000, estado: 'cancelado', post: [] }).r.rechazo, null);
    });

    test('D6: sin sugerido absorbe siempre el último; con sugerido y sin periodicidad, hasta el límite y el resto sin planificar', () => {
        for (const sug of [null, 0]) {
            assert.deepEqual(ver({ sug, nuevo: 1000, post: [10000], orig: 20000 }).fin, [19000]);
            const solo = ver({ sug, nuevo: 1000, post: [], orig: 10000 }).r;
            assert.deepEqual([solo.porCrearC, solo.sinPlanificarC], [0, 9000]);
        }
        const { r, fin } = ver({ per: false, nuevo: 1000, post: [10000], orig: 20000 });
        assert.deepEqual([fin, r.porCrearC, r.sinPlanificarC], [[15000], 0, 4000]);
    });

    test('N1: al cancelar puede seguir sobrando importe; se recorta lo posible y se declara', () => {
        const { r, fin } = ver({ orig: 5000, pagOtros: 6000, nuevo: 10000, estado: 'cancelado' });
        assert.deepEqual([fin, r.sobranteC], [[0, 0], 1000]);
    });

    test('N3: el reparto normal se descarta si elimina una cuota cuando falta importe o supera el límite cuando sobra', () => {
        // Falta: 80,00 = 40,00 + 40,00 por colocar; repartir la subida de 30,00 dejaría a cero la primera
        assert.deepEqual(ver({ orig: 8000, sug: null, previo: 1000, nuevo: 4000, post: [1000, 1000] }).fin, [1000, 3000]);
        // Sobra 0,02 y el reparto subiría la primera de 1,00 a 2,00 con límite 1,50: se recorta desde el final
        assert.deepEqual(ver({ orig: 1098, sug: 100, previo: 1000, nuevo: 800, post: [100, 200] }).fin, [100, 198]);
    });

    test('otro pago con la misma fecha no es posterior y otro pago cancelado no cuenta en el plan', () => {
        const pago = (id, importe, fecha, estado = 'pendiente') => ({ id, importe, fecha, estado });
        const probar = (...otros) =>
            planificarConciliacion({ importeOriginal: 300, pagoSugerido: 100, conPeriodicidad: true, pagoEditadoId: 1, previo: { importe: 100, estado: 'pendiente', fecha: '2026-03-01' }, pagos: [pago(1, 80, '2026-03-01'), ...otros] });
        assert.deepEqual(probar(pago(2, 100, '2026-03-01'), pago(3, 100, '2026-04-01')).ajustes, [{ id: 3, fecha: '2026-04-01', anteriorC: 10000, nuevoC: 12000 }]);
        const conCancelados = probar(pago(4, 500, '2026-02-01', 'cancelado'), pago(2, 100, '2026-04-01'), pago(3, 100, '2026-05-01'), pago(5, 500, '2026-06-01', 'cancelado'));
        assert.deepEqual([conCancelados.huecoC, conCancelados.ajustes.map((x) => [x.id, x.nuevoC])], [2000, [[2, 11000], [3, 11000]]]);
    });

    test('sin hueco no se toca ningún posterior, aunque el importe cambie', () => {
        assert.deepEqual(ver({ orig: 29000, nuevo: 9000 }).r.ajustes, []);
    });
});

describe('F-82: cuotas nuevas (D8, P2)', () => {
    const cuotas = (hueco, sug, existentes = 0) => calcularCuotasConciliacion(euros(hueco), [], euros(sug), existentes);

    test('el resto menor de 1 € se une a la cuota anterior si cabe en 1,5 × sugerido', () => {
        assert.equal(RESTO_MINIMO_C, 100);
        for (const [hueco, sug, esperado] of [
            [10001, 10000, [100.01]],
            [10099, 10000, [100.99]],
            [10100, 10000, [100, 1]], // 1,00 € justo ya no es un resto
            [20050, 10000, [100, 100.5]],
            [150, 100, [1.5]], // 1,5 × 1,00 € exacto: cabe
            [151, 100, [1, 0.51]], // un céntimo más: no cabe
            [50, 10000, [0.5]], // el hueco entero es menor de 1 €: no hay cuota anterior
            [3400, 10000, [34]]
        ]) assert.deepEqual(cuotas(hueco, sug).cuotas, esperado, hueco + '/' + sug);
        assert.deepEqual(calcularCuotasPlan(100.01, [], 100).cuotas, [100, 0.01], 'los demás caminos no cambian');
    });

    test('tope de 1.200: total de pagos del anticipo aquí; solo cuotas nuevas al planificar', () => {
        assert.equal(MAXIMO_PAGOS, 1200);
        assert.equal(cuotas(1000, 1000, 1199).superaLimite, false);
        assert.equal(cuotas(1100, 1000, 1199).superaLimite, true);
        assert.equal(cuotas(1050, 1000, 1199).superaLimite, false, 'el resto unido no cuenta como pago');
        assert.equal(cuotas(1, 1000, 1200).superaLimite, true);
        assert.equal(cuotas(1200 * 1000, 1000, 0).superaLimite, false);
        assert.equal(cuotas(1200 * 1000 + 100, 1000, 0).superaLimite, true);
        assert.equal(calcularCuotasPlan(12000, [], 10, MAXIMO_PAGOS).superaLimite, false);
        assert.equal(calcularCuotasPlan(12000.01, [], 10, MAXIMO_PAGOS).superaLimite, true);
    });
});

/** Combinaciones del arnés: sugerido, periodicidad, forma del plan, descuadre previo y edición. */
function* combinaciones() {
    const transiciones = [['pendiente', 'pendiente'], ['pendiente', 'pagado'], ['pagado', 'pagado'], ['pagado', 'pendiente'], ['pendiente', 'cancelado'], ['cancelado', 'pendiente'], ['cancelado', 'pagado']];
    for (const sug of [null, 0, 1, 1000, 3333, 10000]) for (const per of [true, false]) for (const importe of [1000, 3333, 10000]) for (const k of [0, 1, 2, 9]) for (const forma of k ? ['iguales', 'alta', 'baja'] : ['iguales']) {
        const post = Array.from({ length: k }, (_, i) => (forma === 'alta' && i === 0 ? importe * 2 : forma === 'baja' && i === k - 1 ? Math.floor(importe / 3) : importe));
        for (const anteriores of [0, 1, 2]) for (const pagOtros of [0, 6600]) for (const descuadre of [0, 1, -3, -1600, 5000, 25000]) for (const [estadoPrevio, estado] of transiciones) {
            const cancelacion = estadoPrevio === 'cancelado' || estado === 'cancelado';
            const otros = Array(anteriores).fill(importe);
            const orig = pagOtros + suma(otros) + (estadoPrevio === 'cancelado' ? 0 : importe) + suma(post) + descuadre;
            if (orig < 0) continue;
            for (const nuevo of cancelacion ? [importe] : [1, importe - 3, importe - Math.floor(importe / 2), importe + 3, importe * 2, importe * 4]) {
                yield { sug, per, previo: importe, nuevo, post, otros, pagOtros, orig, descuadre, estadoPrevio, estado, cancelacion };
            }
        }
    }
}

describe('F-82: arnés de combinaciones', () => {
    /** Posteriores tras la edición con el comportamiento de b91f5a8 (pushPago incluido); null si no recalculaba. */
    const antes = (c) => {
        if (c.cancelacion || c.post.length === 0 || (c.estado === 'pagado' && c.descuadre !== 0)) return null;
        return repartoAnterior({
            previousImporte: euros(c.previo),
            newImporte: euros(c.nuevo),
            pendienteTotal: euros(c.orig - c.pagOtros - (c.estado === 'pagado' ? c.nuevo : 0)),
            pagoSugerido: c.sug === null ? null : euros(c.sug),
            pendientesPosteriores: c.post.map((x, id) => ({ id, importe: euros(x) })),
            sumaOtrosPendientes: euros(suma(c.otros) + (c.estado === 'pendiente' ? c.nuevo : 0))
        }).pagosFinales.map((p) => p.importeC);
    };

    test('todo caso queda conciliado salvo las excepciones declaradas, y las propiedades se cumplen', (t) => {
        const previo = { concilia: 0, falta: 0, sobra: 0 };
        const nuevo = { concilia: 0, conCuotasNuevas: 0, sinPlanificar: 0, sobrante: 0, supera: 0, tope: 0 };
        for (const c of combinaciones()) {
            const colocado = c.pagOtros + suma(c.otros) + (c.estado === 'cancelado' ? 0 : c.nuevo);
            const hoy = c.orig - colocado - suma(antes(c) ?? c.post);
            previo[hoy === 0 ? 'concilia' : hoy > 0 ? 'falta' : 'sobra'] += 1;

            const r = conciliar(c);
            const maximo = c.orig - c.pagOtros - suma(c.otros);
            if (r.rechazo) {
                exigir(c.estado !== 'cancelado' && c.nuevo > maximo && r.rechazo.maximoC === maximo, 'rechazo', c);
                nuevo.supera += 1;
                continue;
            }
            exigir(c.estado === 'cancelado' || c.nuevo <= maximo, 'debía rechazarse', c);
            const fin = finales(c, r);
            exigir(r.ajustes.every((a) => a.id >= 300 && a.nuevoC !== a.anteriorC && Number.isInteger(a.nuevoC) && a.nuevoC >= 0), 'solo cambian posteriores', c, r);
            if (c.sug) exigir(fin.every((x, i) => x <= c.post[i] || 2 * x <= 3 * c.sug), 'límite de 1,5', c, fin);
            exigir(c.orig - colocado - suma(fin) === r.porCrearC + r.sinPlanificarC - r.sobranteC, 'la suma cuadra', c, r);
            if (c.orig - colocado - suma(c.post) > 0) exigir(fin.every((x) => x > 0), 'si falta importe no se elimina nada', c, fin);
            if (r.sinPlanificarC) exigir((!c.sug || !c.per) && r.porCrearC === 0, 'D6', c, r);
            if (r.sobranteC) exigir(c.estado === 'cancelado' && fin.every((x) => x === 0), 'N1', c, r);
            if (r.porCrearC) {
                exigir(c.sug && c.per && r.ajustes.length === 0, 'D3: todo el hueco a cuotas nuevas', c, r);
                const plan = calcularCuotasConciliacion(euros(r.porCrearC), [], euros(c.sug), c.post.length + c.otros.length + 2);
                if (plan.superaLimite) {
                    exigir(r.porCrearC > 1000 * c.sug, 'tope', c);
                    nuevo.tope += 1;
                    continue;
                }
                exigir(suma(plan.cuotas.map(aCentimos)) === r.porCrearC && plan.cuotas.every((x) => x > 0 && 2 * aCentimos(x) <= 3 * c.sug), 'cuotas nuevas', c, plan);
            }
            nuevo[r.sinPlanificarC ? 'sinPlanificar' : r.sobranteC ? 'sobrante' : r.porCrearC ? 'conCuotasNuevas' : 'concilia'] += 1;
        }
        t.diagnostic('antes: ' + JSON.stringify(previo));
        t.diagnostic('después: ' + JSON.stringify(nuevo));
        assert.deepEqual(Object.values(nuevo).every((n) => n > 0), true, 'el arnés alcanza todas las categorías');
        assert.equal(suma(Object.values(previo)), suma(Object.values(nuevo)));
    });

    test('diferencial: donde hoy se recalcula, el resultado es idéntico fuera de los casos declarados', (t) => {
        const cuenta = { identicos: 0, supera: 0, sinHueco: 0, resto: 0, limite: 0 };
        const distintos = { supera: 0, sinHueco: 0, resto: 0, limite: 0 };
        for (const c of combinaciones()) {
            const hoy = antes(c);
            if (!hoy) continue;
            const maximo = c.orig - c.pagOtros - suma(c.otros);
            const r = conciliar(c);
            // Cada categoría se decide con el resultado de hoy o con las definiciones, no con la función nueva
            const categoria =
                c.nuevo > maximo ? 'supera' // D7
                : maximo - c.nuevo === suma(c.post) ? 'sinHueco' // el plan ya cuadra con el importe nuevo: no se toca
                : hoy.some((x, i) => x <= 1 && c.post[i] > 1) ? 'resto' // N2: hoy agota una cuota y la deja en 0,01 € (0,00 € con sugerido 0)
                : c.sug && hoy.some((x, i) => x > c.post[i] && 2 * x > 3 * c.sug) ? 'limite' // D3 y N3
                : 'identicos';
            cuenta[categoria] += 1;
            const igual = !r.rechazo && r.porCrearC + r.sinPlanificarC + r.sobranteC === 0 && JSON.stringify(finales(c, r)) === JSON.stringify(hoy);
            if (categoria === 'identicos') exigir(igual, 'cambia fuera de lo declarado', c, hoy, r);
            else if (!igual) distintos[categoria] += 1;
        }
        t.diagnostic('casos: ' + JSON.stringify(cuenta) + ' · distintos de hoy: ' + JSON.stringify(distintos));
        assert.ok(cuenta.identicos > 10000 && Object.values(distintos).every((n) => n > 0), JSON.stringify([cuenta, distintos]));
        assert.equal(distintos.limite, cuenta.limite);
        assert.equal(deCentimos(1), 0.01);
    });
});
