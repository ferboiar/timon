// S-03: rutas de la configuración de la conexión (regresión de S-02/S-03).
// S-04a: el token lleva `ver` y verifyAdmin carga el usuario vigente; la prueba usa
// una base *_test y un fichero de configuración temporal (DB_CONFIG_PATH).
// S-36 (DC-112): límite de copias y restauraciones, y ficheros temporales. Va aquí porque la copia vuelca la base del
// fichero de conexión, no la del entorno: sin DB_CONFIG_PATH se volcaría la real.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import { after, before, describe, mock, test } from 'node:test';

import express from 'express';
import jwt from 'jsonwebtoken';
import mysql from 'mysql2/promise';

const base = (process.env.TEST_DB_NAME ?? 'conta_hogar_test').replace(/_test$/, '');
const dbName = base + '_s04_rutas_test';
if (!/_test$/.test(dbName)) throw new Error(`La base de pruebas debe terminar en _test: ${dbName}`);

const conexion = {
    host: process.env.TEST_DB_HOST ?? 'mariadb-test',
    port: Number(process.env.TEST_DB_PORT ?? 3306),
    user: process.env.TEST_DB_USER ?? 'root',
    password: process.env.TEST_DB_PASSWORD ?? 'test_root_pw',
    multipleStatements: true
};

const configPath = '/tmp/timon-s04-rutas-' + process.pid + '.env';

let servidor;
let origen;
let token;
let db;
let cerrarPool;
let config;
let getDbConfig;
let router;

before(async () => {
    const admin = await mysql.createConnection(conexion);
    await admin.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(dbName)}`);
    await admin.query(`CREATE DATABASE ${mysql.escapeId(dbName)} CHARACTER SET utf8mb4 COLLATE utf8mb4_spanish_ci`);
    await admin.end();

    db = await mysql.createConnection({ ...conexion, database: dbName });
    for (const fichero of ['0001_baseline.sql', '0008_sesion_revocable.sql']) {
        await db.query(await readFile(new URL(`../src/db/migrations/${fichero}`, import.meta.url), 'utf8'));
    }
    await db.query(`INSERT INTO users (id, username, email, password, rol) VALUES (1, 'prueba', 'prueba@example.test', 'x', 'admin'), (2, 'normal', 'normal@example.test', 'x', 'user')`);

    fs.writeFileSync(configPath, `DB_HOST=${conexion.host}\nDB_PORT=${conexion.port}\nDB_USER=${conexion.user}\nDB_PASSWORD=${conexion.password}\nDB_DATABASE=${dbName}\n`, { mode: 0o600 });

    Object.assign(process.env, {
        DB_HOST: conexion.host,
        DB_PORT: String(conexion.port),
        DB_USER: conexion.user,
        DB_PASSWORD: conexion.password,
        DB_DATABASE: dbName,
        DB_CONFIG_PATH: configPath,
        JWT_SECRET: process.env.JWT_SECRET || 'secreto-s04-rutas',
        JWT_EXPIRATION: process.env.JWT_EXPIRATION || '1h'
    });

    ({ default: router } = await import('../src/routes/conexionDB.mjs'));
    const { default: mantenimiento } = await import('../src/routes/mantenimientoDB.mjs');
    ({ config } = await import('../src/config/env.mjs'));
    ({ getDbConfig } = await import('../src/db/db_utilsConn.mjs'));
    ({ closePool: cerrarPool } = await import('../src/db/db_connection.mjs'));

    const app = express();
    app.use(express.json());
    app.use('/api/db-config', router);
    app.use('/api/db', mantenimiento);

    await new Promise((resolver) => {
        servidor = app.listen(0, resolver);
    });

    origen = 'http://127.0.0.1:' + servidor.address().port;
    token = jwt.sign({ id: 1, username: 'prueba', rol: 'admin', ver: 0 }, config.jwt.secret, { expiresIn: '1h' });
});

after(async () => {
    if (servidor) servidor.close();
    if (cerrarPool) await cerrarPool();
    if (db) await db.end();

    const admin = await mysql.createConnection(conexion);
    await admin.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(dbName)}`);
    await admin.end();

    try {
        fs.unlinkSync(configPath);
    } catch {
        // El temporal puede no existir si el before falló antes de crearlo.
    }
});

/** Petición con el token de administrador. */
async function peticion(ruta, metodo, cuerpo) {
    const opciones = { method: metodo, headers: { Authorization: 'Bearer ' + token } };

    if (cuerpo) {
        opciones.headers['Content-Type'] = 'application/json';
        opciones.body = JSON.stringify(cuerpo);
    }

    const respuesta = await fetch(origen + ruta, opciones);

    return { estado: respuesta.status, cuerpo: await respuesta.json().catch(() => null) };
}

const CAMPOS = {
    DB_HOST: 'servidor',
    DB_PORT: '3306',
    DB_USER: 'usuario',
    DB_DATABASE: 'base'
};

describe('S-03: rutas de configuración de la conexión', () => {
    test('GET /api/db-config/password ya no existe', async () => {
        const respuesta = await peticion('/api/db-config/password', 'GET');

        assert.equal(respuesta.estado, 404);
    });

    test('PUT con los campos obligatorios vacíos responde 400', async () => {
        const respuesta = await peticion('/api/db-config', 'PUT', { DB_HOST: ' ', DB_PORT: '', DB_USER: '', DB_DATABASE: '' });

        assert.equal(respuesta.estado, 400);
        assert.equal(respuesta.cuerpo.codigo, 'CAMPOS_OBLIGATORIOS');
    });

    test('PUT con el puerto fuera de rango responde 400', async () => {
        const respuesta = await peticion('/api/db-config', 'PUT', { ...CAMPOS, DB_PORT: '70000' });

        assert.equal(respuesta.estado, 400);
        assert.equal(respuesta.cuerpo.codigo, 'PUERTO_NO_VALIDO');
    });

    test('PUT con una clave no admitida responde 400', async () => {
        const respuesta = await peticion('/api/db-config', 'PUT', { ...CAMPOS, CLAVE_INVENTADA: 'x' });

        assert.equal(respuesta.estado, 400);
        assert.equal(respuesta.cuerpo.codigo, 'CLAVES_NO_ADMITIDAS');
    });
});

describe('S-02: la prueba de conexión usa la contraseña guardada', () => {
    test('POST /api/db-config/test con la contraseña vacía conecta con la guardada', async (contexto) => {
        const { config: guardada } = await getDbConfig();

        if (!guardada.DB_HOST) {
            contexto.skip('la configuración no tiene host');
            return;
        }

        const respuesta = await peticion('/api/db-config/test', 'POST', {
            DB_HOST: guardada.DB_HOST,
            DB_PORT: guardada.DB_PORT,
            DB_USER: guardada.DB_USER,
            DB_DATABASE: guardada.DB_DATABASE,
            DB_PASSWORD: ''
        });

        assert.equal(respuesta.estado, 200, 'la contraseña guardada debe usarse cuando el campo va vacío');
    });
});

describe('S-36: límite de copias y restauraciones, y ficheros temporales (DC-112)', () => {
    let ultimaIp = 1;
    /** Cada prueba usa su propia dirección local: el límite se cuenta por IP. */
    const nuevaIp = () => `127.0.0.${(ultimaIp += 1)}`;
    const tokenDe = (id) => jwt.sign({ id, ver: 0 }, config.jwt.secret, { expiresIn: '1h' });

    /** Ficheros que deja una subida: los que nombra el servidor y los que nombraba multer. */
    const subidas = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('timon-restore-') || /^[0-9a-f]{32}$/.test(f));

    before(async () => {
        const { config: enUso } = await getDbConfig();
        assert.equal(enUso.DB_DATABASE, dbName, 'la copia debe volcar la base de esta prueba');
    });

    function pedir(ip, metodo, ruta, { cabeceras = {}, cuerpo, usuario = 1 } = {}) {
        return new Promise((resolver, rechazar) => {
            const opciones = { host: '127.0.0.1', port: servidor.address().port, path: '/api/db' + ruta, method: metodo, localAddress: ip, agent: false, headers: { Authorization: 'Bearer ' + tokenDe(usuario), ...cabeceras } };
            const peticion = http.request(opciones, (respuesta) => {
                const trozos = [];
                respuesta.on('data', (trozo) => trozos.push(trozo));
                respuesta.on('end', () => {
                    const texto = Buffer.concat(trozos).toString();
                    const json = /json/.test(respuesta.headers['content-type'] || '');
                    resolver({ estado: respuesta.statusCode, cabeceras: respuesta.headers, cuerpo: json ? JSON.parse(texto) : texto });
                });
            });
            peticion.on('error', rechazar);
            peticion.end(cuerpo);
        });
    }

    const copiar = (ip, opciones) => pedir(ip, 'GET', '/backup', opciones);
    const restaurar = (ip, opciones) => pedir(ip, 'POST', '/restore', opciones);

    /** Sube un fichero que no es un volcado: responde 400 sin tocar la base. */
    function subir(ip, { nombre = 'copia.sql', contenido = 'esto no es un volcado' } = {}) {
        const cuerpo = Buffer.concat([Buffer.from(`--x\r\nContent-Disposition: form-data; name="backupFile"; filename="${nombre}"\r\nContent-Type: application/sql\r\n\r\n`), Buffer.from(contenido), Buffer.from('\r\n--x--\r\n')]);
        return restaurar(ip, { cabeceras: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': cuerpo.length }, cuerpo });
    }

    async function estados(veces, pedirUna) {
        const codigos = [];
        for (let i = 0; i < veces; i += 1) codigos.push((await pedirUna()).estado);
        return codigos;
    }

    function comprobarLimite(respuesta, clave, mensaje, codigo) {
        assert.equal(respuesta.estado, 429);
        assert.deepEqual(respuesta.cuerpo, { [clave]: mensaje, codigo });
        const espera = Number(respuesta.cabeceras['retry-after']);
        assert.ok(espera > 800 && espera <= 900, 'Retry-After: ' + espera);
    }

    test('la copia 11 responde 429; las diez correctas cuentan y la restauración tiene su propio cupo', async () => {
        const ip = nuevaIp();
        assert.deepEqual(await estados(10, () => copiar(ip)), Array(10).fill(200));

        const trazas = mock.method(console, 'log', () => {});
        const bloqueada = await copiar(ip);
        const lineas = trazas.mock.calls.map((c) => String(c.arguments[0]));
        trazas.mock.restore();

        comprobarLimite(bloqueada, 'error', 'Se ha llegado al límite de 10 copias de seguridad cada 15 minutos. Espera unos minutos e inténtalo de nuevo.', 'LIMITE_COPIAS');
        assert.ok(lineas.some((l) => /^mantenimientoDB - copia de seguridad limitada: usuario 1 desde .*127\.0\.0\.\d+$/.test(l)), JSON.stringify(lineas));
        assert.equal(lineas.some((l) => l.includes('volcado generado')), false, 'no se genera la copia');
        assert.equal((await restaurar(ip)).estado, 400);
        assert.equal((await copiar(nuevaIp())).estado, 200, 'otra IP no está limitada');
    });

    test('la restauración 11 responde 429 sin recibir el fichero, y la copia tiene su propio cupo', async () => {
        const ip = nuevaIp();
        assert.deepEqual(await estados(10, () => restaurar(ip)), Array(10).fill(400));

        const crear = mock.method(fs, 'createWriteStream');
        const bloqueada = await subir(ip, { contenido: Buffer.alloc(20 * 1024 * 1024, 65) });
        const escritos = crear.mock.callCount();
        crear.mock.restore();

        comprobarLimite(bloqueada, 'message', 'Se ha llegado al límite de 10 restauraciones cada 15 minutos. Espera unos minutos e inténtalo de nuevo.', 'LIMITE_RESTAURACIONES');
        assert.equal(escritos, 0, 'el fichero no llega al disco');
        assert.equal((await copiar(ip)).estado, 200);
    });

    test('quien no es administrador recibe 403 y no gasta el cupo de su IP', async () => {
        const ip = nuevaIp();
        assert.deepEqual(await estados(11, () => copiar(ip, { usuario: 2 })), Array(11).fill(403));
        assert.deepEqual(await estados(11, () => restaurar(ip, { usuario: 2 })), Array(11).fill(403));
        assert.equal((await copiar(ip)).estado, 200);
        assert.equal((await restaurar(ip)).estado, 400);
    });

    test('dos administradores con la misma IP comparten el cupo', async () => {
        const ip = nuevaIp();
        await db.query("INSERT INTO users (id, username, email, password, rol) VALUES (3, 'otro', 'otro@example.test', 'x', 'admin')");
        assert.deepEqual(await estados(10, () => restaurar(ip)), Array(10).fill(400));
        assert.equal((await restaurar(ip, { usuario: 3 })).estado, 429);
    });

    test('el fichero subido lleva el nombre que elige el servidor y se borra al terminar', async () => {
        const antes = subidas();
        for (const nombre of ['copia.sql', '../../../tmp/timon-fuera.sql', '/etc/passwd']) {
            const borrar = mock.method(fs, 'unlink');
            const respuesta = await subir(nuevaIp(), { nombre });
            const rutas = borrar.mock.calls.map((c) => String(c.arguments[0]));
            borrar.mock.restore();

            assert.equal(respuesta.estado, 400);
            assert.equal(respuesta.cuerpo.codigo, 'VOLCADO_NO_VALIDO');
            assert.equal(rutas.length, 1, JSON.stringify(rutas));
            assert.match(rutas[0].slice(os.tmpdir().length), new RegExp(`^/timon-restore-${process.pid}-[0-9a-f-]{36}\\.sql$`));
        }
        await new Promise((resolver) => setTimeout(resolver, 50));
        assert.deepEqual(subidas(), antes);
    });

    test('un fichero de más de 100 MB responde 413 y no deja el parcial', async () => {
        const antes = subidas();
        const respuesta = await subir(nuevaIp(), { contenido: Buffer.alloc(101 * 1024 * 1024, 65) });
        assert.equal(respuesta.estado, 413);
        assert.equal(respuesta.cuerpo.codigo, 'VOLCADO_DEMASIADO_GRANDE');
        assert.deepEqual(subidas(), antes);
    });

    test('una subida cortada a medias no deja el parcial', async () => {
        const antes = subidas();
        await new Promise((resolver) => {
            const opciones = { host: '127.0.0.1', port: servidor.address().port, path: '/api/db/restore', method: 'POST', localAddress: nuevaIp(), agent: false, headers: { Authorization: 'Bearer ' + tokenDe(1), 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': 10_000_000 } };
            const peticion = http.request(opciones);
            peticion.on('error', () => {});
            peticion.on('close', resolver);
            peticion.write('--x\r\nContent-Disposition: form-data; name="backupFile"; filename="a.sql"\r\n\r\n' + 'A'.repeat(200_000));
            const espera = setInterval(() => {
                if (subidas().length > antes.length) {
                    clearInterval(espera);
                    peticion.destroy();
                }
            }, 20);
        });
        for (let i = 0; i < 100 && subidas().length > antes.length; i += 1) await new Promise((resolver) => setTimeout(resolver, 20));
        assert.deepEqual(subidas(), antes);
    });
});
