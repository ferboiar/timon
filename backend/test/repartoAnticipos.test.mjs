/* global BigInt */
// Pruebas unitarias puras (sin BD) para backend/src/utils/repartoAnticipos.mjs (F-80, DC-94).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import {
    aCentimos,
    calcularAjustesTrasBorrado,
    calcularCuotasPlan,
    calcularRepartoEquitativo,
    calcularRepartoPostEdicion,
    deCentimos,
    importeCambiaCentimos,
    planCuadraCentimos
} from '../src/utils/repartoAnticipos.mjs';

const goldenMaster = JSON.parse(fs.readFileSync(new URL('./fixtures/repartoAnticiposGoldenMaster.json', import.meta.url), 'utf8'));

/**
 * Referencia escrita de forma INDEPENDIENTE usando aritmética BigInt exacta en céntimos
 * (sin compartir implementación ni helpers con repartoAnticipos.mjs) para verificar invariantes.
 */
function aCentimosBigInt(valor) {
    const texto = typeof valor === 'number' ? valor.toFixed(2) : String(valor).trim();
    const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(texto);
    if (!m) throw new Error('Valor no decimal: ' + texto);
    const signo = m[1] === '-' ? -1n : 1n;
    const ent = BigInt(m[2]);
    const dec = BigInt((m[3] || '').padEnd(2, '0'));
    return signo * (ent * 100n + dec);
}

function verificarInvariantesPostEdicion({ previousImporte, newImporte, pendienteTotal, pagoSugerido, pendientesPosteriores, sumaOtrosPendientes }, resultado) {
    const prevC = aCentimosBigInt(previousImporte);
    const newC = aCentimosBigInt(newImporte);
    const pendC = aCentimosBigInt(pendienteTotal);
    const otrosC = aCentimosBigInt(sumaOtrosPendientes);
    const k = BigInt(pendientesPosteriores.length);

    if (prevC === newC) {
        assert.equal(resultado.sinCambio, true);
        assert.equal(resultado.ajustes.length, 0);
        return;
    }

    assert.equal(resultado.sinCambio, false);

    if (k === 0n) {
        assert.equal(resultado.sinPosteriores, true);
        assert.equal(resultado.ajustes.length, 0);
        assert.equal(BigInt(resultado.descuadreCentimos), pendC - otrosC);
        return;
    }

    assert.equal(resultado.sinPosteriores, false);
    assert.equal(resultado.pagosFinales.length, pendientesPosteriores.length);

    // Ningún pago posterior por debajo de 0,01 € (1 céntimo), y los ids/orden se conservan
    let sumaPosterioresC = 0n;
    for (let i = 0; i < pendientesPosteriores.length; i++) {
        assert.equal(resultado.pagosFinales[i].id, pendientesPosteriores[i].id);
        const impC = aCentimosBigInt(resultado.pagosFinales[i].importe);
        assert.ok(impC >= 1n, `cuota ${i} < 0,01 €: ${impC}`);
        assert.equal(BigInt(resultado.pagosFinales[i].importeC), impC);
        sumaPosterioresC += impC;
    }

    const objetivoPosterioresC = pendC - otrosC;
    const esPosible = objetivoPosterioresC >= k;

    if (esPosible) {
        assert.equal(resultado.conciliado, true, `debe conciliar cuando T=${objetivoPosterioresC} >= k=${k}`);
        assert.equal(resultado.descuadreCentimos, 0);
        assert.equal(sumaPosterioresC + otrosC, pendC);
    } else {
        assert.equal(resultado.conciliado, false, `imposible cuando T=${objetivoPosterioresC} < k=${k}`);
        // Cuando es imposible conciliar (T < k), todas las cuotas posteriores quedan en el mínimo de 0,01 €
        for (const pf of resultado.pagosFinales) {
            assert.equal(pf.importeC, 1, 'en T < k todas las posteriores deben bajar al mínimo 0,01 €');
        }
        assert.equal(BigInt(resultado.descuadreCentimos), pendC - (otrosC + k));
    }

    // Determinismo: segunda llamada idéntica produce el mismo resultado
    const rep = calcularRepartoPostEdicion({ previousImporte, newImporte, pendienteTotal, pagoSugerido, pendientesPosteriores, sumaOtrosPendientes });
    assert.deepEqual(resultado, rep);
}

test('Golden Master (300 casos de main@36106e2): idéntico donde el algoritmo previo ya conciliaba', () => {
    assert.equal(goldenMaster.casos.length, 300);
    for (const caso of goldenMaster.casos) {
        const res = calcularRepartoPostEdicion(caso.entrada);
        assert.equal(res.conciliado, true, `${caso.id}: debe conciliar`);
        assert.deepEqual(
            res.pagosFinales.map((p) => p.importe),
            caso.esperado.pagosFinales,
            `Divergencia Golden Master en ${caso.id} (${caso.descripcion})`
        );
    }
});

test('aCentimos y deCentimos: conversión exacta DECIMAL(10,2), -0 y rechazos', () => {
    assert.equal(aCentimos('0.00'), 0);
    assert.equal(aCentimos('-0.00'), 0);
    assert.equal(aCentimos('0.01'), 1);
    assert.equal(aCentimos('99999999.99'), 9999999999);
    assert.equal(aCentimos('-99999999.99'), -9999999999);
    assert.equal(aCentimos(100.01), 10001);
    assert.equal(deCentimos(9999999999), 99999999.99);
    assert.equal(Object.is(deCentimos(-0), -0), false);
    assert.throws(() => aCentimos(null), TypeError);
    assert.throws(() => aCentimos(''), TypeError);
    assert.throws(() => aCentimos(NaN), TypeError);
});

test('H1 (D-3): importeCambiaCentimos y guarda interna de calcularRepartoPostEdicion con ±0,01 €', () => {
    for (const [a, b] of [
        [10.0, 10.01],
        [100.01, 100.02],
        [0.02, 0.03],
        [50.0, 49.99]
    ]) {
        assert.equal(importeCambiaCentimos(a, b), true, `${a} -> ${b}`);
        const res = calcularRepartoPostEdicion({
            previousImporte: a,
            newImporte: b,
            pendienteTotal: deCentimos(aCentimos(a) * 3),
            pagoSugerido: a,
            pendientesPosteriores: [
                { id: 2, importe: a },
                { id: 3, importe: a }
            ],
            sumaOtrosPendientes: b
        });
        assert.equal(res.sinCambio, false);
        assert.equal(res.conciliado, true);
    }

    // Sin cambio real: guarda interna retorna sinCambio=true
    assert.equal(importeCambiaCentimos('10.00', 10), false);
    const sinCambio = calcularRepartoPostEdicion({
        previousImporte: '10.00',
        newImporte: 10,
        pendienteTotal: 30,
        pagoSugerido: 10,
        pendientesPosteriores: [{ id: 2, importe: 10 }],
        sumaOtrosPendientes: 10
    });
    assert.equal(sinCambio.sinCambio, true);
    assert.deepEqual(sinCambio.ajustes, []);
});

test('H2 (D-4): planCuadraCentimos exige igualdad exacta en 0 céntimos', () => {
    assert.equal(planCuadraCentimos('30.00', '30.00'), true);
    assert.equal(planCuadraCentimos('30.02', '30.01'), false);
    assert.equal(planCuadraCentimos('300.02', '300.01'), false);
    assert.equal(planCuadraCentimos('300.01', '300.00'), false);
    assert.equal(planCuadraCentimos('10.02', '10.01'), false);
});

test('Casos #344 y bordes adversariales (un solo pago, 0,01 €, sobre sugerido, DECIMAL(10,2), dos ediciones)', () => {
    // #344 baja y sube
    const baja = calcularRepartoPostEdicion({
        previousImporte: 100,
        newImporte: 99.97,
        pendienteTotal: 300,
        pagoSugerido: 100,
        pendientesPosteriores: [
            { id: 2, importe: 100 },
            { id: 3, importe: 100 }
        ],
        sumaOtrosPendientes: 99.97
    });
    assert.deepEqual(
        baja.pagosFinales.map((p) => p.importe),
        [100.01, 100.02]
    );
    assert.equal(baja.conciliado, true);

    const sube = calcularRepartoPostEdicion({
        previousImporte: 100,
        newImporte: 100.03,
        pendienteTotal: 300,
        pagoSugerido: 100,
        pendientesPosteriores: [
            { id: 2, importe: 100 },
            { id: 3, importe: 100 }
        ],
        sumaOtrosPendientes: 100.03
    });
    assert.deepEqual(
        sube.pagosFinales.map((p) => p.importe),
        [99.99, 99.98]
    );
    assert.equal(sube.conciliado, true);

    // Un solo pago pendiente (k=0)
    const k0 = calcularRepartoPostEdicion({
        previousImporte: 10,
        newImporte: 8,
        pendienteTotal: 10,
        pagoSugerido: 10,
        pendientesPosteriores: [],
        sumaOtrosPendientes: 8
    });
    assert.equal(k0.sinPosteriores, true);
    assert.equal(k0.conciliado, false);
    assert.equal(k0.descuadreCentimos, 200);

    // Imposible T < k con cuota intermedia alta ([0.01, 0.50, 0.01] -> 1º a 0.51)
    const imp = calcularRepartoPostEdicion({
        previousImporte: 0.01,
        newImporte: 0.51,
        pendienteTotal: 0.52,
        pagoSugerido: 1,
        pendientesPosteriores: [
            { id: 2, importe: 0.5 },
            { id: 3, importe: 0.01 }
        ],
        sumaOtrosPendientes: 0.51
    });
    assert.equal(imp.conciliado, false);
    assert.deepEqual(
        imp.pagosFinales.map((p) => p.importe),
        [0.01, 0.01]
    );

    // Extremos DECIMAL(10,2)
    const maxDec = calcularRepartoPostEdicion({
        previousImporte: 50000000,
        newImporte: 49999999.97,
        pendienteTotal: 99999999.99,
        pagoSugerido: 50000000,
        pendientesPosteriores: [
            { id: 2, importe: 25000000 },
            { id: 3, importe: 24999999.99 }
        ],
        sumaOtrosPendientes: 49999999.97
    });
    assert.equal(maxDec.conciliado, true);
    assert.deepEqual(
        maxDec.pagosFinales.map((p) => p.importe),
        [25000000, 25000000.02]
    );
});

test('calcularCuotasPlan: límite exacto de 1200 cuotas en enteros (2412/2,01 vs 2412,01/2,01)', () => {
    const ok = calcularCuotasPlan(2412, [], 2.01, 1200);
    assert.equal(ok.sugeridoValido, true);
    assert.equal(ok.superaLimite, false);
    assert.equal(ok.cuotas.length, 1200);
    assert.equal(
        ok.cuotas.reduce((s, c) => s + aCentimos(c), 0),
        241200
    );

    const excede = calcularCuotasPlan(2412.01, [], 2.01, 1200);
    assert.equal(excede.sugeridoValido, true);
    assert.equal(excede.superaLimite, true);
    assert.deepEqual(excede.cuotas, []);
});

test('calcularAjustesTrasBorrado y calcularRepartoEquitativo', () => {
    const aj = calcularAjustesTrasBorrado(30, 10, [
        { id: 1, importe: 5 },
        { id: 2, importe: 10 }
    ]);
    assert.equal(aj.restanteInicialC, 1500);
    assert.equal(aj.restanteFinalC, 1000);
    assert.deepEqual(aj.ajustes.map((a) => [a.id, a.nuevoImporte]), [[1, 10]]);

    const eq7 = calcularRepartoEquitativo(1000, 7);
    assert.deepEqual(eq7, [142.86, 142.86, 142.86, 142.86, 142.86, 142.85, 142.85]);
    assert.equal(
        eq7.reduce((s, v) => s + aCentimos(v), 0),
        100000
    );

    const eq3 = calcularRepartoEquitativo(100, 3);
    assert.deepEqual(eq3, [33.34, 33.33, 33.33]);
    assert.equal(
        eq3.reduce((s, v) => s + aCentimos(v), 0),
        10000
    );

    assert.deepEqual(calcularRepartoEquitativo(100, 0), []);
    assert.deepEqual(calcularRepartoEquitativo(-10, 3), [-3.34, -3.33, -3.33]);
});

test('Prueba exhaustiva diferencial con referencia BigInt independiente', () => {
    const inicio = performance.now();
    const formas = [
        [100],
        [100, 100],
        [100, 100, 100],
        [1, 50, 1],
        [100, 50, 150],
        [100, 150, 50],
        [100, 150, 150],
        [3333, 3333, 3333, 1],
        [100, 100, 100, 100, 100]
    ];
    const deltas = [-500, -103, -50, -3, -2, -1, 0, 1, 2, 3, 50, 103, 500];
    let casos = 0;

    for (const f of formas) {
        const sumaF = f.reduce((s, v) => s + v, 0);
        for (const sugC of [100, null]) {
            for (let idxEdit = 0; idxEdit < f.length; idxEdit++) {
                for (const nuevoPagado of [false, true]) {
                    for (const delta of deltas) {
                        const newImpC = f[idxEdit] + delta;
                        if (newImpC < 1) continue;
                        casos++;
                        const anteriores = f.slice(0, idxEdit);
                        const posteriores = f.slice(idxEdit + 1).map((v, i) => ({ id: idxEdit + 2 + i, importe: deCentimos(v) }));
                        const otrosC = anteriores.reduce((s, v) => s + v, 0) + (nuevoPagado ? 0 : newImpC);
                        const pendC = sumaF - (nuevoPagado ? newImpC : 0);
                        const entrada = {
                            previousImporte: deCentimos(f[idxEdit]),
                            newImporte: deCentimos(newImpC),
                            pendienteTotal: deCentimos(pendC),
                            pagoSugerido: sugC === null ? null : deCentimos(sugC),
                            pendientesPosteriores: posteriores,
                            sumaOtrosPendientes: deCentimos(otrosC)
                        };
                        const res = calcularRepartoPostEdicion(entrada);
                        verificarInvariantesPostEdicion(entrada, res);
                    }
                }
            }
        }
    }

    // Cuadrícula de calcularRepartoEquitativo con verificación BigInt independiente
    for (let c = 1; c <= 300; c++) {
        for (let n = 1; n <= 10; n++) {
            casos++;
            const arr = calcularRepartoEquitativo(deCentimos(c), n);
            assert.equal(arr.length, n);
            let suma = 0n;
            let min = BigInt(c);
            let max = 0n;
            for (const x of arr) {
                const xb = aCentimosBigInt(x);
                suma += xb;
                if (xb < min) min = xb;
                if (xb > max) max = xb;
            }
            assert.equal(suma, BigInt(c));
            assert.ok(max - min <= 1n);
        }
    }

    const duracionMs = Math.round((performance.now() - inicio) * 100) / 100;
    console.log(`# exhaustiva independiente BigInt: ${casos} casos verificados en ${duracionMs} ms`);
    assert.ok(casos > 4000);
});
