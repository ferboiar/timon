// F-69, DC-91: validación de texto de Anticipos y Pagos en llamadas directas a db_utilsAdv (A2, A4b).
// Sobre una base `_test` propia conservada (`conta_hogar_f69_test`) comprueba:
// - Un texto inválido da 400 antes que el 404 de id inexistente o el 400 PADRE_INCORRECTO (defensa en profundidad);
//   con texto válido se conservan el 404 y el PADRE_INCORRECTO de siempre.
// - La traza de los 400 es «Error en pushX: <mensaje>» (la misma que los demás 400 de negocio de la función),
//   sin abrir transacción (sin líneas de enTransaccion).
// - Un rechazo no escribe filas.
// - Semántica de la descripción en edición (A3): '' sobrescribe; null y undefined conservan.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { abrirBaseConservada } from '../../scripts/basePruebas.mjs';

const PROPIETARIO = 69;
const FECHA = '2026-01-01';

let basePruebas;
let db;
let cerrarPool;
let pushAdvance;
let pushPago;
let sustituirPago;

/** Captura console.log/error para comprobar las trazas DC-09. */
function capturar() {
    const lineas = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...a) => lineas.push(a.map((x) => (typeof x === 'string' ? x : x?.code || String(x))).join(' '));
    console.error = (...a) => lineas.push('ERR ' + a.map((x) => (typeof x === 'string' ? x : x?.code || x?.message || String(x))).join(' '));
    return {
        lineas,
        parar() {
            console.log = origLog;
            console.error = origErr;
        }
    };
}

async function leerAnticipo(id) {
    const [[fila]] = await db.execute('SELECT concepto, descripcion FROM anticipos WHERE id = ?', [id]);
    return fila;
}

async function leerPago(id) {
    const [[fila]] = await db.execute('SELECT descripcion FROM anticipos_pagos WHERE id = ?', [id]);
    return fila;
}

async function contar() {
    const [[fila]] = await db.execute('SELECT (SELECT COUNT(*) FROM anticipos) AS anticipos, (SELECT COUNT(*) FROM anticipos_pagos) AS pagos');
    return { anticipos: Number(fila.anticipos), pagos: Number(fila.pagos) };
}

before(async () => {
    basePruebas = await abrirBaseConservada({ sufijo: 'f69', extrasConexion: { dateStrings: ['DATE'] } });
    db = basePruebas.db;
    await db.execute("INSERT INTO users (id, username, email, password, rol) VALUES (?, 'f69_user', 'f69_user@example.test', 'x', 'user')", [PROPIETARIO]);
    await db.execute("INSERT INTO cuentas (id, nombre, tipo, iban, propietario_id) VALUES (?, 'Cuenta F69', 'corriente', 'ES0000000000000000000069', ?)", [PROPIETARIO, PROPIETARIO]);
    Object.assign(process.env, basePruebas.entorno);
    ({ closePool: cerrarPool } = await import('../src/db/db_connection.mjs'));
    ({ pushAdvance, pushPago, sustituirPago } = await import('../src/db/db_utilsAdv.mjs'));
});

after(async () => {
    if (cerrarPool) await cerrarPool();
    if (basePruebas) await basePruebas.cerrar();
});

test('llamadas directas: un texto inválido da 400 antes que 404 o PADRE_INCORRECTO; con texto válido se conservan (A2)', async () => {
    const a = Number(await pushAdvance(undefined, 'f69_dir_a', 100, null, FECHA, null, null, 'activo', PROPIETARIO, null, PROPIETARIO));
    const b = Number(await pushAdvance(undefined, 'f69_dir_b', 100, null, FECHA, null, null, 'activo', PROPIETARIO, null, PROPIETARIO));
    const pago = Number(await pushPago(undefined, a, 10, '2026-01-02', 'regular', null, 'pendiente', PROPIETARIO));
    const malC = 'İ'.repeat(16);
    const malD = 'İ'.repeat(256);
    const datos = (extra) => ({ importe: 10, fecha: '2026-01-03', tipo: 'regular', cuenta_destino_id: PROPIETARIO, ...extra });

    // pushAdvance: id inexistente + concepto inválido -> 400 de concepto; con concepto válido -> 404 de siempre
    await assert.rejects(() => pushAdvance(999999, malC, 100, null, FECHA, null, null, 'activo', PROPIETARIO, null, PROPIETARIO), {
        status: 400,
        message: 'El concepto del anticipo no puede superar los 30 caracteres.'
    });
    await assert.rejects(() => pushAdvance(999999, 'f69_ok', 100, null, FECHA, null, null, 'activo', PROPIETARIO, null, PROPIETARIO), {
        status: 404,
        message: 'Anticipo con ID 999999 no encontrado'
    });

    // pushPago: pago inexistente / anticipo inexistente / PADRE_INCORRECTO + descripción inválida -> 400 de descripción
    await assert.rejects(() => pushPago(999999, a, 10, '2026-01-02', 'regular', malD, 'pendiente', PROPIETARIO), {
        status: 400,
        message: 'La descripción del pago no puede superar los 255 caracteres.'
    });
    await assert.rejects(() => pushPago(undefined, 999999, 10, '2026-01-02', 'regular', malD, 'pendiente', PROPIETARIO), {
        status: 400,
        message: 'La descripción del pago no puede superar los 255 caracteres.'
    });
    await assert.rejects(() => pushPago(pago, b, 10, '2026-01-02', 'regular', malD, 'pendiente', PROPIETARIO), {
        status: 400,
        message: 'La descripción del pago no puede superar los 255 caracteres.'
    });
    // con texto válido se conservan los 404 y el PADRE_INCORRECTO
    await assert.rejects(() => pushPago(999999, a, 10, '2026-01-02', 'regular', null, 'pendiente', PROPIETARIO), { status: 404, message: 'Pago con ID 999999 no encontrado' });
    await assert.rejects(() => pushPago(undefined, 999999, 10, '2026-01-02', 'regular', null, 'pendiente', PROPIETARIO), { status: 404, message: 'Anticipo con ID 999999 no encontrado' });
    await assert.rejects(() => pushPago(pago, b, 10, '2026-01-02', 'regular', null, 'pendiente', PROPIETARIO), {
        status: 400,
        message: 'El pago no pertenece al anticipo indicado.'
    });

    // sustituirPago: texto inválido precede a 404, a importe 0 y a fecha inválida (P1=a)
    await assert.rejects(() => sustituirPago(999999, datos({ descripcion: malD })), { status: 400, message: 'La descripción del pago no puede superar los 255 caracteres.' });
    await assert.rejects(() => sustituirPago(pago, datos({ importe: 0, descripcion: malD })), { status: 400, message: 'La descripción del pago no puede superar los 255 caracteres.' });
    await assert.rejects(() => sustituirPago(pago, datos({ fecha: 'no-fecha', descripcion: malD })), { status: 400, message: 'La descripción del pago no puede superar los 255 caracteres.' });
    await assert.rejects(() => sustituirPago(999999, datos({})), { status: 404, message: 'Pago con ID 999999 no encontrado' });
});

test('los rechazos nuevos dejan la traza «Error en pushX: …» y ninguna traza de transacción (A1, DC-09)', async () => {
    const a = Number(await pushAdvance(undefined, 'f69_traza', 100, null, FECHA, null, null, 'activo', PROPIETARIO, null, PROPIETARIO));
    const captura = capturar();
    try {
        await assert.rejects(() => pushAdvance(undefined, '', 100, null, FECHA, null, null, 'activo', PROPIETARIO, null, PROPIETARIO), { status: 400 });
        await assert.rejects(() => pushPago(undefined, a, 10, '2026-01-02', 'regular', 12345, 'pendiente', PROPIETARIO), { status: 400 });
        await assert.rejects(() => sustituirPago(a, { importe: 10, fecha: '2026-01-02', tipo: 'regular', descripcion: '\ud83d', cuenta_destino_id: PROPIETARIO }), { status: 400 });
    } finally {
        captura.parar();
    }
    assert.deepEqual(captura.lineas, [
        'ERR Error en pushAdvance: El concepto del anticipo es obligatorio.',
        'ERR Error en pushPago: La descripción del pago debe ser texto.',
        'ERR Error en sustituirPago: La descripción del pago contiene caracteres no válidos.'
    ]);
});

test('un rechazo de texto no escribe filas (F-69)', async () => {
    const antes = await contar();
    await assert.rejects(() => pushAdvance(undefined, '', 100, null, FECHA, null, null, 'activo', PROPIETARIO, null, PROPIETARIO), { status: 400 });
    await assert.rejects(() => pushAdvance(undefined, 'f69_no', 100, 50, FECHA, null, 'a'.repeat(256), 'activo', PROPIETARIO, 'mensual', PROPIETARIO), { status: 400 });
    await assert.rejects(() => pushPago(undefined, 1, 10, '2026-01-02', 'regular', 'a'.repeat(256), 'pendiente', PROPIETARIO), { status: 400 });
    assert.deepEqual(await contar(), antes);
});

test('semántica de la descripción en edición (A3): «» sobrescribe; null y undefined conservan', async () => {
    const id = Number(await pushAdvance(undefined, 'f69_sem_ant', 100, null, FECHA, null, 'original', 'activo', PROPIETARIO, null, PROPIETARIO));
    await pushAdvance(id, 'f69_sem_ant', 100, null, FECHA, null, '', 'activo', PROPIETARIO, null, PROPIETARIO);
    assert.equal((await leerAnticipo(id)).descripcion, '');
    await pushAdvance(id, 'f69_sem_ant', 100, null, FECHA, null, 'original', 'activo', PROPIETARIO, null, PROPIETARIO);
    await pushAdvance(id, 'f69_sem_ant', 100, null, FECHA, null, null, 'activo', PROPIETARIO, null, PROPIETARIO);
    assert.equal((await leerAnticipo(id)).descripcion, 'original');
    await pushAdvance(id, 'f69_sem_ant', 100, null, FECHA, null, undefined, 'activo', PROPIETARIO, null, PROPIETARIO);
    assert.equal((await leerAnticipo(id)).descripcion, 'original');

    const pago = Number(await pushPago(undefined, id, 10, '2026-01-02', 'regular', 'original', 'pendiente', PROPIETARIO));
    await pushPago(pago, id, 10, '2026-01-02', 'regular', '', 'pendiente', PROPIETARIO);
    assert.equal((await leerPago(pago)).descripcion, '');
    await pushPago(pago, id, 10, '2026-01-02', 'regular', 'original', 'pendiente', PROPIETARIO);
    await pushPago(pago, id, 10, '2026-01-02', 'regular', null, 'pendiente', PROPIETARIO);
    assert.equal((await leerPago(pago)).descripcion, 'original');
    await pushPago(pago, id, 10, '2026-01-02', 'regular', undefined, 'pendiente', PROPIETARIO);
    assert.equal((await leerPago(pago)).descripcion, 'original');
});

test('F-72: la fecha inexistente da 400 antes de la transacción y del 404, sin escribir (A1, DC-09)', async () => {
    const MSG_FECHA = 'La fecha del pago nuevo debe ser una fecha válida con el formato AAAA-MM-DD';
    const datos = (extra = {}) => ({ importe: 10, fecha: '2026-02-31', tipo: 'regular', cuenta_destino_id: PROPIETARIO, descripcion: 'f72', ...extra });
    const a = Number(await pushAdvance(undefined, 'f72_dir', 100, null, FECHA, null, null, 'activo', PROPIETARIO, null, PROPIETARIO));
    const pago = Number(await pushPago(undefined, a, 10, '2026-01-02', 'regular', 'original', 'pendiente', PROPIETARIO));
    const antes = await contar();

    await assert.rejects(() => sustituirPago(999999, datos()), { status: 400, message: MSG_FECHA });
    await assert.rejects(() => sustituirPago(pago, datos({ fecha: '0999-12-31' })), { status: 400, message: MSG_FECHA });
    await assert.rejects(() => sustituirPago(pago, datos({ importe: 0 })), { status: 400, message: 'El importe del pago nuevo debe ser un número mayor que 0' });
    await assert.rejects(() => sustituirPago(pago, datos({ tipo: 'otro' })), { status: 400, message: MSG_FECHA });
    await assert.rejects(() => sustituirPago(pago, datos({ descripcion: 'a'.repeat(256) })), { status: 400, message: 'La descripción del pago no puede superar los 255 caracteres.' });
    await assert.rejects(() => sustituirPago(pago, datos({ cuenta_destino_id: 999999 })), { status: 400, message: MSG_FECHA });
    assert.deepEqual(await contar(), antes, 'los rechazos no escriben filas');

    const captura = capturar();
    try {
        await assert.rejects(() => sustituirPago(999999, datos()), { status: 400, message: MSG_FECHA });
    } finally {
        captura.parar();
    }
    assert.deepEqual(captura.lineas, ['ERR Error en sustituirPago: ' + MSG_FECHA]);

    const r1 = await sustituirPago(pago, datos({ fecha: '2024-02-29' }));
    assert.equal(await leerPago(pago), undefined, 'el pago antiguo se borra');
    const [[n1]] = await db.execute("SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha FROM anticipos_pagos WHERE id = ?", [r1.pagoNuevoId]);
    assert.equal(n1.fecha, '2024-02-29');
    const r2 = await sustituirPago(r1.pagoNuevoId, datos({ fecha: '1000-01-01' }));
    const [[n2]] = await db.execute("SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha FROM anticipos_pagos WHERE id = ?", [r2.pagoNuevoId]);
    assert.equal(n2.fecha, '1000-01-01');
    assert.deepEqual(await contar(), antes, 'la sustitución válida conserva una fila');
});

test('F-76: en llamadas directas el 400 de campo precede al 404 y no escribe ni abre transacción', async () => {
    const antes = await contar();
    const captura = capturar();
    try {
        await assert.rejects(() => pushAdvance(999999, 'f76', 'abc', null, FECHA, null, null, 'activo', PROPIETARIO, null, PROPIETARIO), { status: 400, message: 'El importe del anticipo debe ser un número mayor o igual que 0' });
        await assert.rejects(() => pushAdvance(999999, 'f76', 100, null, FECHA, null, null, 'activo', PROPIETARIO, 'semanal', PROPIETARIO), { status: 400, message: 'La periodicidad debe ser una de: mensual, bimestral, trimestral, anual.' });
        await assert.rejects(() => pushPago(999999, 1, 0, FECHA, 'regular', null, 'pendiente', PROPIETARIO), { status: 400, message: 'El importe del pago debe ser un número mayor que 0' });
        await assert.rejects(() => sustituirPago(999999, { importe: '\u00a05', fecha: FECHA, cuenta_destino_id: PROPIETARIO }), { status: 400, message: 'El importe del pago nuevo debe ser un número mayor que 0' });
    } finally {
        captura.parar();
    }
    // La primera conexión del pool escribe su propia línea si esta prueba se ejecuta sola
    assert.deepEqual(captura.lineas.filter((l) => !l.startsWith('Conexión a la base')), [
        'ERR Error en pushAdvance: El importe del anticipo debe ser un número mayor o igual que 0',
        'ERR Error en pushAdvance: La periodicidad debe ser una de: mensual, bimestral, trimestral, anual.',
        'ERR Error en pushPago: El importe del pago debe ser un número mayor que 0',
        'ERR Error en sustituirPago: El importe del pago nuevo debe ser un número mayor que 0'
    ]);
    assert.deepEqual(await contar(), antes);
});
