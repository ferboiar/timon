// S-20: POST /api/recibos ignora `permitirFueraDeAnio` cuando quien guarda no es administrador
// (DC-29/DC-14). Monta la ruta real en un Express propio y la ataca por HTTP con JWT real.
// Negativa: usuario no admin con `permitirFueraDeAnio: true` recibe 400 de DC-14.
// Control: un administrador con el mismo cuerpo recibe 201.
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';

import express from 'express';
import jwt from 'jsonwebtoken';

import { abrirBaseConservada } from '../../scripts/basePruebas.mjs';

// DC-119: no se crean ni se editan recibos de un año cerrado. Con el reloj fijo, estas fechas valen cualquier año
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T12:00:00Z') });

let basePruebas;
let servidor;
let origen;
let tokenAdmin;
let tokenUsuario;
let db;
let cerrarPool;
let config;

before(async () => {
    basePruebas = await abrirBaseConservada({ sufijo: 's20' });
    db = basePruebas.db;

    await db.query(`INSERT INTO users (id, username, email, password, rol, perm_recibos) VALUES
        (1, 's20_admin', 's20_admin@example.test', 'x', 'admin', 'escritura'),
        (20, 's20_user', 's20_user@example.test', 'x', 'user', 'escritura')`);
    await db.query(`INSERT INTO cuentas (id, nombre, tipo, iban, propietario_id) VALUES (1, 'Cuenta S20', 'corriente', 'ES0000000000000000000020', 1)`);
    await db.query(`INSERT INTO categorias (id, nombre, descripcion, propietario_id) VALUES (1, 'General', NULL, 1)`);

    Object.assign(process.env, basePruebas.entorno, {
        JWT_SECRET: process.env.JWT_SECRET || 'secreto-s20-recibos',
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
    tokenAdmin = jwt.sign({ id: 1, username: 's20_admin', rol: 'admin', ver: 0 }, config.jwt.secret, { expiresIn: '1h' });
    tokenUsuario = jwt.sign({ id: 20, username: 's20_user', rol: 'user', ver: 0 }, config.jwt.secret, { expiresIn: '1h' });
});

after(async () => {
    if (servidor) servidor.close();
    if (cerrarPool) await cerrarPool();
    if (basePruebas) await basePruebas.cerrar();
});

/** Cuerpo manual con dos fechas de años distintos (2026 y 2027). */
function cuerpoFueraDeAnio() {
    return {
        concepto: 'S20 fuera de año',
        periodicidad: 'bimestral',
        importe: 35,
        categoria: 'General',
        cuenta_id: 1,
        modoFechas: 'manual',
        cargo: [
            { fecha: '2026-11-07', estado: 'pendiente', comentario: '', activo: 1 },
            { fecha: '2027-01-07', estado: 'pendiente', comentario: '', activo: 1 }
        ],
        permitirFueraDeAnio: true
    };
}

async function postRecibo(token, cuerpo) {
    const respuesta = await fetch(origen + '/api/recibos', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo)
    });
    return { estado: respuesta.status, cuerpo: await respuesta.json().catch(() => null) };
}

test('un usuario no administrador con permitirFueraDeAnio: true recibe 400 de DC-14', async () => {
    const respuesta = await postRecibo(tokenUsuario, cuerpoFueraDeAnio());
    assert.equal(respuesta.estado, 400, 'el rol no admin no debe poder saltarse la regla del año');
    assert.match(respuesta.cuerpo.error, /deben ser del año 2026/);
});

test('control: un administrador con permitirFueraDeAnio: true recibe 201', async () => {
    const respuesta = await postRecibo(tokenAdmin, cuerpoFueraDeAnio());
    assert.equal(respuesta.estado, 201, 'el administrador sí puede saltarse la regla del año (DC-29)');
    assert.match(respuesta.cuerpo.message, /Recibo insertado o actualizado correctamente/);
});
