#!/usr/bin/env node
// Ciclo de la réplica de las pruebas E2E (O-25): `crear`, `migrar <nnnn>`, `estado` y `eliminar`; la guarda de nombre va antes de leer credenciales o conectar y sustituye el SQL suelto de las pasadas.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import mysql from 'mysql2/promise';

import { baseDeReplica, esNumeroDeMigracion } from '../tests/helpers/bases.mjs';
import { ejecutarMigracion, leerEnv } from './base-pruebas.mjs';
import { RAIZ_REPO } from './entorno.mjs';
import { estadoServidores } from './servidores.mjs';
import { conTiempo } from './tiempo.mjs';

const BASE = process.env.E2E_TEST_DB_NAME ?? 'conta_hogar_e2e_test',
    RUTA_CONFIG = '/tmp/timon-e2e-db-connection';

async function conAdmin(fn) {
    const pruebas = leerEnv(path.join(RAIZ_REPO, 'backend/test/.env.test'));
    if (!pruebas.TEST_DB_HOST || !pruebas.TEST_DB_USER) throw new Error('Faltan TEST_DB_* en backend/test/.env.test');
    const admin = await mysql.createConnection({ host: pruebas.TEST_DB_HOST, port: Number(pruebas.TEST_DB_PORT), user: pruebas.TEST_DB_USER, password: pruebas.TEST_DB_PASSWORD, multipleStatements: true });
    try {
        return await fn(admin);
    } finally {
        await admin.end();
    }
}

const existe = async (admin) => (await admin.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [BASE]))[0].length > 0;

async function informar(admin) {
    const [sesiones] = await admin.query('SELECT DB, COUNT(*) AS cuantas FROM information_schema.PROCESSLIST WHERE DB IS NOT NULL GROUP BY DB');
    const [grants] = await admin.query('SHOW GRANTS FOR CURRENT_USER()');
    const global = grants.some((fila) => /ALL PRIVILEGES|PROCESS/.test(Object.values(fila)[0]) && / ON \*\.\*/.test(Object.values(fila)[0]));
    const servidores = await estadoServidores();
    console.log(`[replica] ${BASE}: ${(await existe(admin)) ? 'existe' : 'no existe'}`);
    if (!global) console.log('[replica] AVISO: sin privilegio PROCESS la lista de sesiones no es fiable (solo las propias).');
    for (const { DB, cuantas } of sesiones) console.log(`[replica] sesiones en ${DB}: ${cuantas}${DB === 'conta_hogar' ? ' — AVISO: es la base real' : ''}`);
    const volcados = fs.readdirSync(os.tmpdir()).filter((f) => /^timon-clon-.*\.(sql|cnf)$/.test(f));
    console.log(`[replica] volcados en /tmp: ${volcados.join(', ') || 'ninguno'}`);
    console.log(`[replica] fichero de credenciales ${RUTA_CONFIG}: ${fs.existsSync(RUTA_CONFIG) ? 'existe' : 'no existe'}`);
    console.log(`[replica] puertos: 5173 ${servidores.frontend ? 'en escucha' : 'libre'}, 3000 ${servidores.backend ? 'en escucha' : 'libre'}`);
}

async function crear() {
    if (await conAdmin(existe)) throw new Error(`la réplica ya existe: usa estado y eliminar (${BASE})`);
    execFileSync(process.execPath, [path.join(RAIZ_REPO, 'e2e/scripts/prepara-base-pruebas.mjs'), RUTA_CONFIG], { cwd: RAIZ_REPO, env: { ...process.env, E2E_CLONAR: '1', E2E_TEST_DB_NAME: BASE }, stdio: 'inherit' });
}

async function migrar(numero) {
    if (!esNumeroDeMigracion(numero)) throw new Error(`migrar necesita cuatro dígitos (recibido: ${numero})`);
    const ficheros = fs.readdirSync(path.join(RAIZ_REPO, 'backend/src/db/migrations')).filter((f) => f.startsWith(numero + '_') && f.endsWith('.sql'));
    if (ficheros.length !== 1) throw new Error(`migración ${numero} no única: ${ficheros.join(', ') || 'ninguna'}`);
    await conAdmin(async (admin) => {
        if (!(await existe(admin))) throw new Error(`la réplica no existe: usa crear (${BASE})`);
        await admin.query('USE ' + mysql.escapeId(BASE));
        await ejecutarMigracion(admin, fs.readFileSync(path.join(RAIZ_REPO, 'backend/src/db/migrations', ficheros[0]), 'utf8'));
        console.log(`[replica] migración aplicada en ${BASE}: ${ficheros[0]}`);
    });
}

async function eliminar() {
    await conAdmin(async (admin) => {
        await admin.query('DROP DATABASE IF EXISTS ' + mysql.escapeId(BASE));
        if (await existe(admin)) throw new Error(`la réplica sigue existiendo: ${BASE}`);
        console.log(`[replica] ${BASE} eliminada (SCHEMATA = 0)`);
        await informar(admin);
    }).finally(() => fs.rmSync(RUTA_CONFIG, { force: true }));
}

const ORDENES = { crear, migrar, estado: () => conAdmin(informar), eliminar },
    [orden, argumento] = process.argv.slice(2);

if (!baseDeReplica(BASE) || !Object.hasOwn(ORDENES, orden)) {
    console.error(`[replica] «${BASE}»: usa crear|migrar nnnn|estado|eliminar y una base que case ^[a-z][a-z0-9_]*_e2e_test$; no se toca nada.`);
    process.exitCode = 1;
} else {
    await conTiempo('replica ' + orden, () => ORDENES[orden](argumento)).catch((error) => {
        console.error('[replica] ' + error.message);
        process.exitCode = 1;
    });
}
