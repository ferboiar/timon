// F-58 (#116): invariantes del plan de pagos de Anticipos.
// ======================================================================
//
// Sobre una base `_test` propia creada de cero con todas las migraciones comprueba, sin cambiar el algoritmo:
//
// - La generación del plan (`pushAdvance` y `recalculatePaymentPlan`) deja la suma de los pagos pendientes igual al
//   importe pendiente, también cuando el pago sugerido no divide el importe en céntimos exactos (100,00 € en cuotas de
//   33,33 €), y ninguna cuota queda a 0,00 € (F-36).
// - La edición de un pago pendiente (`pushPago` → `recalculatePostEditPayments`) reparte la diferencia entre los
//   pendientes posteriores: sube primero las cuotas por debajo del sugerido, reparte enteros y céntimos, y hace el
//   ajuste final sobre el último pendiente, nunca sobre el pago editado (F-62).
// - La reducción topa en 0,01 € por cuota y el ajuste final exige una discrepancia mayor que un céntimo. Cuando no se
//   cumple, el plan no concilia: la prueba afirma el comportamiento observado y lo explica, porque está documentado en
//   `doc/db/db_utilsAdv.md` («no es una garantía incondicional de conciliación»). F-58 no cambia el algoritmo.
// - Una edición que deja el pago pagado reparte solo si el plan cuadraba antes (DC-40).
// - `handlePaymentDeletion` con `redistribuir = true` completa el plan tras el borrado (DC-12).
//
// El caso de fecha e importe nuevos en la misma petición es de F-62 y ya se cubre en `repartoPagoEditado.test.mjs`:
// aquí no se repite.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { abrirBaseConservada } from '../../scripts/basePruebas.mjs';

const PROPIETARIO = 58;

let basePruebas;
let db;
let cerrarPool;
let pushAdvance;
let pushPago;
let recalculatePaymentPlan;
let recalculatePendingPayments;
let handlePaymentDeletion;

/** Fecha como texto YYYY-MM-DD (la conexión de la prueba pide los DATE como texto). */
function textoFecha(valor) {
    return valor instanceof Date ? valor.toISOString().slice(0, 10) : String(valor ?? '').slice(0, 10);
}

/** Importe con dos decimales, sin los residuos de coma flotante ni el texto de DECIMAL. */
const centimos = (valor) => Number(Number(valor).toFixed(2));

/**
 * Crea un anticipo por la vía pública (`pushAdvance`) con periodicidad y pago sugerido, de modo que su plan lo genere
 * `generarPlanDePagos` como en la aplicación. Devuelve el id del anticipo.
 */
async function anticipoConPlan({ concepto, importeOriginal, pagoSugerido, periodicidad = 'mensual', fechaInicio = '2026-01-01' }) {
    const id = await pushAdvance(null, concepto, importeOriginal, pagoSugerido, fechaInicio, null, null, 'activo', PROPIETARIO, periodicidad, PROPIETARIO);
    return Number(id);
}

/** Siembra un anticipo con importes de cuota fijados a mano (mismo patrón que repartoPagoEditado.test.mjs). */
async function sembrarAnticipo({ concepto, importeOriginal, pagoSugerido, periodicidad = 'mensual', pagos }) {
    const [anticipo] = await db.execute(
        "INSERT INTO anticipos (concepto, importe_original, pago_sugerido, fecha_inicio, estado, cuenta_origen_id, periodicidad, propietario_id) VALUES (?, ?, ?, '2026-01-01', 'activo', ?, ?, ?)",
        [concepto, importeOriginal, pagoSugerido, PROPIETARIO, periodicidad, PROPIETARIO]
    );

    const pagoIds = [];
    for (const [importe, fecha] of pagos) {
        const [pago] = await db.execute("INSERT INTO anticipos_pagos (anticipo_id, importe, fecha, tipo, estado, cuenta_destino_id) VALUES (?, ?, ?, 'regular', 'pendiente', ?)", [
            anticipo.insertId,
            importe,
            fecha,
            PROPIETARIO
        ]);
        pagoIds.push(Number(pago.insertId));
    }

    return { anticipoId: Number(anticipo.insertId), pagoIds };
}

/** Pagos del anticipo en orden de fecha (el que usa el algoritmo como «posteriores»). */
async function leerPagos(anticipoId) {
    const [filas] = await db.execute('SELECT id, importe, fecha, estado FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha ASC, id ASC', [anticipoId]);
    return filas;
}

async function leerAnticipo(anticipoId) {
    const [[fila]] = await db.execute('SELECT importe_original, pago_sugerido, fecha_fin_prevista FROM anticipos WHERE id = ?', [anticipoId]);
    return fila;
}

/** Importe pendiente derivado del anticipo, con la misma fórmula que la capa de datos (DC-38). */
async function importePendiente(anticipoId) {
    const [[fila]] = await db.execute(
        "SELECT ROUND(a.importe_original - COALESCE((SELECT SUM(p.importe) FROM anticipos_pagos p WHERE p.anticipo_id = a.id AND p.estado = 'pagado'), 0), 2) AS pendiente FROM anticipos a WHERE a.id = ?",
        [anticipoId]
    );
    return centimos(fila.pendiente);
}

/** Suma de los pagos pendientes del anticipo. */
async function sumaPendientes(anticipoId) {
    const [[fila]] = await db.execute("SELECT COALESCE(SUM(importe), 0) AS suma FROM anticipos_pagos WHERE anticipo_id = ? AND estado = 'pendiente'", [anticipoId]);
    return centimos(fila.suma);
}

const importes = (pagos) => pagos.map((pago) => centimos(pago.importe));
const fechas = (pagos) => pagos.map((pago) => textoFecha(pago.fecha));

/** Afirma que la suma de los pagos pendientes iguala el importe pendiente del anticipo. */
async function assertCuadra(anticipoId, mensaje) {
    const suma = await sumaPendientes(anticipoId);
    const pendiente = await importePendiente(anticipoId);
    assert.equal(suma, pendiente, `${mensaje}: la suma de los pagos pendientes (${suma}) debe igualar el importe pendiente (${pendiente})`);
}

/** Edita un pago existente por la vía pública (`pushPago`), con el estado indicado. */
async function editarPago({ anticipoId, pagoId, importe, fecha, estado = 'pendiente' }) {
    await pushPago(pagoId, anticipoId, importe, fecha, 'regular', null, estado, PROPIETARIO);
}

before(async () => {
    basePruebas = await abrirBaseConservada({ sufijo: 'f58', extrasConexion: { dateStrings: ['DATE'] } });
    db = basePruebas.db;

    await db.execute("INSERT INTO users (id, username, email, password, rol) VALUES (?, 'f58_user', 'f58_user@example.test', 'x', 'user')", [PROPIETARIO]);
    await db.execute("INSERT INTO cuentas (id, nombre, tipo, iban, propietario_id) VALUES (?, 'Cuenta F58', 'corriente', 'ES0000000000000000000058', ?)", [PROPIETARIO, PROPIETARIO]);

    Object.assign(process.env, basePruebas.entorno);

    ({ closePool: cerrarPool } = await import('../src/db/db_connection.mjs'));
    ({ pushAdvance, pushPago, recalculatePaymentPlan, recalculatePendingPayments, handlePaymentDeletion } = await import('../src/db/db_utilsAdv.mjs'));
});

after(async () => {
    if (cerrarPool) await cerrarPool();
    if (basePruebas) await basePruebas.cerrar();
});

// ---------------------------------------------------------------------------------------------------------------
// Generación del plan (pushAdvance, recalculatePaymentPlan)
// ---------------------------------------------------------------------------------------------------------------

test('100,00 € en cuotas de 33,33 € deja la última en 0,01 y suma el importe pendiente', async () => {
    const anticipoId = await anticipoConPlan({ concepto: 'f58 centimos 3333', importeOriginal: 100, pagoSugerido: 33.33 });

    const pagos = await leerPagos(anticipoId);
    assert.deepEqual(importes(pagos), [33.33, 33.33, 33.33, 0.01]);
    assert.deepEqual(fechas(pagos), ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01']);
    assert.equal(textoFecha((await leerAnticipo(anticipoId)).fecha_fin_prevista), '2026-04-01');
    await assertCuadra(anticipoId, 'plan de céntimos indivisibles');
});

test('100,00 € en cuotas de 33,34 € reparte el céntimo de la última y no deja cuotas a cero', async () => {
    const anticipoId = await anticipoConPlan({ concepto: 'f58 centimos 3334', importeOriginal: 100, pagoSugerido: 33.34 });

    const pagos = await leerPagos(anticipoId);
    assert.deepEqual(importes(pagos), [33.34, 33.34, 33.32]);
    assert.deepEqual(fechas(pagos), ['2026-01-01', '2026-02-01', '2026-03-01']);
    await assertCuadra(anticipoId, 'plan en tres cuotas');
});

test('recalculatePaymentPlan vuelve a colocar el hueco que deja un borrado sin reparto', async () => {
    const anticipoId = await anticipoConPlan({ concepto: 'f58 recalcular', importeOriginal: 100, pagoSugerido: 30 });

    const iniciales = await leerPagos(anticipoId);
    assert.deepEqual(importes(iniciales), [30, 30, 30, 10]);
    await assertCuadra(anticipoId, 'plan inicial');

    await handlePaymentDeletion(iniciales[3].id, false);
    assert.equal(await sumaPendientes(anticipoId), 90);

    await recalculatePaymentPlan(anticipoId);

    const tras = await leerPagos(anticipoId);
    assert.deepEqual(importes(tras), [30, 30, 30, 10]);
    assert.deepEqual(fechas(tras), ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01']);
    await assertCuadra(anticipoId, 'plan recalculado');
});

// ---------------------------------------------------------------------------------------------------------------
// Edición de un pago pendiente (pushPago → recalculatePostEditPayments)
// ---------------------------------------------------------------------------------------------------------------

test('bajar un pago pendiente sube primero las cuotas por debajo del sugerido', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 escalon',
        importeOriginal: 30,
        pagoSugerido: 10,
        pagos: [[10, '2026-02-01'], [5, '2026-03-01'], [15, '2026-04-01']]
    });
    await assertCuadra(anticipoId, 'plan de partida cuadrado');

    // La diferencia de 4,00 € cabe en el escalón: la cuota de 5,00 sube hasta el sugerido y las demás no se tocan.
    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 6, fecha: '2026-02-01' });

    assert.deepEqual(importes(await leerPagos(anticipoId)), [6, 9, 15]);
    await assertCuadra(anticipoId, 'escalón hasta el sugerido');
});

test('si el escalón no consume la diferencia, el resto se reparte entre todos los posteriores', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 escalon y resto',
        importeOriginal: 30,
        pagoSugerido: 10,
        pagos: [[10, '2026-02-01'], [5, '2026-03-01'], [15, '2026-04-01']]
    });

    // Diferencia de 8,00 €: 5,00 llevan la cuota de 5,00 hasta el sugerido y los 3,00 restantes se reparten a partes
    // iguales entre las dos posteriores (1,00 cada una más 1,00 de resto a la primera por fecha). La última supera el
    // sugerido: el reparto residual no lo respeta, como ya documenta doc/db/db_utilsAdv.md.
    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 2, fecha: '2026-02-01' });

    assert.deepEqual(importes(await leerPagos(anticipoId)), [2, 12, 16]);
    await assertCuadra(anticipoId, 'escalón y reparto del resto');
});

test('subir un pago pendiente reduce a partes iguales las cuotas que no superan el sugerido', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 reduccion igual',
        importeOriginal: 30,
        pagoSugerido: 10,
        pagos: [[10, '2026-02-01'], [10, '2026-03-01'], [10, '2026-04-01']]
    });

    // Diferencia de -6,00 €: ninguna cuota supera el sugerido, así que se reparte 3,00 a cada posterior.
    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 16, fecha: '2026-02-01' });

    assert.deepEqual(importes(await leerPagos(anticipoId)), [16, 7, 7]);
    await assertCuadra(anticipoId, 'reducción a partes iguales');
});

test('subir un pago pendiente reduce antes las cuotas que superan el sugerido', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 reduccion alta',
        importeOriginal: 30,
        pagoSugerido: 10,
        pagos: [[10, '2026-02-01'], [15, '2026-03-01'], [5, '2026-04-01']]
    });

    // Los 4,00 € de aumento salen íntegros de la cuota de 15,00, que baja hasta 11,00 y sigue por encima del sugerido;
    // la de 5,00 no se toca.
    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 14, fecha: '2026-02-01' });

    assert.deepEqual(importes(await leerPagos(anticipoId)), [14, 11, 5]);
    await assertCuadra(anticipoId, 'reducción de la cuota alta');
});

// ---------------------------------------------------------------------------------------------------------------
// Límites del reparto: enteros y céntimos, mínimo de 0,01 y ajuste final
// ---------------------------------------------------------------------------------------------------------------

test('el reparto de céntimos coloca el residuo exacto de 0,01 en el último pendiente (F-80, actualiza F-58)', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 residuo centimo',
        importeOriginal: 34,
        pagoSugerido: 10,
        pagos: [[10, '2026-02-01'], [12, '2026-03-01'], [12, '2026-04-01']]
    });
    await assertCuadra(anticipoId, 'plan de partida cuadrado');

    // Diferencia de 1,03 €: el reparto da 1,00 y un céntimo a cada posterior (1,02) y el ajuste final exacto (F-80,
    // DC-94) coloca el céntimo restante en el último pendiente (D-1a), conciliando a 34,00 €.
    // (En F-58 se afirmaba 33,99 € como comportamiento observado antes de corregir F-80.)
    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 8.97, fecha: '2026-02-01' });

    assert.deepEqual(importes(await leerPagos(anticipoId)), [8.97, 13.01, 12.02]);
    await assertCuadra(anticipoId, 'residuo exacto de 0,01 conciliado');
});

test('la reducción topa en 0,01 por cuota y deja el plan descuadrado (frontera matemática D-2a, F-58)', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 minimo centimo',
        importeOriginal: 10,
        pagoSugerido: 3,
        pagos: [[4, '2026-02-01'], [3, '2026-03-01'], [3, '2026-04-01']]
    });
    await assertCuadra(anticipoId, 'plan de partida cuadrado');

    // La diferencia de -16,00 € supera de largo los 6,00 € que suman las dos cuotas posteriores: es matemáticamente
    // imposible conciliar con mínimo de 0,01 € por cuota (T = -10,00 € < k = 2 céntimos). Se conserva idéntico (D-2a).
    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 20, fecha: '2026-02-01' });

    assert.deepEqual(importes(await leerPagos(anticipoId)), [20, 0.01, 0.01]);
    assert.equal(await sumaPendientes(anticipoId), 20.02);
    assert.equal(await importePendiente(anticipoId), 10);
});

test('el ajuste final coloca los céntimos que sobran en el último pago pendiente', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 ajuste final',
        importeOriginal: 30,
        pagoSugerido: 10,
        pagos: [[10, '2026-02-01'], [10, '2026-03-01'], [10, '2026-04-01']]
    });

    // Diferencia de 0,05 €: un céntimo a cada posterior (0,02) y el ajuste final suma los 0,03 restantes al último
    // pendiente por fecha, no al pago editado (F-62).
    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 9.95, fecha: '2026-02-01' });

    assert.deepEqual(importes(await leerPagos(anticipoId)), [9.95, 10.01, 10.04]);
    await assertCuadra(anticipoId, 'ajuste final en el último pendiente');
});

// ---------------------------------------------------------------------------------------------------------------
// Edición que deja el pago pagado (DC-40)
// ---------------------------------------------------------------------------------------------------------------

test('pasar a pagado con el plan cuadrado reparte entre los demás pendientes (DC-40)', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 pagado cuadrado',
        importeOriginal: 30,
        pagoSugerido: 10,
        pagos: [[10, '2026-02-01'], [10, '2026-03-01'], [10, '2026-04-01']]
    });
    await assertCuadra(anticipoId, 'plan de partida cuadrado');

    // El plan cuadraba antes: la diferencia de -5,00 € se reparte entre las dos posteriores.
    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 15, fecha: '2026-02-01', estado: 'pagado' });

    const pagos = await leerPagos(anticipoId);
    assert.deepEqual(importes(pagos), [15, 7, 8]);
    assert.equal(pagos[0].estado, 'pagado');
    assert.equal(await importePendiente(anticipoId), 15);
    await assertCuadra(anticipoId, 'reparto con el pago ya pagado');
});

test('pasar a pagado con el plan descuadrado no toca los pendientes (DC-40)', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 pagado descuadrado',
        importeOriginal: 30,
        pagoSugerido: 10,
        pagos: [[10, '2026-02-01'], [5, '2026-03-01'], [5, '2026-04-01']]
    });
    assert.equal(await sumaPendientes(anticipoId), 20); // 20,00 planificados frente a 30,00 pendientes

    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 15, fecha: '2026-02-01', estado: 'pagado' });

    // Comportamiento observado (DC-40): si el plan no cuadraba antes de la edición, el hueco previo no se reparte a
    // escondidas entre los pendientes. Queda 15,00 pagado, 15,00 pendiente del anticipo y 10,00 planificado.
    const pagos = await leerPagos(anticipoId);
    assert.deepEqual(importes(pagos), [15, 5, 5]);
    assert.equal(pagos[0].estado, 'pagado');
    assert.equal(await importePendiente(anticipoId), 15);
    assert.equal(await sumaPendientes(anticipoId), 10);
});

// ---------------------------------------------------------------------------------------------------------------
// Borrado con reparto (handlePaymentDeletion, completarPlanTrasBorrado; DC-12)
// ---------------------------------------------------------------------------------------------------------------

test('borrar con redistribuir sube las cuotas por debajo del sugerido y crea la que falta (DC-12)', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 borrado reparto',
        importeOriginal: 30,
        pagoSugerido: 10,
        pagos: [[10, '2026-02-01'], [5, '2026-03-01'], [15, '2026-04-01']]
    });

    const resultado = await handlePaymentDeletion(pagoIds[2], true);

    assert.equal(Number(resultado.pendiente), 30);
    assert.equal(resultado.anticipoId, anticipoId);
    assert.equal(resultado.redistribuido, true);
    assert.equal(resultado.pagosAjustados, 1);
    assert.equal(resultado.pagosCreados, 1);

    const pagos = await leerPagos(anticipoId);
    assert.deepEqual(importes(pagos), [10, 10, 10]);
    assert.deepEqual(fechas(pagos), ['2026-02-01', '2026-03-01', '2026-04-01']);
    assert.equal(pagos.some((pago) => pago.id === pagoIds[2]), false, 'el pago borrado ya no está');
    await assertCuadra(anticipoId, 'plan completado tras el borrado');
});

test('borrar con redistribuir no reduce un plan que ya cubre el pendiente', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f58 borrado sin hueco',
        importeOriginal: 20,
        pagoSugerido: 10,
        pagos: [[12, '2026-02-01'], [12, '2026-03-01'], [6, '2026-04-01']]
    });
    assert.equal(await sumaPendientes(anticipoId), 30); // ya superaba el pendiente de 20,00

    const resultado = await handlePaymentDeletion(pagoIds[2], true);

    // Observado: el reparto solo coloca importe que falta; si los pendientes ya cubren el importe pendiente no ajusta ni
    // crea nada y `redistribuido` queda en falso, sin reducir las cuotas que sobran.
    assert.equal(resultado.redistribuido, false);
    assert.equal(resultado.pagosAjustados, 0);
    assert.equal(resultado.pagosCreados, 0);
    assert.deepEqual(importes(await leerPagos(anticipoId)), [12, 12]);
});

// ---------------------------------------------------------------------------------------------------------------
// F-80 (#344, DC-94): aritmética exacta en céntimos en reparto, H1, H2, saturación, 1200 cuotas y pending
// ---------------------------------------------------------------------------------------------------------------

test('F-80 (#344): bajar y subir en 0,03 € sobre 3 × 100,00 € concilia exactamente a 300,00 €', async () => {
    const baja = await sembrarAnticipo({
        concepto: 'f80 344 baja',
        importeOriginal: 300,
        pagoSugerido: 100,
        pagos: [[100, '2027-01-01'], [100, '2027-02-01'], [100, '2027-03-01']]
    });
    await editarPago({ anticipoId: baja.anticipoId, pagoId: baja.pagoIds[0], importe: 99.97, fecha: '2027-01-01' });
    assert.deepEqual(importes(await leerPagos(baja.anticipoId)), [99.97, 100.01, 100.02]);
    await assertCuadra(baja.anticipoId, 'F-80 baja a 99,97');

    const sube = await sembrarAnticipo({
        concepto: 'f80 344 sube',
        importeOriginal: 300,
        pagoSugerido: 100,
        pagos: [[100, '2027-01-01'], [100, '2027-02-01'], [100, '2027-03-01']]
    });
    await editarPago({ anticipoId: sube.anticipoId, pagoId: sube.pagoIds[0], importe: 100.03, fecha: '2027-01-01' });
    assert.deepEqual(importes(await leerPagos(sube.anticipoId)), [100.03, 99.99, 99.98]);
    await assertCuadra(sube.anticipoId, 'F-80 sube a 100,03');
});

test('F-80 (H1, D-3): editar un pago pendiente en exactamente ±0,01 € redistribuye y cuadra', async () => {
    for (const [prev, nuevo] of [
        [10.0, 10.01],
        [100.01, 100.02],
        [0.02, 0.03],
        [50.0, 49.99]
    ]) {
        const orig = centimos(prev * 3);
        const { anticipoId, pagoIds } = await sembrarAnticipo({
            concepto: `f80 h1 ${prev} ${nuevo}`.slice(0, 30),
            importeOriginal: orig,
            pagoSugerido: prev,
            pagos: [[prev, '2027-01-01'], [prev, '2027-02-01'], [prev, '2027-03-01']]
        });
        await editarPago({ anticipoId, pagoId: pagoIds[0], importe: nuevo, fecha: '2027-01-01' });
        await assertCuadra(anticipoId, `H1 ${prev} -> ${nuevo}`);
    }
});

test('F-80 (H2, D-4): planCuadra exige 0 céntimos; un hueco real de 0,01 € no reparte al pasar a pagado', async () => {
    for (const [orig, sug, pagos] of [
        [30.02, 10, [[10, '2027-01-01'], [10, '2027-02-01'], [10.01, '2027-03-01']]],
        [300.02, 100, [[100, '2027-01-01'], [100, '2027-02-01'], [100.01, '2027-03-01']]]
    ]) {
        const { anticipoId, pagoIds } = await sembrarAnticipo({
            concepto: `f80 h2 ${orig}`,
            importeOriginal: orig,
            pagoSugerido: sug,
            pagos
        });
        await editarPago({ anticipoId, pagoId: pagoIds[0], importe: pagos[0][0] + 2, fecha: '2027-01-01', estado: 'pagado' });
        const posteriores = (await leerPagos(anticipoId)).slice(1).map((p) => centimos(p.importe));
        assert.deepEqual(posteriores, [pagos[1][0], pagos[2][0]], `hueco 0,01 en ${orig} no debe repartir`);
    }
});

test('F-80: saturación multi-cuota en Paso Final negativo concilia cuando la suma cabe con mínimo 0,01 €', async () => {
    const c1 = await sembrarAnticipo({
        concepto: 'f80 sat 10 10 2',
        importeOriginal: 22,
        pagoSugerido: 10,
        pagos: [[10, '2027-01-01'], [10, '2027-02-01'], [2, '2027-03-01']]
    });
    await editarPago({ anticipoId: c1.anticipoId, pagoId: c1.pagoIds[0], importe: 16, fecha: '2027-01-01' });
    assert.deepEqual(importes(await leerPagos(c1.anticipoId)), [16, 5.99, 0.01]);
    await assertCuadra(c1.anticipoId, 'saturación multi-cuota [10,10,2]->16');

    const c2 = await sembrarAnticipo({
        concepto: 'f80 sat 10 15 15',
        importeOriginal: 40,
        pagoSugerido: 10,
        pagos: [[10, '2027-01-01'], [15, '2027-02-01'], [15, '2027-03-01']]
    });
    await editarPago({ anticipoId: c2.anticipoId, pagoId: c2.pagoIds[0], importe: 35, fecha: '2027-01-01' });
    assert.deepEqual(importes(await leerPagos(c2.anticipoId)), [35, 4.99, 0.01]);
    await assertCuadra(c2.anticipoId, 'saturación multi-cuota [10,15,15]->35');
});

test('F-80 (D-2a): imposible T < k con cuota intermedia alta reduce todas las posteriores disponibles a 0,01 €', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f80 imposible intermedia',
        importeOriginal: 0.52,
        pagoSugerido: 1,
        pagos: [[0.01, '2027-01-01'], [0.5, '2027-02-01'], [0.01, '2027-03-01']]
    });
    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 0.51, fecha: '2027-01-01' });
    assert.deepEqual(importes(await leerPagos(anticipoId)), [0.51, 0.01, 0.01]);
});

test('F-80 (D-2): editar el último o único pago pendiente (k = 0) conserva el importe sin error', async () => {
    const { anticipoId, pagoIds } = await sembrarAnticipo({
        concepto: 'f80 k0 unico',
        importeOriginal: 10,
        pagoSugerido: 10,
        pagos: [[10, '2027-01-01']]
    });
    await editarPago({ anticipoId, pagoId: pagoIds[0], importe: 8, fecha: '2027-01-01' });
    assert.deepEqual(importes(await leerPagos(anticipoId)), [8]);
});

test('F-80 (DC-94): límite exacto de 1200 pagos en generarPlanDePagos (2412/2,01 acepta; 2412,01/2,01 rechaza)', async () => {
    const idOk = await anticipoConPlan({ concepto: 'f80 1200 exacto', importeOriginal: 2412, pagoSugerido: 2.01 });
    const pagosOk = await leerPagos(idOk);
    assert.equal(pagosOk.length, 1200);
    await assertCuadra(idOk, '1200 cuotas exactas');

    await assert.rejects(
        () => anticipoConPlan({ concepto: 'f80 1201 rechazo', importeOriginal: 2412.01, pagoSugerido: 2.01 }),
        (err) => err && err.status === 400 && /1200 pagos/.test(err.message)
    );
});

test('F-80 (#344): recalculatePendingPayments reparte en céntimos exactos (1000/7 y 100/3)', async () => {
    const c7 = await sembrarAnticipo({
        concepto: 'f80 pending 1000 7',
        importeOriginal: 1000,
        pagoSugerido: 100,
        pagos: Array.from({ length: 7 }, (_, i) => [100, `2027-0${i + 1}-01`])
    });
    await recalculatePendingPayments(c7.anticipoId);
    assert.deepEqual(importes(await leerPagos(c7.anticipoId)), [142.86, 142.86, 142.86, 142.86, 142.86, 142.85, 142.85]);
    await assertCuadra(c7.anticipoId, 'recalculatePendingPayments 1000/7');

    const c3 = await sembrarAnticipo({
        concepto: 'f80 pending 100 3',
        importeOriginal: 100,
        pagoSugerido: 33.34,
        pagos: [[33.34, '2027-01-01'], [33.34, '2027-02-01'], [33.32, '2027-03-01']]
    });
    await recalculatePendingPayments(c3.anticipoId);
    assert.deepEqual(importes(await leerPagos(c3.anticipoId)), [33.34, 33.33, 33.33]);
    await assertCuadra(c3.anticipoId, 'recalculatePendingPayments 100/3');
});
