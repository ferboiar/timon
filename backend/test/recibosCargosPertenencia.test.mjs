// S-25 (#192): pushRecibo solo puede leer y actualizar las filas de fechas_cargo que pertenecen al
// recibo que se está guardando. Monta la ruta real POST /api/recibos en un Express propio y la ataca
// por HTTP con JWT real sobre una base *_test creada de cero con todas las migraciones.
//
// - Sin fecha: guardar el recibo A con el id de un cargo del recibo B responde 400, no modifica el
//   cargo ajeno y revierte los cambios ya escritos en A (la transacción se deshace entera).
// - Con fecha: la rama manual que actualiza fecha, estado y comentario se comporta igual.
// - Control: guardar A con sus propios cargos funciona en las dos ramas.
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';

import express from 'express';
import jwt from 'jsonwebtoken';

import { abrirBaseConservada } from '../../scripts/basePruebas.mjs';

// DC-119: no se crean ni se editan recibos de un año cerrado. Con el reloj fijo, estas fechas valen cualquier año
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T12:00:00Z') });

const PROPIETARIO = 25;

let basePruebas;
let servidor;
let origen;
let token;
let db;
let cerrarPool;
let config;
let reciboA;
let reciboB;
let cargoA;
let cargoB;

before(async () => {
    basePruebas = await abrirBaseConservada({ sufijo: 's25' });
    db = basePruebas.db;

    await db.execute(`INSERT INTO users (id, username, email, password, rol, perm_recibos) VALUES (?, 's25_user', 's25_user@example.test', 'x', 'user', 'escritura')`, [PROPIETARIO]);
    await db.execute(`INSERT INTO cuentas (id, nombre, tipo, iban, propietario_id) VALUES (1, 'Cuenta S25', 'corriente', 'ES0000000000000000000025', ?)`, [PROPIETARIO]);
    await db.execute(`INSERT INTO categorias (id, nombre, descripcion, propietario_id) VALUES (1, 'General', NULL, ?)`, [PROPIETARIO]);

    const [a] = await db.execute("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES ('s25 recibo a', 'anual', 50, 1, 1, ?, '2026-01-15')", [PROPIETARIO]);
    reciboA = Number(a.insertId);
    const [b] = await db.execute("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES ('s25 recibo b', 'anual', 50, 1, 1, ?, '2026-02-20')", [PROPIETARIO]);
    reciboB = Number(b.insertId);

    const [ca] = await db.execute("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, '2026-03-10', 'pendiente', 'A original')", [reciboA]);
    cargoA = Number(ca.insertId);
    const [cb] = await db.execute("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, '2026-05-10', 'pendiente', 'B original')", [reciboB]);
    cargoB = Number(cb.insertId);

    Object.assign(process.env, basePruebas.entorno, {
        JWT_SECRET: process.env.JWT_SECRET || 'secreto-s25-recibos',
        JWT_EXPIRATION: process.env.JWT_EXPIRATION || '1h'
    });

    ({ config } = await import('../src/config/env.mjs'));
    ({ closePool: cerrarPool } = await import('../src/db/db_connection.mjs'));
    const { default: router } = await import('../src/routes/recibos.mjs');

    const app = express();
    app.use(express.json());
    app.use('/api/recibos', router);

    await new Promise((resolver) => {
        servidor = app.listen(0, resolver);
    });

    origen = 'http://127.0.0.1:' + servidor.address().port;
    token = jwt.sign({ id: PROPIETARIO, username: 's25_user', rol: 'user', ver: 0 }, config.jwt.secret, { expiresIn: '1h' });
});

after(async () => {
    if (servidor) servidor.close();
    if (cerrarPool) await cerrarPool();
    if (basePruebas) await basePruebas.cerrar();
});

/** Fecha como texto YYYY-MM-DD (mysql2 devuelve Date para las columnas DATE). */
function textoFecha(valor) {
    return valor instanceof Date ? valor.toISOString().slice(0, 10) : String(valor ?? '').slice(0, 10);
}

async function leerCargo(id) {
    const [[fila]] = await db.execute('SELECT recibo_id, fecha, estado, comentario, importe, modificado_por FROM fechas_cargo WHERE id = ?', [id]);
    return fila;
}

async function leerRecibo(id) {
    const [[fila]] = await db.execute('SELECT concepto, importe, activo, modificado_por FROM recibos WHERE id = ?', [id]);
    return fila;
}

/** Cuerpo manual para guardar el recibo indicado con los cargos de la prueba. */
function cuerpoDelRecibo(id, concepto, cargo) {
    return { id, concepto, periodicidad: 'anual', importe: 50, categoria: 'General', cuenta_id: 1, modoFechas: 'manual', cargo };
}

async function postRecibo(cuerpo) {
    const respuesta = await fetch(origen + '/api/recibos', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo)
    });
    return { estado: respuesta.status, cuerpo: await respuesta.json().catch(() => null) };
}

/** El cargo de B sigue intacto y el recibo A no conserva ningún cambio parcial. */
async function assertNadaEscrito() {
    const ajeno = await leerCargo(cargoB);
    assert.equal(ajeno.recibo_id, reciboB, 'el cargo debe seguir en el recibo B');
    assert.equal(textoFecha(ajeno.fecha), '2026-05-10');
    assert.equal(ajeno.estado, 'pendiente');
    assert.equal(ajeno.comentario, 'B original');
    assert.equal(ajeno.modificado_por, null);

    const recibo = await leerRecibo(reciboA);
    assert.equal(recibo.concepto, 's25 recibo a', 'el UPDATE de A ya ejecutado debe revertirse');
    assert.equal(Number(recibo.importe), 50);
    assert.equal(recibo.activo, 1);
    assert.equal(recibo.modificado_por, null);
}

test('sin fecha: guardar el recibo A con un cargo de B responde 400 y no escribe nada', async () => {
    const respuesta = await postRecibo(cuerpoDelRecibo(reciboA, 's25 recibo a intruso', [{ id: cargoB, estado: 'cargado', comentario: 'intruso sin fecha', activo: 0 }]));

    assert.equal(respuesta.estado, 400, 'un cargo de otro recibo no puede actualizarse');
    assert.match(respuesta.cuerpo.error, /no pertenece a este recibo/);
    await assertNadaEscrito();
});

test('con fecha: guardar el recibo A con un cargo de B responde 400 y no escribe nada', async () => {
    const respuesta = await postRecibo(cuerpoDelRecibo(reciboA, 's25 recibo a intruso con fecha', [{ id: cargoB, fecha: '2026-06-10', estado: 'cargado', comentario: 'intruso con fecha', activo: 0 }]));

    assert.equal(respuesta.estado, 400, 'un cargo de otro recibo no puede actualizarse');
    assert.match(respuesta.cuerpo.error, /no pertenece a este recibo/);
    await assertNadaEscrito();
});

test('control sin fecha: guardar el recibo A con su propio cargo lo actualiza', async () => {
    const respuesta = await postRecibo(cuerpoDelRecibo(reciboA, 's25 recibo a editado', [{ id: cargoA, estado: 'cargado', comentario: 'pagado en A', activo: 1 }]));

    assert.equal(respuesta.estado, 201, JSON.stringify(respuesta.cuerpo));

    const propio = await leerCargo(cargoA);
    assert.equal(textoFecha(propio.fecha), '2026-03-10', 'la rama parcial conserva la fecha guardada');
    assert.equal(propio.estado, 'cargado');
    assert.equal(propio.comentario, 'pagado en A');
    assert.equal(Number(propio.modificado_por), PROPIETARIO);

    const recibo = await leerRecibo(reciboA);
    assert.equal(recibo.concepto, 's25 recibo a editado');
    assert.equal(Number(recibo.modificado_por), PROPIETARIO);
});

test('control con fecha: guardar el recibo A con su propio cargo lo actualiza', async () => {
    // El control anterior lo dejó pagado, y un pagado de otro mes no se cambia (DC-100)
    await db.execute("UPDATE fechas_cargo SET estado = 'pendiente', importe = NULL WHERE id = ?", [cargoA]);
    const respuesta = await postRecibo(cuerpoDelRecibo(reciboA, 's25 recibo a reprogramado', [{ id: cargoA, fecha: '2026-04-10', estado: 'pendiente', comentario: 'reprogramado en A', activo: 1 }]));

    assert.equal(respuesta.estado, 201, JSON.stringify(respuesta.cuerpo));

    const propio = await leerCargo(cargoA);
    assert.equal(textoFecha(propio.fecha), '2026-04-10');
    assert.equal(propio.estado, 'pendiente');
    assert.equal(propio.comentario, 'reprogramado en A');
    assert.equal(Number(propio.modificado_por), PROPIETARIO);
});
