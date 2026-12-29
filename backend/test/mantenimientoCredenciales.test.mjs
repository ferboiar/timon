// S-02 y S-40 (DC-113): las credenciales no viajan en los argumentos del proceso hijo. El fichero de opciones se crea
// con modo 600 y se borra antes de lanzar la herramienta, que lo lee por el descriptor 3. También: herramienta ausente,
// tiempo máximo, disco lleno, restauración en curso y limpieza de temporales al parar y al arrancar.
//
// No se ejecuta ningún volcado real: `mysqldump` y `mysql` se sustituyen por un ejecutable
// de prueba (el único de PATH) que solo anota los argumentos y el fichero de opciones.
//
// Aislada (S-40): conexión inventada (DB_CONFIG_PATH), carpeta temporal propia (TMPDIR) y un PATH sin las
// herramientas reales. Aunque falte una simulada, no se llega a la base real ni a los temporales de otros.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, mock, test } from 'node:test';

import express from 'express';


const NL = String.fromCharCode(10);
const VOLCADO = [
    '-- MariaDB dump 10.19',
    "DROP TABLE IF EXISTS `x`;",
    'CREATE TABLE `x` (id int);',
    ''
].join(NL);

const contrasena = 'inventada-S40';
const BASE = 's40_inventada_test';
const anterior = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR };
const dirStub = fs.mkdtempSync(path.join(os.tmpdir(), 'timon-stub-'));
const anotacion = path.join(dirStub, 'anotacion.json');
let mantenimiento;
let backupDb;
let restoreDb;

/** Ejecutable de prueba que anota argumentos, fichero de opciones y su modo. Con `espera`, no termina hasta entonces. */
function crearStub(nombre, codigo, mensajeDeError = '', espera = 0) {
    const ruta = path.join(dirStub, nombre);

    fs.writeFileSync(
        ruta,
        '#!' + process.execPath + NL +
            'const fs = require("node:fs");' + NL +
            'const extra = process.argv.slice(2).find((a) => a.startsWith("--defaults-extra-file="));' + NL +
            'const datos = { args: process.argv.slice(2), fichero: extra ? extra.split("=")[1] : null };' + NL +
            'if (datos.fichero) {' + NL +
            '    const estado = fs.fstatSync(3);' + NL +
            '    datos.modo = (estado.mode & 0o777).toString(8);' + NL +
            '    datos.enlaces = estado.nlink;' + NL +
            '    datos.contenido = fs.readFileSync(datos.fichero, "utf8");' + NL +
            '}' + NL +
            'if (' +
            JSON.stringify(mensajeDeError) +
            ') console.error(' +
            JSON.stringify(mensajeDeError) +
            ');' +
            NL +
            'fs.writeFileSync(process.env.STIMON_ANOTACION, JSON.stringify(datos));' + NL +
            (espera ? 'process.stdout.write("-- MariaDB dump\\n"); setTimeout(() => {}, ' + espera + ');' : 'process.exit(' + codigo + ');') + NL
    );
    fs.chmodSync(ruta, 0o755);
}

/** Lee lo que anotó el último ejecutable de prueba. */
function leerAnotacion() {
    return JSON.parse(fs.readFileSync(anotacion, 'utf8'));
}

before(async () => {
    const rutaConfig = path.join(dirStub, 'conexion.env');
    fs.writeFileSync(rutaConfig, ['DB_HOST=127.0.0.1', 'DB_PORT=1', 'DB_USER=inventado', 'DB_PASSWORD=' + contrasena, 'DB_DATABASE=' + BASE, ''].join(NL), { mode: 0o600 });

    delete process.env.DB_MAINT_USER;
    delete process.env.DB_MAINT_PASSWORD;
    Object.assign(process.env, { DB_CONFIG_PATH: rutaConfig, STIMON_ANOTACION: anotacion, PATH: dirStub, TMPDIR: dirStub });

    // Después de DB_CONFIG_PATH: la ruta se resuelve al cargar el módulo
    mantenimiento = await import('../src/db/db_maintenance.mjs');
    ({ backupDb, restoreDb } = mantenimiento);
    const { getDbConfig } = await import('../src/db/db_utilsConn.mjs');
    assert.equal((await getDbConfig()).config.DB_DATABASE, BASE);
});

after(() => {
    process.env.PATH = anterior.PATH;
    if (anterior.TMPDIR === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = anterior.TMPDIR;
    delete process.env.STIMON_ANOTACION;
    fs.rmSync(dirStub, { recursive: true, force: true });
});

/** Ficheros de la carpeta temporal de la prueba que empiezan por `prefijo`. */
const temporales = (prefijo) => fs.readdirSync(dirStub).filter((nombre) => nombre.startsWith(prefijo));

describe('S-02: credenciales del mantenimiento', () => {
    test('el backup no lleva la contraseña en los argumentos y borra el fichero de opciones', async () => {
        crearStub('mysqldump', 0);

        const destino = path.join(dirStub, 'volcado.sql');

        await backupDb(destino);

        const datos = leerAnotacion();

        assert.equal(datos.args.some((argumento) => argumento.startsWith('--password')), false, 'no debe usarse --password');
        assert.ok(datos.args.includes('--routines'), 'el volcado debe pedir las rutinas (O-06)');
        assert.ok(datos.args.includes('--events'), 'el volcado debe pedir los eventos (O-06)');
        assert.equal(datos.args.some((argumento) => argumento.includes(contrasena)), false, 'la contraseña no puede estar en los argumentos');
        assert.ok(datos.fichero, 'debe usarse --defaults-extra-file');
        assert.equal(datos.modo, '600', 'el fichero de opciones debe ser privado');
        assert.equal(datos.contenido.includes(contrasena), true, 'la contraseña va dentro del fichero de opciones');
        assert.equal(datos.fichero, '/dev/fd/3');
        assert.equal(datos.enlaces, 0, 'el fichero ya está borrado cuando la herramienta lo lee');
    });

    test('si el proceso falla, el fichero de opciones también se borra', async () => {
        crearStub('mysqldump', 2);

        await assert.rejects(() => backupDb(path.join(dirStub, 'fallido.sql')));

        assert.deepEqual(temporales('timon-mysql-'), [], 'el fichero de opciones debe borrarse también al fallar');
        assert.equal(fs.existsSync(path.join(dirStub, 'fallido.sql')), false, 'no debe quedar un volcado a medias');
    });

    test('la restauración usa el mismo mecanismo y limpia la copia previa', async () => {
        crearStub('mysqldump', 0);
        crearStub('mysql', 0);

        const dump = path.join(dirStub, 'volcado-valido.sql');

        fs.writeFileSync(dump, VOLCADO);

        await restoreDb(dump);

        const datos = leerAnotacion();

        assert.equal(datos.args.some((argumento) => argumento.startsWith('--password')), false, 'no debe usarse --password');
        assert.equal(datos.args.some((argumento) => argumento.includes(contrasena)), false, 'la contraseña no puede estar en los argumentos');
        assert.deepEqual(temporales('timon-mysql-'), [], 'el fichero de opciones debe borrarse');
        assert.deepEqual(
            fs.readdirSync(os.tmpdir()).filter((fichero) => fichero.startsWith('timon-pre-restore-')),
            [],
            'la copia previa debe borrarse tras una restauración correcta'
        );
    });

    test('un ERROR 1227 al restaurar se explica como falta de SET USER', async () => {
        crearStub('mysqldump', 0);
        crearStub('mysql', 1, 'ERROR 1227 (42000) at line 1: Access denied; you need (at least one of) the SUPER, SET USER privilege(s) for this operation');

        const dump = path.join(dirStub, 'volcado-definer.sql');

        fs.writeFileSync(dump, VOLCADO);

        const error = await restoreDb(dump)
            .then(() => null)
            .catch((capturado) => capturado);

        // La copia previa se conserva a propósito cuando la restauración falla
        for (const fichero of fs.readdirSync(os.tmpdir()).filter((nombre) => nombre.startsWith('timon-pre-restore-'))) {
            fs.rmSync(path.join(os.tmpdir(), fichero), { force: true });
        }

        assert.ok(error, 'debe rechazar la restauración');
        assert.equal(error.status, 409);
        assert.equal(error.codigo, 'RESTAURACION_SIN_SET_USER');
        assert.match(error.message, /SET USER/);
    });
});

describe('S-40: la copia y la restauración no detienen el servidor ni dejan credenciales (DC-113)', () => {
    const valores = {};
    const pausa = (ms) => new Promise((resolver) => setTimeout(resolver, ms));
    const fallo = (promesa) =>
        promesa.then(
            () => null,
            (error) => error
        );
    const destino = path.join(dirStub, 'timon-backup-prueba.sql');
    const volcado = path.join(dirStub, 'origen.sql');

    before(() => Object.assign(valores, mantenimiento.TIEMPOS));

    beforeEach(() => {
        mock.restoreAll();
        Object.assign(mantenimiento.TIEMPOS, valores);
        for (const nombre of [...temporales('timon-'), 'mysqldump', 'mysql', 'anotacion.json']) fs.rmSync(path.join(dirStub, nombre), { force: true });
        fs.writeFileSync(volcado, VOLCADO);
    });

    /** Espera a que la herramienta simulada haya anotado su arranque. */
    async function arrancada() {
        for (let i = 0; i < 200 && !fs.existsSync(anotacion); i += 1) await pausa(20);
        await pausa(50);
    }

    test('los tiempos son los acordados', () => {
        assert.deepEqual(valores, { copia: 270_000, avisoRestauracion: 600_000, restauracion: 1_800_000 });
    });

    test('sin mysqldump, la copia y la restauración rechazan con ENOENT y no dejan nada', async () => {
        assert.equal((await fallo(backupDb(destino)))?.code, 'ENOENT');
        assert.equal((await fallo(restoreDb(volcado)))?.code, 'ENOENT');
        await pausa(50);
        assert.deepEqual(temporales('timon-'), []);
    });

    test('sin mysql, la restauración rechaza con ENOENT y conserva la copia previa', async () => {
        crearStub('mysqldump', 0);
        assert.equal((await fallo(restoreDb(volcado)))?.code, 'ENOENT');
        assert.deepEqual(temporales('timon-mysql-'), []);
        assert.equal(temporales('timon-pre-restore-').length, 1);
    });

    test('sin mysqldump, la ruta responde 500 con el motivo y el servidor sigue', async () => {
        const { default: rutas } = await import('../src/routes/mantenimientoDB.mjs');
        const manejador = rutas.stack.find((capa) => capa.route?.path === '/backup').route.stack.at(-1).handle;
        const servidor = http.createServer(express().get('/copia', manejador));
        await new Promise((resolver) => servidor.listen(0, '127.0.0.1', resolver));
        try {
            for (let i = 0; i < 2; i += 1) {
                const respuesta = await fetch(`http://127.0.0.1:${servidor.address().port}/copia`);
                assert.equal(respuesta.status, 500);
                assert.match((await respuesta.json()).error, /La herramienta de copia de seguridad no está instalada en el servidor\./);
            }
        } finally {
            servidor.closeAllConnections();
            await new Promise((resolver) => servidor.close(resolver));
        }
    });

    test('la contraseña con caracteres raros llega entera, también con un espacio al final, junto al servidor y al usuario', async () => {
        const conexion = process.env.DB_CONFIG_PATH;
        const original = fs.readFileSync(conexion, 'utf8');
        const { serializarValor } = await import('../src/db/db_utilsConn.mjs');
        crearStub('mysqldump', 0);
        try {
            for (const rara of ['final ', ' a"b#c;d', 'ñ€\\x']) {
                fs.writeFileSync(conexion, original.replace('DB_PASSWORD=' + contrasena, 'DB_PASSWORD=' + serializarValor('DB_PASSWORD', rara)));
                await backupDb(destino);
                const { contenido, args } = leerAnotacion();
                assert.equal(args[0], '--defaults-extra-file=/dev/fd/3', JSON.stringify(rara));
                assert.ok(contenido.includes('host="127.0.0.1"') && contenido.includes('user="inventado"'), contenido);
                assert.ok(contenido.includes('password="' + rara.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'), contenido);
            }
        } finally {
            fs.writeFileSync(conexion, original);
        }
    });

    test('una copia que no termina se corta con 504 y no deja nada', async () => {
        crearStub('mysqldump', 0, '', 20_000);
        mantenimiento.TIEMPOS.copia = 600;
        const inicio = Date.now();
        const error = await fallo(backupDb(destino));
        assert.ok(Date.now() - inicio < 5000, 'se corta la herramienta, no se la espera');
        assert.equal(error.status, 504);
        assert.equal(error.codigo, 'COPIA_TIEMPO_AGOTADO');
        assert.deepEqual(temporales('timon-'), []);
    });

    test('si la copia previa no termina, 504, dice que la base no ha cambiado y no llama a mysql', async () => {
        crearStub('mysqldump', 0, '', 20_000);
        mantenimiento.TIEMPOS.copia = 600;
        const error = await fallo(restoreDb(volcado));
        assert.equal(error.status, 504);
        assert.match(error.message, /La base de datos no ha cambiado\.$/);
        assert.deepEqual(temporales('timon-'), []);
    });

    test('una restauración larga avisa, se corta con 504, deja la ruta de la copia previa en el log y libera el bloqueo', async () => {
        crearStub('mysqldump', 0);
        crearStub('mysql', 0, '', 20_000);
        Object.assign(mantenimiento.TIEMPOS, { avisoRestauracion: 200, restauracion: 1000 });
        const avisos = mock.method(console, 'warn', () => {});
        const errores = mock.method(console, 'error', () => {});
        const inicio = Date.now();
        const error = await fallo(restoreDb(volcado));
        assert.ok(Date.now() - inicio < 5000, 'se corta la herramienta, no se la espera');
        assert.equal(error.status, 504);
        assert.equal(error.codigo, 'RESTAURACION_TIEMPO_AGOTADO');
        const [previa] = temporales('timon-pre-restore-');
        assert.ok(previa);
        assert.equal(avisos.mock.calls.filter((c) => String(c.arguments[0]).includes('sigue en marcha')).length, 1);
        assert.ok(errores.mock.calls.some((c) => String(c.arguments[0]).includes(previa)), 'la ruta de la copia previa queda en el log');
        mock.restoreAll();

        crearStub('mysql', 0);
        await restoreDb(volcado);
    });

    test('con una restauración en curso, otra o una copia responden 409; al terminar, se puede de nuevo', async () => {
        crearStub('mysqldump', 0);
        crearStub('mysql', 0, '', 1500);
        const primera = restoreDb(volcado);
        await pausa(100);
        for (const segunda of [() => restoreDb(volcado), () => backupDb(destino)]) {
            const error = await fallo(segunda());
            assert.equal(error?.status, 409);
            assert.equal(error.codigo, 'RESTAURACION_EN_CURSO');
        }
        assert.equal(fs.existsSync(destino), false);
        await primera;
        crearStub('mysql', 0);
        await restoreDb(volcado);
        await backupDb(destino);
    });

    test('disco lleno: ni la contraseña ni el volcado quedan a medias', async () => {
        crearStub('mysqldump', 0);
        const lleno = Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
        const escribir = fs.promises.writeFile;
        mock.method(fs.promises, 'writeFile', async (ruta, contenido, opciones) => {
            await escribir(ruta, String(contenido).slice(0, 20), opciones);
            throw lleno;
        });
        assert.equal((await fallo(backupDb(destino)))?.code, 'ENOSPC');
        assert.deepEqual(temporales('timon-'), []);
        mock.restoreAll();

        fs.symlinkSync('/dev/full', destino);
        fs.writeFileSync(path.join(dirStub, 'mysqldump'), '#!' + process.execPath + NL + 'process.stdout.write("x".repeat(500000));');
        assert.equal((await fallo(backupDb(destino)))?.code, 'ENOSPC');
        assert.deepEqual(temporales('timon-'), []);
    });

    for (const senal of ['SIGTERM', 'SIGINT', 'SIGUSR2', 'SIGHUP']) {
        test(`al parar con ${senal} a mitad de copia no quedan temporales propios ni procesos`, async () => {
            crearStub('mysqldump', 0, '', 20_000);
            const ajeno = path.join(dirStub, 'timon-backup-1-ajeno.sql');
            const previa = path.join(dirStub, 'timon-pre-restore-x.sql');
            fs.writeFileSync(ajeno, '');
            fs.writeFileSync(previa, '');
            const guion = `
                const { default: fs } = await import('node:fs');
                const m = await import(${JSON.stringify(new URL('../src/db/db_maintenance.mjs', import.meta.url).href)});
                m.vigilarParada();
                fs.writeFileSync(m.rutaTemporal('restore', '.sql'), 'subida');
                await m.backupDb(m.rutaTemporal('backup', '.sql'));`;
            const hijo = spawn(process.execPath, ['--input-type=module', '-e', guion], { stdio: 'ignore' });
            const fin = new Promise((resolver) => hijo.on('close', (codigo, recibida) => resolver(recibida)));
            await arrancada();
            assert.equal(temporales(`timon-backup-${hijo.pid}-`).length, 1);
            assert.equal(temporales(`timon-restore-${hijo.pid}-`).length, 1);
            hijo.kill(senal);
            assert.equal(await fin, senal);
            assert.deepEqual(temporales('timon-').sort(), [path.basename(ajeno), path.basename(previa)]);
            await pausa(100);
            const vivos = fs.readdirSync('/proc').filter((pid) => {
                try {
                    return /^\d+$/.test(pid) && fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(path.join(dirStub, 'mysqldump'));
                } catch {
                    return false;
                }
            });
            assert.deepEqual(vivos, []);
        });
    }

    test('al parar durante la copia previa no queda una copia previa a medias', async () => {
        crearStub('mysqldump', 0, '', 20_000);
        const guion = `
            const m = await import(${JSON.stringify(new URL('../src/db/db_maintenance.mjs', import.meta.url).href)});
            m.vigilarParada();
            await m.restoreDb(${JSON.stringify(volcado)});`;
        const hijo = spawn(process.execPath, ['--input-type=module', '-e', guion], { stdio: 'ignore' });
        const fin = new Promise((resolver) => hijo.on('close', resolver));
        await arrancada();
        assert.equal(temporales('timon-').length, 1);
        hijo.kill('SIGTERM');
        await fin;
        assert.deepEqual(temporales('timon-'), []);
    });

    test('al arrancar borra los temporales de más de una hora, nunca las copias previas, y avisa de ellas', () => {
        const crear = (nombre, minutos) => {
            const ruta = path.join(dirStub, nombre);
            fs.writeFileSync(ruta, '');
            fs.utimesSync(ruta, new Date(), new Date(Date.now() - minutos * 60_000));
        };
        for (const tipo of ['mysql', 'backup', 'restore']) {
            crear(`timon-${tipo}-viejo`, 61);
            crear(`timon-${tipo}-nuevo`, 59);
        }
        crear('timon-pre-restore-viejo.sql', 6000);
        crear('timon-otra-cosa', 6000);
        const avisos = mock.method(console, 'warn', () => {});
        mantenimiento.limpiarTemporalesAntiguos();
        assert.deepEqual(temporales('timon-').sort(), ['timon-backup-nuevo', 'timon-mysql-nuevo', 'timon-otra-cosa', 'timon-pre-restore-viejo.sql', 'timon-restore-nuevo']);
        assert.ok(avisos.mock.calls.some((c) => String(c.arguments[0]).includes('timon-pre-restore-viejo.sql')));
    });

    test('el servidor limpia al arrancar y vigila la parada', () => {
        const servidor = fs.readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8');
        assert.match(servidor, /^limpiarTemporalesAntiguos\(\);$/m);
        assert.match(servidor, /^vigilarParada\(\);$/m);
    });
});
