/**
 * Banco HTTP de las pruebas del backend (F3).
 *
 * Levanta la aplicación real (`crearApp()`) sobre una base propia acabada en `_http_test`, con
 * usuarios propios y login real por HTTP en un puerto efímero (`listen(0)`). No consume la base de
 * la suite ni la de la aplicación.
 *
 * Vive en `scripts/` y no en `backend/test/` porque, en Node 20, `node --test` ejecuta como
 * fichero de prueba todo `.js`, `.cjs` y `.mjs` que cuelga de un directorio llamado `test`,
 * también en subcarpetas.
 *
 * @module bancoHttp
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import bcrypt from 'bcrypt';
import mysql from 'mysql2/promise';

/** Usuarios propios del banco: un administrador, un usuario normal y la víctima de un borrado. */
export const USUARIOS = {
    admin: { id: 1, username: 'http_admin', rol: 'admin' },
    usuario: { id: 2, username: 'http_usuario', rol: 'user' },
    victima: { id: 3, username: 'http_victima', rol: 'user' }
};

/** Base del banco: la de la suite con el sufijo `_http_test`, que siempre acaba en `_test`. */
export const BASE = (process.env.TEST_DB_NAME ?? 'conta_hogar_test').replace(/_test$/, '') + '_http_test';

/** Único patrón de base sobre el que se permite crear o borrar. */
const BASE_PERMITIDA = /^[a-z0-9_]+_http_test$/;

/**
 * Con `HTTP_BANCO_REUTILIZAR=1` la base se conserva entre ejecuciones: sin DROP, sin migraciones y
 * sin borrarla al cerrar. Solo para iterar mutaciones; sin la variable, el comportamiento es el de
 * siempre (se crea al empezar y se borra al terminar).
 */
const REUTILIZAR = process.env.HTTP_BANCO_REUTILIZAR === '1';

/** Tabla centinela con el número de migraciones aplicadas; si no coincide, la base se recrea. */
const CENTINELA = 'banco_http_migraciones';

/** Conexión administrativa (sin base) con las credenciales de la suite. */
const conexion = {
    host: process.env.TEST_DB_HOST ?? 'mariadb-test',
    port: Number(process.env.TEST_DB_PORT ?? 3306),
    user: process.env.TEST_DB_USER ?? 'root',
    password: process.env.TEST_DB_PASSWORD ?? 'test_root_pw',
    multipleStatements: true
};

/** Comprueba el destino antes de crear o borrar: nunca una base real. */
function comprobarDestino() {
    if (!BASE_PERMITIDA.test(BASE)) throw new Error(`Destino no permitido para el banco: ${BASE}`);
}

/** Divide las migraciones por `DELIMITER`, como el cliente de línea de comandos. */
async function ejecutarMigracion(db, sql) {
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


/** Devuelve una conexión a la base del banco si ya tiene aplicadas todas las migraciones. */
async function reutilizarBase(total) {
    let db = null;

    try {
        db = await mysql.createConnection({ ...conexion, database: BASE });
        const [filas] = await db.query(`SELECT aplicadas FROM ${mysql.escapeId(CENTINELA)}`);

        if (Number(filas[0]?.aplicadas) === total) return db;
    } catch {
        // Sin base o sin centinela: se recrea desde cero.
    }

    if (db) await db.end();

    return null;
}

/** Crea la base del banco, aplica las migraciones y siembra los usuarios propios. */
async function prepararBase() {
    comprobarDestino();

    const carpeta = new URL('../backend/src/db/migrations/', import.meta.url);
    const migraciones = (await readdir(carpeta)).filter((fichero) => fichero.endsWith('.sql')).sort();
    let db = REUTILIZAR ? await reutilizarBase(migraciones.length) : null;

    if (db) {
        // atajo: solo vacía `users`; si una ejecución deja filas dependientes, se corre sin
        // HTTP_BANCO_REUTILIZAR=1 para recrear la base.
        await db.query('DELETE FROM users');
    } else {
        const admin = await mysql.createConnection(conexion);

        try {
            await admin.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(BASE)}`);
            await admin.query(`CREATE DATABASE ${mysql.escapeId(BASE)} CHARACTER SET utf8mb4 COLLATE utf8mb4_spanish_ci`);
        } finally {
            await admin.end();
        }

        db = await mysql.createConnection({ ...conexion, database: BASE });

        for (const fichero of migraciones) {
            await ejecutarMigracion(db, await readFile(new URL(fichero, carpeta), 'utf8'));
        }

        await db.query(`CREATE TABLE ${mysql.escapeId(CENTINELA)} (aplicadas INT UNSIGNED NOT NULL)`);
        await db.query(`INSERT INTO ${mysql.escapeId(CENTINELA)} (aplicadas) VALUES (?)`, [migraciones.length]);
    }

    // Contraseña de prueba generada en el proceso: sin literales de credenciales en el código.
    // Se inserta por SQL con bcrypt, no por la ruta de alta, así que DC-51 no se aplica aquí.
    const clave = randomUUID();

    for (const usuario of Object.values(USUARIOS)) {
        await db.query('INSERT INTO users (id, username, email, password, rol) VALUES (?, ?, ?, ?, ?)', [
            usuario.id,
            usuario.username,
            `${usuario.username}@http.invalid`,
            await bcrypt.hash(clave, 10),
            usuario.rol
        ]);
    }

    return { db, clave };
}

/**
 * Abre el banco: base propia, aplicación real escuchando en un puerto libre y tokens del login.
 *
 * Si no puede crear la base, lanza: el banco nunca se omite.
 *
 * @returns {Promise<{origen: string, db: object, clave: string, tokens: object, cerrar: Function}>}
 */
export async function abrirBancoHttp() {
    const { db, clave } = await prepararBase();

    Object.assign(process.env, {
        DB_HOST: conexion.host,
        DB_PORT: String(conexion.port),
        DB_USER: conexion.user,
        DB_PASSWORD: conexion.password,
        DB_DATABASE: BASE,
        JWT_SECRET: process.env.JWT_SECRET || randomBytes(32).toString('hex'),
        JWT_EXPIRATION: process.env.JWT_EXPIRATION || '1h'
    });

    const { crearApp } = await import('../backend/src/app.mjs');
    const { closePool } = await import('../backend/src/db/db_connection.mjs');

    const servidor = await new Promise((resolver) => {
        const enCurso = crearApp().listen(0, () => resolver(enCurso));
    });
    const origen = 'http://127.0.0.1:' + servidor.address().port;

    const tokens = {};

    for (const [nombre, usuario] of Object.entries(USUARIOS)) {
        const respuesta = await fetch(origen + '/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: usuario.username, password: clave })
        });
        const cuerpo = await respuesta.json().catch(() => null);

        if (respuesta.status !== 200 || !cuerpo?.token) throw new Error(`El login real de ${nombre} falló con ${respuesta.status}`);

        tokens[nombre] = cuerpo.token;
    }

    return {
        origen,
        db,
        clave,
        tokens,
        /** Cierra servidor, pool y base: sin handles abiertos y sin dejar restos. */
        async cerrar() {
            await new Promise((resolver) => {
                servidor.close(resolver);
                servidor.closeAllConnections?.();
            });
            await closePool();
            await db.end();

            if (REUTILIZAR) return; // con la variable la base se conserva para la siguiente ejecución

            comprobarDestino();

            const admin = await mysql.createConnection(conexion);

            try {
                await admin.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(BASE)}`);
            } finally {
                await admin.end();
            }
        }
    };
}
