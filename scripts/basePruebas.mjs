/**
 * Utilidades comunes para las bases de pruebas de la suite del backend (DC-82, O-29).
 *
 * Centraliza `ejecutarMigracion()` y la gestión de bases conservadas con triple huella
 * (migraciones, esquema y arnés). Vive en `scripts/` y no en `backend/test/` porque, en Node 20,
 * `node --test` trata como fichero de prueba todo `.js`, `.cjs` y `.mjs` que cuelga de un
 * directorio llamado `test`, incluidas subcarpetas.
 *
 * ## Opción `TEST_DB_CONSERVAR`
 *
 * - **Por defecto**: `1` (conservar y reutilizar).
 * - **Valores**: `0` borra la base al empezar y al terminar. `1` o ausente la conserva entre
 *   ejecuciones y la reutiliza si las tres huellas coinciden. Cualquier otro valor se trata como
 *   el valor por defecto (`1`) y **avisa por stderr** para que no pase inadvertido.
 * - **Compatibilidad**: en `scripts/bancoHttp.mjs`, si `HTTP_BANCO_CONSERVAR` está definida
 *   prevalece como alias heredado sobre `TEST_DB_CONSERVAR`.
 *
 * ## Qué decide que la base conservada sirva
 *
 * La tabla centinela (`test_base_migraciones` por defecto; `banco_http_migraciones` en el banco
 * HTTP) guarda tres huellas y la base solo se reutiliza si todas coinciden:
 * - **Migraciones**: sha256 de `nombre + contenido` de los `.sql` ordenados, total y última.
 * - **Esquema**: sha256 de versión del servidor, tablas (motor y collation), columnas, índices,
 *   restricciones (clave, referencia y comprobación), vistas, disparadores, rutinas y eventos
 *   (con su definición). Se recalcula antes de reutilizar para detectar cualquier DDL previo.
 * - **Arnés**: sha256 de este módulo y de los módulos extra indicados (`huellaExtra`).
 *
 * Al reutilizar se vacían todas las tablas menos el centinela (`TRUNCATE TABLE` solo en las que
 * tienen filas o `AUTO_INCREMENT > 1`).
 *
 * ## Riesgos
 *
 * - Dos ejecuciones simultáneas sobre la misma base se pisan entre sí.
 * - Para borrar manualmente una base conservada: `DROP DATABASE <nombre_base>`.
 *
 * @module basePruebas
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import mysql from 'mysql2/promise';

/** Patrón estricto para cualquier base de pruebas: solo minúsculas, dígitos, guiones bajos y sufijo `_test`. */
export const PATRON_BASE_PRUEBA = /^[a-z0-9_]+_test$/;

/** Comprueba que la base destino es una base de pruebas válida y nunca `conta_hogar`. */
export function validarNombreBasePrueba(nombre, patron = PATRON_BASE_PRUEBA) {
    if (typeof nombre !== 'string' || !nombre || nombre === 'conta_hogar' || !patron.test(nombre)) {
        throw new Error(`Destino no permitido para la base de pruebas: ${nombre}`);
    }
}

/** Construye y valida el nombre `<base>_<sufijo>_test` a partir de `TEST_DB_NAME`. */
export function nombreBasePrueba(sufijo, env = process.env) {
    const origen = env.TEST_DB_NAME ?? 'conta_hogar_test';

    validarNombreBasePrueba(origen);

    const base = origen.replace(/_test$/, '');
    const nombre = `${base}_${sufijo}_test`;

    validarNombreBasePrueba(nombre);

    return nombre;
}

/** Configuración de conexión administrativa para las pruebas de backend. */
export function conexionPruebas(extras = {}, env = process.env) {
    return {
        host: env.TEST_DB_HOST ?? 'mariadb-test',
        port: Number(env.TEST_DB_PORT ?? 3306),
        user: env.TEST_DB_USER ?? 'root',
        password: env.TEST_DB_PASSWORD ?? 'test_root_pw',
        multipleStatements: true,
        ...extras
    };
}

/**
 * Lee si debe conservarse la base (`TEST_DB_CONSERVAR`, defecto `1`).
 * Si `variableLegacy` está definida en `env`, tiene prioridad sobre `variable`.
 */
export function leerOpcionConservar(
    env = process.env,
    { variable = 'TEST_DB_CONSERVAR', variableLegacy = null, avisar = console.warn, origen = 'basePruebas' } = {}
) {
    const usarLegacy = Boolean(variableLegacy && env[variableLegacy] !== undefined);
    const nombreVar = usarLegacy ? variableLegacy : variable;
    const valor = env[nombreVar];

    if (valor === '0') return false;
    if (valor === undefined || valor === '1') return true;

    avisar(`${origen} - ${nombreVar}="${valor}": se trata como el valor por defecto (1, conservar)`);

    return true;
}

/** Divide las migraciones por `DELIMITER`, como el cliente de línea de comandos. */
export async function ejecutarMigracion(db, sql) {
    if (!/^\s*DELIMITER\s/im.test(sql)) {
        await db.query(sql);
        return;
    }

    let delimitador = ';';
    let acumulado = [];

    for (const linea of sql.split('\n')) {
        const texto = linea.replace(/\r$/, '');
        const cambio = texto.match(/^\s*DELIMITER\s+(\S+)\s*$/i);

        if (cambio) {
            delimitador = cambio[1];
            continue;
        }

        if (texto.trim() === '' || texto.trim().startsWith('--')) continue;

        acumulado.push(texto);

        if (texto.trimEnd().endsWith(delimitador)) {
            const sentencia = acumulado.join('\n').trimEnd();
            acumulado = [];
            await db.query(sentencia.slice(0, sentencia.length - delimitador.length));
        }
    }
}

/** Lee las migraciones en orden y calcula su huella combinada. */
async function leerMigraciones() {
    const carpeta = new URL('../backend/src/db/migrations/', import.meta.url);
    const nombres = (await readdir(carpeta)).filter((fichero) => fichero.endsWith('.sql')).sort();
    const hash = createHash('sha256');
    const ficheros = [];

    for (const nombre of nombres) {
        const sql = await readFile(new URL(nombre, carpeta), 'utf8');

        hash.update(`${nombre}\n${sql}\n`);
        ficheros.push({ nombre, sql });
    }

    return {
        ficheros,
        huella: { sha: hash.digest('hex'), total: nombres.length, ultima: nombres[nombres.length - 1] }
    };
}

/**
 * Consultas cuya huella detecta un DDL aplicado o un objeto redefinido.
 * Quedan fuera `DEFINER` y los campos que cambian solos entre lecturas.
 */
const CONSULTAS_ESQUEMA = {
    servidor: { parametros: 0, sql: 'SELECT VERSION() AS version' },
    tablas: {
        parametros: 2,
        sql: `SELECT TABLE_NAME, ENGINE, TABLE_COLLATION FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME <> ? ORDER BY TABLE_NAME`
    },
    columnas: {
        parametros: 2,
        sql: `SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_TYPE, IS_NULLABLE, COALESCE(COLUMN_DEFAULT, '') AS COLUMN_DEFAULT, COLUMN_KEY, EXTRA, COALESCE(COLLATION_NAME, '') AS COLLATION_NAME
                FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME <> ? ORDER BY TABLE_NAME, ORDINAL_POSITION`
    },
    indices: {
        parametros: 2,
        sql: `SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, COALESCE(SUB_PART, 0) AS SUB_PART, INDEX_TYPE
                FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME <> ? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`
    },
    restricciones: {
        parametros: 2,
        sql: `SELECT TABLE_NAME, CONSTRAINT_NAME, CONSTRAINT_TYPE FROM information_schema.TABLE_CONSTRAINTS
                WHERE CONSTRAINT_SCHEMA = ? AND TABLE_NAME <> ? ORDER BY TABLE_NAME, CONSTRAINT_TYPE, CONSTRAINT_NAME`
    },
    referencias: {
        parametros: 2,
        sql: `SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, UPDATE_RULE, DELETE_RULE
                FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ? AND TABLE_NAME <> ? ORDER BY TABLE_NAME, CONSTRAINT_NAME`
    },
    comprobaciones: {
        parametros: 2,
        sql: `SELECT TABLE_NAME, CONSTRAINT_NAME, CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS
                WHERE CONSTRAINT_SCHEMA = ? AND TABLE_NAME <> ? ORDER BY CONSTRAINT_NAME`
    },
    rutinas: {
        parametros: 1,
        sql: `SELECT ROUTINE_NAME, ROUTINE_TYPE, ROUTINE_DEFINITION FROM information_schema.ROUTINES
                WHERE ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME, ROUTINE_TYPE`
    },
    eventos: {
        parametros: 1,
        sql: `SELECT EVENT_NAME, STATUS, INTERVAL_VALUE, INTERVAL_FIELD, EVENT_DEFINITION FROM information_schema.EVENTS
                WHERE EVENT_SCHEMA = ? ORDER BY EVENT_NAME`
    },
    vistas: {
        parametros: 1,
        sql: `SELECT TABLE_NAME, VIEW_DEFINITION, CHECK_OPTION, IS_UPDATABLE FROM information_schema.VIEWS
                WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`
    },
    disparadores: {
        parametros: 1,
        sql: `SELECT TRIGGER_NAME, EVENT_MANIPULATION, EVENT_OBJECT_TABLE, ACTION_TIMING, ACTION_STATEMENT
                FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME`
    }
};

/** Huella del esquema de `base`; la tabla `centinela` queda fuera. */
async function huellaEsquema(db, base, centinela) {
    const hash = createHash('sha256');
    const argumentos = { 0: [], 1: [base], 2: [base, centinela] };

    for (const [nombre, { sql, parametros }] of Object.entries(CONSULTAS_ESQUEMA)) {
        const [filas] = await db.query(sql, argumentos[parametros]);

        hash.update(`${nombre}\n`);

        for (const fila of filas) hash.update(`${JSON.stringify(fila)}\n`);
    }

    return hash.digest('hex');
}

/** Huella del arnés (`basePruebas.mjs` y cualquier módulo extra asociado). */
async function huellaModulos(rutas = []) {
    const hash = createHash('sha256');
    const origenes = [new URL(import.meta.url), ...rutas];

    for (const origen of origenes) {
        const url = origen instanceof URL ? origen : new URL(origen);

        hash.update(`${url.href}\n`);
        hash.update(await readFile(url, 'utf8'));
    }

    return hash.digest('hex');
}

/** Deja `DISABLED` los eventos creados por las migraciones. */
async function desactivarEventos(db, base) {
    const [eventos] = await db.query('SELECT EVENT_NAME AS nombre FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ?', [base]);

    for (const { nombre } of eventos) await db.query(`ALTER EVENT ${mysql.escapeId(nombre)} DISABLE`);
}

/** Vacía todas las tablas menos `centinela` y reinicia sus `AUTO_INCREMENT` cuando procede. */
async function vaciarBase(db, base, centinela, patron) {
    validarNombreBasePrueba(base, patron);

    const [tablas] = await db.query(
        `SELECT TABLE_NAME AS nombre, AUTO_INCREMENT AS contador FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME <> ?`,
        [base, centinela]
    );

    await db.query('SET FOREIGN_KEY_CHECKS = 0');

    try {
        for (const { nombre, contador } of tablas) {
            const [[{ filas }]] = await db.query(`SELECT COUNT(*) AS filas FROM ${mysql.escapeId(nombre)}`);

            if (filas > 0 || Number(contador) > 1) await db.query(`TRUNCATE TABLE ${mysql.escapeId(nombre)}`);
        }
    } finally {
        await db.query('SET FOREIGN_KEY_CHECKS = 1');
    }
}

/** Borra la base tras pasar la guarda de destino. */
export async function borrarBasePrueba(base, configConexion, patron = PATRON_BASE_PRUEBA) {
    validarNombreBasePrueba(base, patron);

    const admin = await mysql.createConnection(configConexion);

    try {
        await admin.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(base)}`);
    } finally {
        await admin.end();
    }
}

/** Intenta reutilizar una base conservada si coinciden sus tres huellas. */
async function reutilizarBase(dbName, configConexion, centinela, huella) {
    let db = null;

    try {
        db = await mysql.createConnection({ ...configConexion, database: dbName });
        const [filas] = await db.query(`SELECT migraciones_sha, migraciones_total, ultima, esquema_sha, arnes_sha FROM ${mysql.escapeId(centinela)}`);
        const fila = filas[0];
        const coincide =
            fila &&
            fila.migraciones_sha === huella.sha &&
            Number(fila.migraciones_total) === huella.total &&
            fila.ultima === huella.ultima &&
            fila.esquema_sha === (await huellaEsquema(db, dbName, centinela)) &&
            fila.arnes_sha === huella.arnes;

        if (coincide) return db;
    } catch {
        // Sin base o sin centinela: se recrea desde cero.
    }

    if (db) await db.end();

    return null;
}

/**
 * Abre una base de pruebas conservada (o la crea desde cero con todas las migraciones).
 *
 * @returns {Promise<{db: object, dbName: string, conexion: object, entorno: object, conservar: boolean, reutilizada: boolean, cerrar: Function}>}
 */
export async function abrirBaseConservada({
    sufijo,
    nombre,
    centinela = 'test_base_migraciones',
    patron = PATRON_BASE_PRUEBA,
    desactivarEventos: apagarEventos = true,
    extrasConexion = {},
    variableLegacy = null,
    huellaExtra = [],
    origen = 'basePruebas'
} = {}) {
    const dbName = nombre ?? nombreBasePrueba(sufijo);

    validarNombreBasePrueba(dbName, patron);

    const conservar = leerOpcionConservar(process.env, { variableLegacy, origen });
    const conexion = conexionPruebas(extrasConexion);
    const { ficheros, huella } = await leerMigraciones();
    const arnes = await huellaModulos(huellaExtra);

    let db = null;
    let reutilizada = false;

    try {
        db = conservar ? await reutilizarBase(dbName, conexion, centinela, { ...huella, arnes }) : null;

        if (db) {
            reutilizada = true;
            await vaciarBase(db, dbName, centinela, patron);
        } else {
            const admin = await mysql.createConnection(conexion);

            try {
                await admin.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(dbName)}`);
                await admin.query(`CREATE DATABASE ${mysql.escapeId(dbName)} CHARACTER SET utf8mb4 COLLATE utf8mb4_spanish_ci`);
            } finally {
                await admin.end();
            }

            db = await mysql.createConnection({ ...conexion, database: dbName });

            for (const { sql } of ficheros) await ejecutarMigracion(db, sql);

            if (apagarEventos) await desactivarEventos(db, dbName);

            await db.query(
                `CREATE TABLE ${mysql.escapeId(centinela)} (
                    migraciones_sha CHAR(64) NOT NULL,
                    migraciones_total INT UNSIGNED NOT NULL,
                    ultima VARCHAR(255) NOT NULL,
                    esquema_sha CHAR(64) NOT NULL,
                    arnes_sha CHAR(64) NOT NULL
                )`
            );
            await db.query(
                `INSERT INTO ${mysql.escapeId(centinela)} (migraciones_sha, migraciones_total, ultima, esquema_sha, arnes_sha) VALUES (?, ?, ?, ?, ?)`,
                [huella.sha, huella.total, huella.ultima, await huellaEsquema(db, dbName, centinela), arnes]
            );
        }
    } catch (error) {
        if (db) {
            await db.end().catch((errCierre) => {
                console.error(`${origen} - cierre tras error (conexión): ${errCierre.message}`);
            });
        }
        if (!conservar) {
            await borrarBasePrueba(dbName, conexion, patron).catch((errBorrado) => {
                console.error(`${origen} - cierre tras error (base): ${errBorrado.message}`);
            });
        }
        throw error;
    }

    const entorno = {
        DB_HOST: conexion.host,
        DB_PORT: String(conexion.port),
        DB_USER: conexion.user,
        DB_PASSWORD: conexion.password,
        DB_DATABASE: dbName
    };

    let cerrada = false;

    return {
        db,
        dbName,
        conexion,
        entorno,
        conservar,
        reutilizada,
        /** Cierra la conexión a la base; solo la borra si conservar está desactivado (`0`). */
        async cerrar() {
            if (cerrada) return;
            cerrada = true;

            if (db) await db.end();
            if (!conservar) await borrarBasePrueba(dbName, conexion, patron);
        }
    };
}
