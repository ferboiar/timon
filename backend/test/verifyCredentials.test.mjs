// F-59: los caminos «usuario inexistente» y «contraseña incorrecta» de verifyCredentials
// deben pasar por bcrypt, para que el tiempo de respuesta no revele qué nombres existen.
// S-39 (DC-63): el límite por IP+usuario de /login cuenta juntos los nombres que la base considera el mismo.
// Prueba de integración: base *_test propia y espía sobre bcrypt.compare.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, mock, test } from 'node:test';

import bcrypt from 'bcrypt';
import express from 'express';

import { abrirBaseConservada } from '../../scripts/basePruebas.mjs';

const CLAVE = 'Clave-de-prueba-f59-123';
let basePruebas;
let db;
let cerrarPool;
let usuarios;
let verifyCredentials;
let servidor;

before(async () => {
    basePruebas = await abrirBaseConservada({ sufijo: 'f59' });
    db = basePruebas.db;

    const hash = await bcrypt.hash(CLAVE, 10);
    await db.query('INSERT INTO users (id, username, email, password, rol) VALUES (?, ?, ?, ?, ?)', [50, 'f59_existe', 'f59_existe@example.test', hash, 'user']);

    Object.assign(process.env, basePruebas.entorno, { JWT_SECRET: process.env.JWT_SECRET || 'secreto-s39-test', LOGIN_MAX_INTENTOS: '5', LOGIN_IP_MAX_INTENTOS: '30' });

    ({ closePool: cerrarPool } = await import('../src/db/db_connection.mjs'));
    usuarios = await import('../src/db/db_utilsUsers.mjs');
    ({ verifyCredentials } = usuarios);

    const { default: rutas } = await import('../src/routes/auth.mjs');
    servidor = http.createServer(express().use(express.json({ limit: '1mb' }), rutas));
    await new Promise((resolver) => servidor.listen(0, '127.0.0.1', resolver));
});

after(async () => {
    mock.restoreAll();
    if (servidor) await new Promise((resolver) => servidor.close(resolver));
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

describe('S-39: límite de intentos por IP y usuario (DC-63)', () => {
    let ultimaIp = 1;
    /** Cada prueba usa su propia dirección local: el límite se cuenta por IP. */
    const nuevaIp = () => `127.0.0.${(ultimaIp += 1)}`;

    /** Código de respuesta de un intento de login desde `ip`. */
    function entrar(ip, username, password = 'mala') {
        return new Promise((resolver, rechazar) => {
            const opciones = { host: '127.0.0.1', port: servidor.address().port, path: '/login', method: 'POST', localAddress: ip, agent: false, headers: { 'Content-Type': 'application/json' } };
            const peticion = http.request(opciones, (respuesta) => {
                respuesta.resume();
                respuesta.on('end', () => resolver(respuesta.statusCode));
            });
            peticion.on('error', rechazar);
            peticion.end(JSON.stringify({ username, password }));
        });
    }

    async function enSerie(veces, ...datos) {
        const codigos = [];
        for (let i = 0; i < veces; i += 1) codigos.push(await entrar(...datos));
        return codigos;
    }

    const contar = (codigos, codigo) => codigos.filter((c) => c === codigo).length;

    /** Formas de escribir `f59_existé`: la base las considera el mismo nombre que `f59_existe`. */
    const VARIANTES = {
        mayúsculas: 'F59_EXISTE',
        'acento compuesto (NFC)': 'f59_existé'.normalize('NFC'),
        'acento descompuesto (NFD)': 'f59_existé'.normalize('NFD'),
        'otro acento': 'f59_èxistë',
        'ancho cero en medio': 'f59_exi\u200bste',
        'ancho cero al final': 'f59_existe\u200b',
        'espacio y ancho cero al final': 'f59_existe \u200b',
        'espacio duro al final': 'f59_existe\u00a0\u200b',
        'control en medio': 'f59_\u0001existe',
        'ancho completo': 'f59_ｅxiste',
        'miles de invisibles': 'f59_' + '\u200b'.repeat(20000) + 'existe'
    };

    test('las formas NFC y NFD del acento son textos distintos', () => {
        assert.notEqual(VARIANTES['acento compuesto (NFC)'], VARIANTES['acento descompuesto (NFD)']);
    });

    test('la identidad es la misma si, y solo si, la base considera iguales los nombres', async () => {
        const nombres = ['f59_existe', ...Object.values(VARIANTES), 'f59_existo', 'f59_exist', 'pena', 'peña', 'Peña', 'pen\u0303a', 'f59😀', 'f59😁', 'f59😀😀', 'ß', 'ss', 'æ', 'ae', 'ﬁ', 'fi', 'ı', 'i', 'İ', '１', '1'];
        const identidades = await Promise.all(nombres.map((nombre) => usuarios.identidadDeUsuario(nombre)));

        for (let i = 0; i < nombres.length; i += 1) {
            for (let j = i + 1; j < nombres.length; j += 1) {
                const [[{ iguales }]] = await db.query('SELECT CONVERT(? USING utf8mb4) COLLATE ' + usuarios.COLACION_USUARIO + ' = ? AS iguales', [nombres[i], nombres[j]]);
                assert.equal(identidades[i] === identidades[j], Boolean(iguales), JSON.stringify([nombres[i].slice(0, 20), nombres[j].slice(0, 20)]));
            }
        }
    });

    test('la identidad usa la colación de la columna y no crece con el nombre', async () => {
        const [[columna]] = await db.query("SELECT COLLATION_NAME AS colacion FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'username'");
        assert.equal(columna.colacion, usuarios.COLACION_USUARIO);
        assert.equal((await usuarios.identidadDeUsuario('a')).length, (await usuarios.identidadDeUsuario('a'.repeat(20000))).length);
    });

    test('un nombre enorme lleno de espacios no bloquea el servidor', async () => {
        const inicio = performance.now();
        await usuarios.identidadDeUsuario('a' + ' '.repeat(90000) + 'a');
        assert.ok(performance.now() - inicio < 1000);
        assert.equal(await usuarios.identidadDeUsuario('a' + ' '.repeat(90000)), await usuarios.identidadDeUsuario('a'));
    });

    for (const [caso, variante] of Object.entries(VARIANTES)) {
        test(`tras cinco fallos, ${caso} responde 429 aunque la clave sea correcta`, async () => {
            const ip = nuevaIp();
            assert.deepEqual(await enSerie(6, ip, 'f59_existe'), [401, 401, 401, 401, 401, 429]);
            assert.equal(await entrar(ip, variante, CLAVE), 429);
        });
    }

    test('un nombre que no existe se comporta igual que uno que existe, también con variantes', async () => {
        const secuencia = async (base) => {
            const ip = nuevaIp();
            return [...(await enSerie(3, ip, base)), await entrar(ip, base.toUpperCase()), await entrar(ip, base + '\u200b'), await entrar(ip, base.replace('e', 'é')), await entrar(ip, base)];
        };
        const existe = await secuencia('f59_existe');
        assert.deepEqual(existe, [401, 401, 401, 401, 401, 429, 429]);
        assert.deepEqual(await secuencia('f59_noexiste'), existe);
    });

    test('un nombre distinto para la base no queda bloqueado, ni el mismo nombre desde otra IP', async () => {
        const ip = nuevaIp();
        await enSerie(5, ip, 'pena');
        assert.equal(await entrar(ip, 'pena'), 429);
        assert.equal(await entrar(ip, 'peña'), 401);
        assert.equal(await entrar(nuevaIp(), 'pena'), 401);
    });

    test('las peticiones simultáneas también cuentan: solo cinco llegan a comprobar la clave', async () => {
        for (const nombre of ['f59_existe', 'f59_no_existe']) {
            const { espia } = espiarCompare();
            const ip = nuevaIp();
            const codigos = await Promise.all(Array.from({ length: 18 }, () => entrar(ip, nombre)));
            assert.deepEqual([contar(codigos, 401), contar(codigos, 429)], [5, 13], nombre);
            assert.equal(espia.mock.callCount(), 5);
            mock.restoreAll();
        }
    });

    test('un acceso correcto reinicia la cuenta y seis simultáneos no dan más de un 429', async () => {
        const ip = nuevaIp();
        await enSerie(4, ip, 'f59_existe');
        assert.equal(await entrar(ip, 'f59_existe', CLAVE), 200);
        assert.deepEqual(await enSerie(5, ip, 'f59_existe'), [401, 401, 401, 401, 401]);

        const otra = nuevaIp();
        const codigos = await Promise.all(Array.from({ length: 6 }, () => entrar(otra, 'f59_existe', CLAVE)));
        assert.ok(contar(codigos, 200) >= 5 && contar(codigos, 200) + contar(codigos, 429) === 6, codigos.join());
        assert.equal(await entrar(otra, 'f59_existe', CLAVE), 200, 'el 429 no deja la cuenta bloqueada');
    });

    test('un fallo técnico no cuenta como intento', async () => {
        const ip = nuevaIp();
        mock.method(bcrypt, 'compare', async () => {
            throw new Error('fallo simulado');
        });
        assert.deepEqual(await enSerie(6, ip, 'f59_existe'), [500, 500, 500, 500, 500, 500]);
        mock.restoreAll();
        assert.equal(await entrar(ip, 'f59_existe', CLAVE), 200);
    });

    // La última: deja la base sin conexión
    test('una IP bloqueada responde 429 sin consultar la base', async () => {
        const ip = nuevaIp();
        for (let i = 0; i < 30; i += 1) assert.equal(await entrar(ip, `rotacion_${i}`), 401);

        await cerrarPool();
        process.env.DB_DATABASE = 'conta_hogar_no_existe_test';
        assert.equal(await entrar(ip, 'rotacion_30'), 429);
        assert.equal(await entrar(nuevaIp(), 'rotacion_30'), 500, 'sin bloqueo sí se consulta la base');
    });
});
