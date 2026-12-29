// S-02: las credenciales no viajan en los argumentos del proceso hijo y el fichero de
// opciones temporal se crea con modo 600 y se borra siempre (también si falla).
//
// No se ejecuta ningún volcado real: `mysqldump` y `mysql` se sustituyen por un ejecutable
// de prueba (el único de PATH) que solo anota los argumentos y el fichero de opciones.
//
// Aislada (S-40): conexión inventada (DB_CONFIG_PATH), carpeta temporal propia (TMPDIR) y un PATH sin las
// herramientas reales. Aunque falte una simulada, no se llega a la base real ni a los temporales de otros.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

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
let backupDb;
let restoreDb;

/** Ejecutable de prueba que anota argumentos, fichero de opciones y su modo. */
function crearStub(nombre, codigo, mensajeDeError = '') {
    const ruta = path.join(dirStub, nombre);

    fs.writeFileSync(
        ruta,
        '#!' + process.execPath + NL +
            'const fs = require("node:fs");' + NL +
            'const extra = process.argv.slice(2).find((a) => a.startsWith("--defaults-extra-file="));' + NL +
            'const datos = { args: process.argv.slice(2), fichero: extra ? extra.split("=")[1] : null };' + NL +
            'if (datos.fichero) {' + NL +
            '    datos.modo = (fs.statSync(datos.fichero).mode & 0o777).toString(8);' + NL +
            '    datos.contenido = fs.readFileSync(datos.fichero, "utf8");' + NL +
            '}' + NL +
            'if (' +
            JSON.stringify(mensajeDeError) +
            ') console.error(' +
            JSON.stringify(mensajeDeError) +
            ');' +
            NL +
            'fs.writeFileSync(process.env.STIMON_ANOTACION, JSON.stringify(datos));' + NL +
            'process.exit(' + codigo + ');' + NL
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
    ({ backupDb, restoreDb } = await import('../src/db/db_maintenance.mjs'));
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
        assert.equal(fs.existsSync(datos.fichero), false, 'el fichero de opciones debe borrarse al terminar');
    });

    test('si el proceso falla, el fichero de opciones también se borra', async () => {
        crearStub('mysqldump', 2);

        await assert.rejects(() => backupDb(path.join(dirStub, 'fallido.sql')));

        const datos = leerAnotacion();

        assert.equal(fs.existsSync(datos.fichero), false, 'el fichero de opciones debe borrarse también al fallar');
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
        assert.equal(fs.existsSync(datos.fichero), false, 'el fichero de opciones debe borrarse');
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
