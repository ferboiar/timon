#!/usr/bin/env node
// Ciclo de la réplica de las pruebas E2E (O-25): `crear`, `migrar <nnnn>`, `estado` y `eliminar`; la guarda de nombre va antes de leer credenciales o conectar y sustituye el SQL suelto de las pasadas.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import mysql from 'mysql2/promise';

import { clasificarNombre, usuariosProtegidos } from '../tests/helpers/datos.mjs';
import { baseDeReplica, esNumeroDeMigracion } from '../tests/helpers/bases.mjs';
import { borrarConexion, ejecutarMigracion, leerEnv } from './base-pruebas.mjs';
import { RAIZ_REPO, cargarEnv } from './entorno.mjs';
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
    }).finally(() => borrarConexion(RUTA_CONFIG));
}

async function restos() {
    cargarEnv();
    const protegidos = usuariosProtegidos();

    await conAdmin(async (admin) => {
        if (!(await existe(admin))) throw new Error(`la réplica no existe: usa crear (${BASE})`);
        await admin.query('USE ' + mysql.escapeId(BASE));

        const [tablasEsquema] = await admin.query("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [BASE]);
        const tablasPresentes = new Set(tablasEsquema.map((t) => t.TABLE_NAME));

        const tablas = [
            { entidad: 'recibos', tabla: 'recibos', sql: "SELECT id, concepto AS nombre FROM recibos WHERE LOWER(concepto) LIKE 'e2e\\_%' ESCAPE '\\\\'" },
            { entidad: 'anticipos', tabla: 'anticipos', sql: "SELECT id, concepto AS nombre FROM anticipos WHERE LOWER(concepto) LIKE 'e2e\\_%' ESCAPE '\\\\'" },
            { entidad: 'ahorros', tabla: 'ahorros', sql: "SELECT id, concepto AS nombre FROM ahorros WHERE LOWER(concepto) LIKE 'e2e\\_%' ESCAPE '\\\\'" },
            { entidad: 'cuentas', tabla: 'cuentas', sql: "SELECT id, nombre FROM cuentas WHERE LOWER(nombre) LIKE 'e2e\\_%' ESCAPE '\\\\'" },
            { entidad: 'categorias', tabla: 'categorias', sql: "SELECT id, nombre FROM categorias WHERE LOWER(nombre) LIKE 'e2e\\_%' ESCAPE '\\\\'" },
            { entidad: 'presupuestos', tabla: 'presupuestos', sql: "SELECT id, concepto AS nombre FROM presupuestos WHERE LOWER(concepto) LIKE 'e2e\\_%' ESCAPE '\\\\'" },
            { entidad: 'usuarios', tabla: 'users', sql: "SELECT id, username AS nombre, email FROM users WHERE LOWER(username) LIKE 'e2e\\_%' ESCAPE '\\\\' OR LOWER(email) LIKE '%@e2e.invalid'" }
        ].filter((t) => tablasPresentes.has(t.tabla));

        const conocidos = [];
        const desconocidos = [];
        const presentesProtegidos = new Set();

        for (const { entidad, sql } of tablas) {
            const [filas] = await admin.query(sql);

            for (const fila of filas) {
                const clase = clasificarNombre(entidad, fila.nombre, protegidos, fila.email);

                if (clase === 'protegido') {
                    presentesProtegidos.add(String(fila.nombre).trim().toLowerCase());
                } else if (clase === 'conocido') {
                    conocidos.push({ entidad, id: fila.id, nombre: fila.nombre });
                } else if (clase === 'desconocido') {
                    desconocidos.push({ entidad, id: fila.id, nombre: fila.nombre });
                }
            }
        }

        const hijosDef = [
            { tabla: 'fechas_cargo', padre: 'recibos', sql: "SELECT COUNT(*) AS total FROM fechas_cargo fc JOIN recibos r ON r.id = fc.recibo_id WHERE LOWER(r.concepto) LIKE 'e2e\\_%' ESCAPE '\\\\'" },
            { tabla: 'anticipos_pagos', padre: 'anticipos', sql: "SELECT COUNT(*) AS total FROM anticipos_pagos ap JOIN anticipos a ON a.id = ap.anticipo_id WHERE LOWER(a.concepto) LIKE 'e2e\\_%' ESCAPE '\\\\'" },
            { tabla: 'ahorros_movimientos', padre: 'ahorros', sql: "SELECT COUNT(*) AS total FROM ahorros_movimientos am JOIN ahorros a ON a.id = am.ahorro_id WHERE LOWER(a.concepto) LIKE 'e2e\\_%' ESCAPE '\\\\'" },
            { tabla: 'presupuesto_periodos', padre: 'presupuestos', sql: "SELECT COUNT(*) AS total FROM presupuesto_periodos pp JOIN presupuestos p ON p.id = pp.presupuesto_id WHERE LOWER(p.concepto) LIKE 'e2e\\_%' ESCAPE '\\\\'" },
            { tabla: 'users_style_preferences', padre: 'users', sql: "SELECT COUNT(*) AS total FROM users_style_preferences sp JOIN users u ON u.id = sp.user_id WHERE LOWER(u.username) LIKE 'e2e\\_%' ESCAPE '\\\\'" }
        ].filter((h) => tablasPresentes.has(h.tabla) && tablasPresentes.has(h.padre));

        const hijosResumen = [];
        let totalHijos = 0;

        for (const h of hijosDef) {
            const [[{ total }]] = await admin.query(h.sql);
            totalHijos += Number(total);
            hijosResumen.push(`${h.tabla}=${total}`);
        }

        // Verificar también cuentas protegidas aunque su nombre no empiece por e2e_.
        const listaProtegidos = [...protegidos];
        const [filasProt] = await admin.query(`SELECT LOWER(username) AS u FROM users WHERE LOWER(username) IN (${listaProtegidos.map(() => '?').join(',')})`, listaProtegidos);

        for (const f of filasProt) presentesProtegidos.add(f.u);

        const faltanProtegidos = listaProtegidos.filter((u) => !presentesProtegidos.has(u));

        console.log(`[replica] tablas consultadas: ${tablas.map((t) => t.tabla).join(', ')} (+ hijos: ${hijosDef.map((h) => h.tabla).join(', ')})`);
        console.log(`[replica] restos en ${BASE}: conocidos=${conocidos.length}, desconocidos=${desconocidos.length}, protegidos=${presentesProtegidos.size}/${listaProtegidos.length}`);
        if (totalHijos > 0) console.log(`[replica] hijos e2e_: ${hijosResumen.join(', ')}`);
        for (const r of conocidos) console.log(`  [conocido] ${r.entidad}#${r.id} «${r.nombre}»`);
        for (const r of desconocidos) console.warn(`  [desconocido] ${r.entidad}#${r.id} «${r.nombre}»`);
        if (faltanProtegidos.length > 0) console.error(`  [falta protegido] ${faltanProtegidos.join(', ')}`);

        if (conocidos.length > 0 || desconocidos.length > 0 || faltanProtegidos.length > 0) {
            process.exitCode = 1;
        }
    });
}

const ORDENES = { crear, migrar, estado: () => conAdmin(informar), restos, eliminar },
    [orden, argumento] = process.argv.slice(2);

if (!baseDeReplica(BASE) || !Object.hasOwn(ORDENES, orden)) {
    console.error(`[replica] «${BASE}»: usa crear|migrar nnnn|estado|restos|eliminar y una base que case ^[a-z][a-z0-9_]*_e2e_test$; no se toca nada.`);
    process.exitCode = 1;
} else {
    await conTiempo('replica ' + orden, () => ORDENES[orden](argumento)).catch((error) => {
        console.error('[replica] ' + error.message);
        process.exitCode = 1;
    });
}
