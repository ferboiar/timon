// S-04c (DC-62/DC-39): la guarda de último administrador es transaccional.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { abrirBaseConservada } from '../../scripts/basePruebas.mjs';

let basePruebas;
let db;
let cerrarPool;
let dbUsers;

function exigeUltimoAdmin(error) {
    assert.equal(error.name, 'ErrorDeNegocio');
    assert.equal(error.status, 409);
    assert.equal(error.codigo, 'ULTIMO_ADMIN');
    return true;
}

before(async () => {
    basePruebas = await abrirBaseConservada({ sufijo: 's04_admin' });
    db = basePruebas.db;

    await db.query(`
        INSERT INTO users (id, username, email, password, rol) VALUES
        (20, 'admin_unico', 'admin_unico@example.test', 'x', 'admin'),
        (21, 'usuario_normal', 'usuario_normal@example.test', 'x', 'user')
    `);

    Object.assign(process.env, basePruebas.entorno);

    ({ closePool: cerrarPool } = await import('../src/db/db_connection.mjs'));
    dbUsers = await import('../src/db/db_utilsUsers.mjs');
});

after(async () => {
    if (cerrarPool) await cerrarPool();
    if (basePruebas) await basePruebas.cerrar();
});

test('borrar el último administrador responde 409 y no borra', async () => {
    await assert.rejects(() => dbUsers.deleteUsers([20]), exigeUltimoAdmin);

    const [filas] = await db.query('SELECT id, rol FROM users WHERE id = 20');
    assert.equal(filas.length, 1);
    assert.equal(filas[0].rol, 'admin');
});

test('degradar el último administrador responde 409 y no cambia el rol', async () => {
    await assert.rejects(() => dbUsers.updateUser(20, { username: 'admin_unico', email: 'admin_unico@example.test', rol: 'user' }), exigeUltimoAdmin);

    const [[fila]] = await db.query('SELECT rol FROM users WHERE id = 20');
    assert.equal(fila.rol, 'admin');
});

test('con dos administradores se puede borrar uno', async () => {
    await db.query(`INSERT INTO users (id, username, email, password, rol) VALUES (22, 'admin_segundo', 'admin_segundo@example.test', 'x', 'admin')`);

    assert.equal(await dbUsers.deleteUsers([20]), true);
    const [filas] = await db.query('SELECT id FROM users WHERE id IN (20, 22)');
    assert.deepEqual(
        filas.map((f) => f.id),
        [22]
    );
});

test('con dos administradores se puede degradar uno', async () => {
    await db.query(`INSERT INTO users (id, username, email, password, rol) VALUES (23, 'admin_tercero', 'admin_tercero@example.test', 'x', 'admin')`);

    const actualizado = await dbUsers.updateUser(22, { username: 'admin_segundo', email: 'admin_segundo@example.test', rol: 'user' });
    assert.equal(actualizado.rol, 'user');
    assert.equal(actualizado.token_version, undefined);
});

test('un borrado en lote que dejaría cero administradores se revierte', async () => {
    await db.query(`INSERT INTO users (id, username, email, password, rol) VALUES (30, 'admin_lote_a', 'admin_lote_a@example.test', 'x', 'admin'), (31, 'admin_lote_b', 'admin_lote_b@example.test', 'x', 'admin')`);

    await assert.rejects(() => dbUsers.deleteUsers([23, 30, 31]), exigeUltimoAdmin);

    const [filas] = await db.query('SELECT id FROM users WHERE id IN (23, 30, 31) ORDER BY id');
    assert.deepEqual(
        filas.map((f) => f.id),
        [23, 30, 31]
    );
});

test('createTestUser crea el administrador y, si ya existe, restablece su contraseña; termina en los dos casos (F-103)', async () => {
    const ejecutar = () =>
        spawnSync(process.execPath, [fileURLToPath(new URL('../src/scripts/createTestUser.mjs', import.meta.url))], {
            env: { ...process.env, ...basePruebas.entorno },
            timeout: 8000
        });
    const leer = async () => (await db.query("SELECT password, rol FROM users WHERE username = 'admin'"))[0];

    assert.equal(ejecutar().status, 0);
    assert.equal((await leer())[0].rol, 'admin');

    await db.query("UPDATE users SET password = 'x' WHERE username = 'admin'");
    assert.equal(ejecutar().status, 0);

    const filas = await leer();
    assert.equal(filas.length, 1);
    assert.match(filas[0].password, /^\$2/);
});
