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
 * ## Opción `HTTP_BANCO_CONSERVAR`
 *
 * - **Valores**: `0` borra la base al empezar y al terminar. **Cualquier otro valor** —incluido el
 *   ausente— se trata como el valor por defecto, sin avisar.
 * - **Por defecto**: `1`, conservar.
 * - **Efecto con `1`**: `conta_hogar_http_test` se conserva entre ejecuciones. Si existe y la tabla
 *   centinela `banco_http_migraciones` coincide con las migraciones actuales (sha256 del contenido
 *   ordenado, número y nombre de la última), se reutiliza: se vacían todas las tablas menos el
 *   centinela y se resiembran los seis usuarios descritos abajo. Si no coincide, se borra y se recrea. Al cerrar no
 *   se borra.
 * - **Cuándo usarla**: siempre, salvo que necesites una base limpia de verdad (`0`).
 * - **Riesgos**: dos ejecuciones simultáneas sobre la misma base se pisan; para borrarla a mano:
 *   `DROP DATABASE conta_hogar_http_test` con el usuario de pruebas.
 *
 * Cualquier valor distinto de `0` y `1` se sigue tratando como el valor por defecto, pero se **avisa
 * por stderr** para que no pase inadvertido.
 *
 * ## Usuarios del banco
 *
 * Seis cuentas propias con contraseña generada en el proceso: `http_admin` (admin), `http_usuario`
 * y `http_victima` (user), `http_limited` (`limited_user`), `http_reader` (`reader`) y `http_mixto`
 * (user con lectura de presupuestos, ahorros, anticipos y transacciones, y `perm_cuentas` y
 * `perm_categorias` en `no`, para DC-49/U-18). Los `perm_*` no indicados quedan en `escritura`, el
 * valor por defecto del esquema; se insertan por SQL con bcrypt y no pasan por la ruta de alta.
 *
 * ## Qué decide que la base conservada sirva
 *
 * El centinela `banco_http_migraciones` guarda tres huellas, y la base solo se reutiliza si las tres
 * coinciden con lo que hay ahora:
 * - **Migraciones**: sha256 de `nombre + contenido` de los `.sql` en orden, su número y el nombre de
 *   la última.
 * - **Esquema**: sha256 de columnas, índices, restricciones (de clave, referencia y comprobación),
 *   motor y collation de cada tabla, vistas, disparadores y de rutinas y eventos **con su
 *   definición**, más `SELECT VERSION()`; se calcula tras migrar y se recalcula antes de reutilizar,
 *   así que un DDL o una redefinición obligan a recrear. Quedan fuera el `DEFINER` y los campos que
 *   cambian solos (`LAST_EXECUTED`, `CREATED`, `LAST_ALTERED`, `AUTO_INCREMENT`, `TABLE_ROWS`).
 * - **Arnés**: sha256 de este propio fichero, para que un cambio aquí —la rutina de migración, el
 *   collation del `CREATE DATABASE`— también obligue a recrear.
 *
 * Al reutilizar se vacían todas las tablas menos el centinela y se reinician sus `AUTO_INCREMENT`
 * (`TRUNCATE` solo en las que tienen filas o el contador por encima de 1; cuesta ~2 s por tabla).
 *
 * Los eventos que crean las migraciones se dejan **`DISABLED`** tras migrar: el banco no los prueba
 * —los cubre `generacionAnualIntegracion`— y su estado forma parte de la huella del esquema.
 *
 * Si la apertura falla a mitad, se cierran el servidor, el pool y la conexión y se relanza el error
 * original; la base solo se borra en ese camino con `HTTP_BANCO_CONSERVAR=0`.
 *
 * ## Concurrencia
 *
 * `node --test` ejecuta los ficheros en paralelo solo si `--test-concurrency` (por defecto
 * `os.availableParallelism() - 1`) es mayor que 1; con 1 van en serie. Por eso el banco es un único
 * fichero: dos bancos con la misma base se pisarían en máquinas con más núcleos.
 *
 * @module bancoHttp
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import bcrypt from 'bcrypt';
import mysql from 'mysql2/promise';

/**
 * Usuarios propios del banco. `limited`, `reader` y `mixto` existen para las filas movidas de F5 y
 * para U-18/DC-49: `mixto` lee los catálogos compartidos aunque sus `perm_cuentas` y
 * `perm_categorias` sean `no`.
 */
export const USUARIOS = {
    admin: { id: 1, username: 'http_admin', rol: 'admin' },
    usuario: { id: 2, username: 'http_usuario', rol: 'user' },
    victima: { id: 3, username: 'http_victima', rol: 'user' },
    limited: { id: 4, username: 'http_limited', rol: 'limited_user' },
    reader: { id: 5, username: 'http_reader', rol: 'reader' },
    mixto: {
        id: 6,
        username: 'http_mixto',
        rol: 'user',
        permisos: {
            perm_recibos: 'escritura',
            perm_presupuestos: 'lectura',
            perm_ahorros: 'lectura',
            perm_anticipos: 'lectura',
            perm_transacciones: 'lectura',
            perm_categorias: 'no',
            perm_cuentas: 'no'
        }
    }
};

/** Columnas `perm_*` que se siembran; las que no indique un usuario quedan en `escritura`. */
const PERMISOS = ['perm_recibos', 'perm_presupuestos', 'perm_ahorros', 'perm_anticipos', 'perm_transacciones', 'perm_categorias', 'perm_cuentas'];

/** Base del banco: la de la suite con el sufijo `_http_test`, que siempre acaba en `_test`. */
export const BASE = (process.env.TEST_DB_NAME ?? 'conta_hogar_test').replace(/_test$/, '') + '_http_test';

/** Único patrón de base sobre el que se permite crear o borrar. */
const BASE_PERMITIDA = /^[a-z0-9_]+_http_test$/;

/**
 * `HTTP_BANCO_CONSERVAR` (por defecto `1`): con `0` la base se borra al empezar y al terminar; con
 * cualquier otro valor se conserva y se reutiliza. Un valor distinto de `0` y `1` se trata como el
 * valor por defecto y se avisa por stderr. Los valores y riesgos están en la cabecera.
 */
const VALOR_CONSERVAR = process.env.HTTP_BANCO_CONSERVAR;
const CONSERVAR = VALOR_CONSERVAR !== '0';

if (VALOR_CONSERVAR !== undefined && VALOR_CONSERVAR !== '0' && VALOR_CONSERVAR !== '1') {
    console.warn(`bancoHttp - HTTP_BANCO_CONSERVAR="${VALOR_CONSERVAR}": se trata como el valor por defecto (1, conservar)`);
}

/** Tabla centinela con la huella de las migraciones aplicadas; si no coincide, la base se recrea. */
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

/**
 * Lee las migraciones en orden y calcula su huella: sha256 del contenido, número y nombre de la
 * última. La base conservada solo se reutiliza si su centinela guarda esta misma huella.
 */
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
 * Consultas cuya huella detecta un DDL aplicado por un test o un objeto redefinido.
 *
 * `parametros` es cuántos marcadores lleva la consulta: 2 (`BASE`, `CENTINELA`), 1 (`BASE`) o 0.
 * Fuera quedan a propósito el `DEFINER` y los campos que cambian solos entre lecturas
 * (`LAST_EXECUTED`, `CREATED`, `LAST_ALTERED`, `AUTO_INCREMENT`, `TABLE_ROWS`).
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

/** Huella del esquema de la base del banco; el centinela queda fuera. */
async function huellaEsquema(db) {
    const hash = createHash('sha256');
    const argumentos = { 0: [], 1: [BASE], 2: [BASE, CENTINELA] };

    for (const [nombre, { sql, parametros }] of Object.entries(CONSULTAS_ESQUEMA)) {
        const [filas] = await db.query(sql, argumentos[parametros]);

        hash.update(`${nombre}\n`);

        for (const fila of filas) hash.update(`${JSON.stringify(fila)}\n`);
    }

    return hash.digest('hex');
}

/** Huella del propio arnés: un cambio aquí (collation, rutina de migración) obliga a recrear. */
async function huellaArnes() {
    return createHash('sha256').update(await readFile(new URL(import.meta.url), 'utf8')).digest('hex');
}

/** El banco no prueba los eventos (los cubre `generacionAnualIntegracion`): se dejan apagados. */
async function desactivarEventos(db) {
    const [eventos] = await db.query(`SELECT EVENT_NAME AS nombre FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ?`, [BASE]);

    for (const { nombre } of eventos) await db.query(`ALTER EVENT ${mysql.escapeId(nombre)} DISABLE`);
}

/** Devuelve una conexión a la base del banco si sus tres huellas (migraciones, esquema y arnés) coinciden. */
async function reutilizarBase(huella) {
    let db = null;

    try {
        db = await mysql.createConnection({ ...conexion, database: BASE });
        const [filas] = await db.query(`SELECT migraciones_sha, migraciones_total, ultima, esquema_sha, arnes_sha FROM ${mysql.escapeId(CENTINELA)}`);
        const fila = filas[0];
        const coincide =
            fila &&
            fila.migraciones_sha === huella.sha &&
            Number(fila.migraciones_total) === huella.total &&
            fila.ultima === huella.ultima &&
            fila.esquema_sha === (await huellaEsquema(db)) &&
            fila.arnes_sha === huella.arnes;

        if (coincide) return db;
    } catch {
        // Sin base o sin centinela: se recrea desde cero.
    }

    if (db) await db.end();

    return null;
}

/**
 * Vacía todas las tablas menos el centinela y reinicia sus `AUTO_INCREMENT`.
 *
 * Las claves foráneas se desactivan solo durante el vaciado. Las tablas sin filas y con el contador
 * ya en 1 no se tocan: `TRUNCATE` cuesta ~2 s por tabla en el servidor de pruebas.
 */
async function vaciarBase(db) {
    comprobarDestino();

    const [tablas] = await db.query(
        `SELECT TABLE_NAME AS nombre, AUTO_INCREMENT AS contador FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME <> ?`,
        [BASE, CENTINELA]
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

/** Borra la base del banco tras la guarda de destino. */
async function borrarBase() {
    comprobarDestino();

    const admin = await mysql.createConnection(conexion);

    try {
        await admin.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(BASE)}`);
    } finally {
        await admin.end();
    }
}

/**
 * Cierra lo que se haya abierto cuando la apertura falla y, con `HTTP_BANCO_CONSERVAR=0`, borra la
 * base. Nunca oculta el error original: cada cierre avisa si falla y se sigue con el siguiente.
 */
async function cerrarTrasError({ servidor = null, cerrarPool = null, db = null } = {}) {
    const cierres = [
        ['servidor', () => servidor && new Promise((resolver) => { servidor.close(resolver); servidor.closeAllConnections?.(); })],
        ['pool', () => cerrarPool && cerrarPool()],
        ['conexión', () => db && db.end()],
        ['base', () => !CONSERVAR && borrarBase()]
    ];

    for (const [nombre, cerrar] of cierres) {
        try {
            await cerrar();
        } catch (error) {
            console.error(`bancoHttp - cierre tras error (${nombre}): ${error.message}`);
        }
    }
}

/** Prepara la base y cierra lo que se haya abierto si algo falla; vuelve a lanzar el error original. */
async function prepararBase() {
    comprobarDestino();

    const { ficheros, huella } = await leerMigraciones();
    const arnes = await huellaArnes();
    let db = null;

    try {
        return await abrirBase({ ficheros, huella, arnes }, (conexionAbierta) => {
            db = conexionAbierta;
        });
    } catch (error) {
        await cerrarTrasError({ db });
        throw error;
    }
}

/**
 * Cuerpo de `prepararBase()`: reutiliza la conservada si las tres huellas coinciden, o la crea desde
 * cero, y siembra los usuarios. `recordar` recibe la conexión en cuanto existe.
 */
async function abrirBase({ ficheros, huella, arnes }, recordar) {
    let db = CONSERVAR ? await reutilizarBase({ ...huella, arnes }) : null;

    recordar(db);

    if (db) {
        await vaciarBase(db);
    } else {
        const admin = await mysql.createConnection(conexion);

        try {
            await admin.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(BASE)}`);
            await admin.query(`CREATE DATABASE ${mysql.escapeId(BASE)} CHARACTER SET utf8mb4 COLLATE utf8mb4_spanish_ci`);
        } finally {
            await admin.end();
        }

        db = await mysql.createConnection({ ...conexion, database: BASE });

        recordar(db);

        for (const { sql } of ficheros) await ejecutarMigracion(db, sql);

        await desactivarEventos(db);

        await db.query(
            `CREATE TABLE ${mysql.escapeId(CENTINELA)} (
                migraciones_sha CHAR(64) NOT NULL,
                migraciones_total INT UNSIGNED NOT NULL,
                ultima VARCHAR(255) NOT NULL,
                esquema_sha CHAR(64) NOT NULL,
                arnes_sha CHAR(64) NOT NULL
            )`
        );
        await db.query(
            `INSERT INTO ${mysql.escapeId(CENTINELA)} (migraciones_sha, migraciones_total, ultima, esquema_sha, arnes_sha) VALUES (?, ?, ?, ?, ?)`,
            [huella.sha, huella.total, huella.ultima, await huellaEsquema(db), arnes]
        );
    }

    // Contraseña de prueba generada en el proceso: sin literales de credenciales en el código.
    // Se inserta por SQL con bcrypt, no por la ruta de alta, así que DC-51 no se aplica aquí.
    const clave = randomUUID();

    for (const usuario of Object.values(USUARIOS)) {
        const permisos = PERMISOS.map((columna) => usuario.permisos?.[columna] ?? 'escritura');

        await db.query(`INSERT INTO users (id, username, email, password, rol, ${PERMISOS.join(', ')}) VALUES (?, ?, ?, ?, ?, ${PERMISOS.map(() => '?').join(', ')})`, [
            usuario.id,
            usuario.username,
            `${usuario.username}@http.invalid`,
            await bcrypt.hash(clave, 10),
            usuario.rol,
            ...permisos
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
    const abierto = { db: null, servidor: null, cerrarPool: null };

    try {
        return await abrirConApp(abierto);
    } catch (error) {
        await cerrarTrasError(abierto);
        throw error;
    }
}

/** Abre base y aplicación y deja en `abierto` lo que haya que cerrar si algo falla a mitad. */
async function abrirConApp(abierto) {
    const { db, clave } = await prepararBase();

    abierto.db = db;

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

    ({ closePool: abierto.cerrarPool } = await import('../backend/src/db/db_connection.mjs'));

    const servidor = (abierto.servidor = await new Promise((resolver, rechazar) => {
        const enCurso = crearApp().listen(0, () => {
            enCurso.off('error', rechazar);
            resolver(enCurso);
        });

        enCurso.once('error', rechazar);
    }));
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
        /** Cierra servidor, conexiones y pool; borra la base solo con `HTTP_BANCO_CONSERVAR=0`. */
        async cerrar() {
            await new Promise((resolver) => {
                servidor.close(resolver);
                servidor.closeAllConnections?.();
            });
            await abierto.cerrarPool();
            await db.end();

            // Por defecto la base se conserva para la siguiente ejecución; con HTTP_BANCO_CONSERVAR=0
            // se borra aquí, tras la guarda de destino.
            if (!CONSERVAR) await borrarBase();
        }
    };
}
