/**
 * Banco HTTP de las pruebas del backend (F3).
 *
 * Levanta la aplicación real (`crearApp()`) sobre una base propia acabada en `_http_test`, con
 * usuarios propios y login real por HTTP en un puerto efímero (`listen(0)`). No consume la base de
 * la suite ni la de la aplicación. Delega la gestión de la base conservada en
 * `scripts/basePruebas.mjs`.
 *
 * Vive en `scripts/` y no en `backend/test/` porque, en Node 20, `node --test` ejecuta como
 * fichero de prueba todo `.js`, `.cjs` y `.mjs` que cuelga de un directorio llamado `test`,
 * también en subcarpetas.
 *
 * ## Opciones `HTTP_BANCO_CONSERVAR` y `TEST_DB_CONSERVAR`
 *
 * - **`TEST_DB_CONSERVAR`** es la opción común de la suite (por defecto `1`, conservar; `0` borra al
 *   empezar y al terminar). **`HTTP_BANCO_CONSERVAR`**, si está definida, prevalece como alias
 *   heredado en el banco HTTP; cualquier otro valor distinto de `0` y `1` se trata como `1` y
 *   **avisa por stderr**.
 * - **Efecto con `1`**: `conta_hogar_http_test` se conserva entre ejecuciones. Si existe y la tabla
 *   centinela `banco_http_migraciones` coincide en las tres huellas (migraciones, esquema y
 *   arnés), se reutiliza: se vacían todas las tablas menos el centinela y se resiembran los seis
 *   usuarios descritos abajo. Si no coincide, se borra y se recrea. Al cerrar no se borra.
 * - **Cuándo usarla**: siempre, salvo que necesites una base limpia de verdad (`0`).
 * - **Riesgos**: dos ejecuciones simultáneas sobre la misma base se pisan; para borrarla a mano:
 *   `DROP DATABASE conta_hogar_http_test` con el usuario de pruebas.
 *
 * ## Usuarios del banco
 *
 * Seis cuentas propias con contraseña generada en el proceso: `http_admin` (admin), `http_usuario`
 * y `http_victima` (user), `http_limited` (`limited_user`), `http_reader` (`reader`) y `http_mixto`
 * (user con lectura de presupuestos, ahorros, anticipos y transacciones, y `perm_cuentas` y
 * `perm_categorias` en `no`, para DC-49/U-18). Los `perm_*` no indicados quedan en `escritura`, el
 * valor por defecto del esquema; se insertan por SQL con bcrypt y no pasan por la ruta de alta.
 *
 * ## Concurrencia
 *
 * `node --test` ejecuta los ficheros en paralelo solo si `--test-concurrency` (por defecto
 * `os.availableParallelism() - 1`) es mayor que 1; con 1 van en serie. Por eso el banco es un único
 * fichero: dos bancos con la misma base se pisarían en máquinas con más núcleos.
 *
 * @module bancoHttp
 */
import { randomBytes, randomUUID } from 'node:crypto';

import bcrypt from 'bcrypt';

import { abrirBaseConservada, nombreBasePrueba } from './basePruebas.mjs';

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
export const BASE = nombreBasePrueba('http');

/** Único patrón de base sobre el que se permite crear o borrar. */
const BASE_PERMITIDA = /^[a-z0-9_]+_http_test$/;

/** Tabla centinela con las huellas de migraciones, esquema y arnés; si no coincide, se recrea. */
const CENTINELA = 'banco_http_migraciones';

/**
 * Cierra lo que se haya abierto cuando la apertura falla y, si conservar es `false`, borra la
 * base mediante `base.cerrar()`. Nunca oculta el error original.
 */
async function cerrarTrasError({ servidor = null, cerrarPool = null, base = null } = {}) {
    const cierres = [
        ['servidor', () => servidor && new Promise((resolver) => { servidor.close(resolver); servidor.closeAllConnections?.(); })],
        ['pool', () => cerrarPool && cerrarPool()],
        ['base', () => base && base.cerrar()]
    ];

    for (const [nombre, cerrar] of cierres) {
        try {
            await cerrar();
        } catch (error) {
            console.error(`bancoHttp - cierre tras error (${nombre}): ${error.message}`);
        }
    }
}

/**
 * Abre el banco: base propia, aplicación real escuchando en un puerto libre y tokens del login.
 *
 * Si no puede crear la base, lanza: el banco nunca se omite.
 *
 * @returns {Promise<{origen: string, db: object, clave: string, tokens: object, cerrar: Function}>}
 */
export async function abrirBancoHttp() {
    const abierto = { base: null, servidor: null, cerrarPool: null };

    try {
        return await abrirConApp(abierto);
    } catch (error) {
        await cerrarTrasError(abierto);
        throw error;
    }
}

/** Abre base y aplicación y deja en `abierto` lo que haya que cerrar si algo falla a mitad. */
async function abrirConApp(abierto) {
    const base = (abierto.base = await abrirBaseConservada({
        nombre: BASE,
        patron: BASE_PERMITIDA,
        centinela: CENTINELA,
        desactivarEventos: true,
        variableLegacy: 'HTTP_BANCO_CONSERVAR',
        huellaExtra: [import.meta.url],
        origen: 'bancoHttp'
    }));
    const { db } = base;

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

    Object.assign(process.env, base.entorno, {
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
        /** Cierra servidor, pool y base (borrándola solo si conservar está en `0`). */
        async cerrar() {
            await new Promise((resolver) => {
                servidor.close(resolver);
                servidor.closeAllConnections?.();
            });
            await abierto.cerrarPool();
            await base.cerrar();
        }
    };
}
