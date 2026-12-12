// F3: banco HTTP sobre la aplicación real (`crearApp()`) con usuarios propios, en su base
// `conta_hogar_http_test`. Un solo fichero: `node --test` ejecuta los ficheros en paralelo solo si
// `--test-concurrency` (por defecto `os.availableParallelism() - 1`) es mayor que 1; con 1 van en
// serie, y dos bancos con la misma base chocarían en el primer caso. Arnés: `scripts/bancoHttp.mjs`.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { USUARIOS, abrirBancoHttp } from '../../scripts/bancoHttp.mjs';

let banco;

before(async () => {
    banco = await abrirBancoHttp();
});

after(async () => {
    if (banco) await banco.cerrar();
});

/** Petición al banco; devuelve el estado y el cuerpo JSON (o null si no lo hay). */
async function peticion(metodo, ruta, { token, cuerpo } = {}) {
    const respuesta = await fetch(banco.origen + ruta, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
    });

    return { estado: respuesta.status, cuerpo: await respuesta.json().catch(() => null) };
}

test('el login real de un administrador propio devuelve token y rol', async () => {
    const respuesta = await peticion('POST', '/api/auth/login', {
        cuerpo: { username: USUARIOS.admin.username, password: banco.clave }
    });

    assert.equal(respuesta.estado, 200, JSON.stringify(respuesta.cuerpo));
    assert.equal(respuesta.cuerpo?.user?.rol, 'admin');
    assert.ok(respuesta.cuerpo?.token, 'el login debe devolver token');
});

test('una sesión del banco se verifica contra su propia base', async () => {
    const respuesta = await peticion('GET', '/api/auth/verify', { token: banco.tokens.admin });

    assert.equal(respuesta.estado, 200, JSON.stringify(respuesta.cuerpo));
    assert.equal(respuesta.cuerpo?.user?.username, USUARIOS.admin.username);
});

test('un usuario no administrador no puede borrar usuarios y no borra nada', async () => {
    const respuesta = await peticion('DELETE', '/api/users', {
        token: banco.tokens.usuario,
        cuerpo: { userIds: [USUARIOS.victima.id] }
    });

    assert.equal(respuesta.estado, 403, JSON.stringify(respuesta.cuerpo));
    assert.equal(respuesta.cuerpo?.message, 'Acceso restringido a administradores');

    const [filas] = await banco.db.query('SELECT id FROM users WHERE id = ?', [USUARIOS.victima.id]);
    assert.equal(filas.length, 1, 'el usuario de la víctima debe seguir existiendo');
});

test('las rutas de datos exigen sesión: sin token responden 401', async () => {
    const respuesta = await peticion('GET', '/api/cuentas');

    assert.equal(respuesta.estado, 401, JSON.stringify(respuesta.cuerpo));
    assert.equal(respuesta.cuerpo?.message, 'Se requiere token de autenticación');
});
