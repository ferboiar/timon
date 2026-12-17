// F-59: los caminos «usuario inexistente» y «contraseña incorrecta» de verifyCredentials
// deben pasar por bcrypt, para que el tiempo de respuesta no revele qué nombres existen.
// Prueba de integración: base *_test propia y espía sobre bcrypt.compare.
import assert from 'node:assert/strict';
import { after, before, beforeEach, mock, test } from 'node:test';

import bcrypt from 'bcrypt';

import { abrirBaseConservada } from '../../scripts/basePruebas.mjs';

const CLAVE = 'Clave-de-prueba-f59-123';
let basePruebas;
let db;
let cerrarPool;
let verifyCredentials;

before(async () => {
    basePruebas = await abrirBaseConservada({ sufijo: 'f59' });
    db = basePruebas.db;

    const hash = await bcrypt.hash(CLAVE, 10);
    await db.query('INSERT INTO users (id, username, email, password, rol) VALUES (?, ?, ?, ?, ?)', [50, 'f59_existe', 'f59_existe@example.test', hash, 'user']);

    Object.assign(process.env, basePruebas.entorno);

    ({ closePool: cerrarPool } = await import('../src/db/db_connection.mjs'));
    ({ verifyCredentials } = await import('../src/db/db_utilsUsers.mjs'));
});

after(async () => {
    mock.restoreAll();
    if (cerrarPool) await cerrarPool();
    if (basePruebas) await basePruebas.cerrar();
});

beforeEach(() => {
    mock.restoreAll();
});

/** Espía bcrypt.compare conservando la comparación real; registra los hashes comparados. */
function espiarCompare() {
    const real = bcrypt.compare.bind(bcrypt);
    const hashes = [];
    const espia = mock.method(bcrypt, 'compare', async (dato, hash) => {
        hashes.push(hash);
        return real(dato, hash);
    });
    return { espia, hashes };
}

test('el camino «usuario inexistente» ejecuta bcrypt una vez y devuelve null', async () => {
    const { espia, hashes } = espiarCompare();
    const resultado = await verifyCredentials('f59_no_existe', 'cualquiera');
    assert.equal(resultado, null);
    assert.equal(espia.mock.callCount(), 1, 'bcrypt.compare debe ejecutarse una vez aunque el usuario no exista');
    assert.equal(bcrypt.getRounds(hashes[0]), 10, 'el hash ficticio debe tener coste 10, igual que los reales');
});

test('el camino «contraseña incorrecta» también ejecuta bcrypt una vez', async () => {
    const { espia, hashes } = espiarCompare();
    const resultado = await verifyCredentials('f59_existe', CLAVE + '-mal');
    assert.equal(resultado, null);
    assert.equal(espia.mock.callCount(), 1, 'bcrypt.compare debe ejecutarse en el camino de contraseña incorrecta');
    assert.equal(bcrypt.getRounds(hashes[0]), 10);
});

test('las credenciales correctas devuelven el usuario sin contraseña y pasan por bcrypt', async () => {
    const { espia } = espiarCompare();
    const usuario = await verifyCredentials('f59_existe', CLAVE);
    assert.ok(usuario);
    assert.equal(usuario.username, 'f59_existe');
    assert.equal(usuario.password, undefined);
    assert.equal(espia.mock.callCount(), 1);
});
