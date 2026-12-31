// Pruebas de la fase 0 (registro de hallazgos: doc/mantenimiento/registro-hallazgos.md).
// 1) Paridad del entorno de pruebas con el entorno de referencia.
// 2) F-01: las altas de la aplicación deben incluir propietario_id.
// Requiere el servicio de docker-compose.test.yml (ver backend/test/README.md).
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, beforeEach, describe, mock, test } from 'node:test';
import mysql from 'mysql2/promise';
import { ErrorDeNegocio } from '../src/utils/errorDeNegocio.mjs';
import { ejecutarMigracion } from '../../scripts/basePruebas.mjs';

// DC-119: no se crean ni se editan recibos de un año cerrado. Con el reloj fijo, estas fechas valen cualquier año
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-15T12:00:00Z') });

const dbName = process.env.TEST_DB_NAME ?? 'conta_hogar_test';
const conexion = {
    host: process.env.TEST_DB_HOST ?? 'mariadb-test',
    port: Number(process.env.TEST_DB_PORT ?? 3306),
    user: process.env.TEST_DB_USER ?? 'root',
    password: process.env.TEST_DB_PASSWORD ?? 'test_root_pw',
    multipleStatements: true
};

// Salvaguarda: estas pruebas borran y recrean la base indicada.
if (!/^[a-z0-9_]+_test$/.test(dbName)) {
    throw new Error(`TEST_DB_NAME debe terminar en _test (recibido: ${dbName}).`);
}

let db;
let cerrarPool;
let completarFechasAnio, deleteRecibo, fechasFaltantes, generarFechasDelAnio, getRecibos, importeDelCargo, pushRecibo;
let deleteCategorias, deleteSavings, pushCategoria, pushSaving, pushMovimiento, deleteMovimiento;
let deleteAccounts;
let deleteAdvances, getAdvances, handlePaymentDeletion, pushAdvance, pushPago, recalculatePaymentPlan, sustituirPago;

before(async () => {
    const admin = await mysql.createConnection(conexion);
    await admin.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(dbName)}`);
    await admin.query(`CREATE DATABASE ${mysql.escapeId(dbName)} CHARACTER SET utf8mb4 COLLATE utf8mb4_spanish_ci`);
    await admin.end();

    db = await mysql.createConnection({ ...conexion, database: dbName });
    const migraciones = (await readdir(new URL('../src/db/migrations/', import.meta.url))).filter((f) => f.endsWith('.sql')).sort();
    for (const fichero of migraciones) {
        await ejecutarMigracion(db, await readFile(new URL(`../src/db/migrations/${fichero}`, import.meta.url), 'utf8'));
    }
    await db.query(`INSERT INTO users (id, username, email, password, rol) VALUES (2, 'tester', 'tester@example.test', 'x', 'admin')`);
    await db.query(`INSERT INTO cuentas (id, nombre, tipo, iban, propietario_id) VALUES (1, 'Cuenta de prueba', 'corriente', 'ES0000000000000000000001', 2)`);
    await db.query(`INSERT INTO categorias (id, nombre, descripcion, propietario_id) VALUES (1, 'General', NULL, 2)`);
    // Las funciones reales de la aplicación se conectan a la base de pruebas (dotenv no pisa las variables ya definidas)
    Object.assign(process.env, { DB_HOST: conexion.host, DB_PORT: String(conexion.port), DB_USER: conexion.user, DB_PASSWORD: conexion.password, DB_DATABASE: dbName });
    ({ closePool: cerrarPool } = await import('../src/db/db_connection.mjs'));
    ({ completarFechasAnio, deleteRecibo, fechasFaltantes, generarFechasDelAnio, getRecibos, importeDelCargo, pushRecibo } = await import('../src/db/db_utils.mjs'));
    ({ deleteCategorias, pushCategoria } = await import('../src/db/db_utilsCats.mjs'));
    ({ deleteSavings, pushSaving, pushMovimiento, deleteMovimiento } = await import('../src/db/db_utilsSav.mjs'));
    ({ deleteAccounts } = await import('../src/db/db_utilsAcc.mjs'));
    ({ deleteAdvances, getAdvances, handlePaymentDeletion, pushAdvance, pushPago, recalculatePaymentPlan, sustituirPago } = await import('../src/db/db_utilsAdv.mjs'));
});

after(async () => {
    if (cerrarPool) await cerrarPool();
    if (db) await db.end();
    const admin = await mysql.createConnection(conexion);
    await admin.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(dbName)}`);
    await admin.end();
});

describe('paridad con el entorno de referencia', () => {
    test('configuración del servidor', async () => {
        const [[v]] = await db.query(
            'SELECT @@global.sql_mode AS sql_mode, @@global.transaction_isolation AS aislamiento, @@character_set_server AS juego, @@collation_server AS colacion, @@global.time_zone AS zona, @@event_scheduler AS eventos'
        );
        assert.equal(v.sql_mode, 'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION');
        assert.equal(v.aislamiento, 'READ-COMMITTED');
        assert.equal(v.juego, 'utf8mb4');
        assert.equal(v.colacion, 'utf8mb4_spanish_ci');
        assert.equal(v.zona, '+00:00');
        assert.equal(v.eventos, 'ON');
    });

    test('las zonas horarias están cargadas', async () => {
        const [[v]] = await db.query(`SELECT DATE_FORMAT(CONVERT_TZ('2026-10-17 12:00:00', '+00:00', 'Europe/Madrid'), '%Y-%m-%d %H:%i:%s') AS madrid`);
        assert.equal(v.madrid, '2026-10-17 14:00:00');
    });
});

describe('esquema de la línea base', () => {
    test('14 tablas y 27 claves foráneas', async () => {
        const [[v]] = await db.query(
            `SELECT
               (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?) AS tablas,
               (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ? AND CONSTRAINT_TYPE = 'FOREIGN KEY') AS fks`,
            [dbName, dbName]
        );
        assert.equal(Number(v.tablas), 14);
        // 22 de la línea base y las migraciones anteriores, más las 5 de modificado_por de la 0010 (F-53, DC-74)
        assert.equal(Number(v.fks), 27);
    });

    test('propietario_id es obligatorio y no tiene valor por defecto', async () => {
        const [filas] = await db.query(
            `SELECT TABLE_NAME AS tabla FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = ? AND COLUMN_NAME = 'propietario_id' AND IS_NULLABLE = 'NO' AND COLUMN_DEFAULT IS NULL
             ORDER BY TABLE_NAME`,
            [dbName]
        );
        assert.deepEqual(
            filas.map((f) => f.tabla),
            ['ahorros', 'anticipos', 'categorias', 'cuentas', 'presupuestos', 'recibos']
        );
    });
});

describe('F-01: altas de la aplicación con propietario_id', () => {
    // Sentencias copiadas de db_utilsSav, db_utilsAdv, db_utilsAcc y db_utilsCats.
    // Mantenerlas sincronizadas con los INSERT de la aplicación, que deben incluir propietario_id (F-01).
    const altas = [
        ['ahorros', 'INSERT INTO ahorros (concepto, descripcion, ahorrado, fecha_objetivo, periodicidad, importe_periodico, activo, propietario_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ['Prueba', null, 0, null, null, 0, 1, 2]],
        ['anticipos', 'INSERT INTO anticipos (concepto, importe_original, pago_sugerido, fecha_inicio, fecha_fin_prevista, descripcion, estado, cuenta_origen_id, periodicidad, propietario_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ['Prueba', 100, 10, '2026-01-01', null, null, 'activo', 1, 'mensual', 2]],
        ['cuentas', 'INSERT INTO cuentas (nombre, tipo, iban, saldo_actual, descripcion, activa, propietario_id) VALUES (?, ?, ?, ?, ?, ?, ?)', ['Prueba', 'corriente', 'ES0000000000000000000002', 0, null, 1, 2]],
        ['categorias', 'INSERT INTO categorias (nombre, descripcion, propietario_id) VALUES (?, ?, ?)', ['zz_prueba', null, 2]]
    ];

    for (const [tabla, sql, params] of altas) {
        test(`la sentencia de la aplicación crea un registro en ${tabla}`, async () => {
            await db.beginTransaction();
            try {
                await db.execute(sql, params);
            } finally {
                await db.rollback();
            }
        });
    }

    test('control: la misma alta de categorías con propietario_id funciona', async () => {
        await db.beginTransaction();
        try {
            await db.execute('INSERT INTO categorias (nombre, descripcion, propietario_id) VALUES (?, ?, ?)', ['zz_control', null, 2]);
        } finally {
            await db.rollback();
        }
    });
});

describe('F-06: IBAN opcional en cuentas', () => {
    const alta = 'INSERT INTO cuentas (nombre, tipo, iban, saldo_actual, descripcion, activa, propietario_id) VALUES (?, ?, ?, ?, ?, ?, ?)';

    test('varias cuentas sin IBAN (NULL) se admiten', async () => {
        await db.beginTransaction();
        try {
            await db.execute(alta, ['Sin IBAN 1', 'corriente', null, 0, null, 1, 2]);
            await db.execute(alta, ['Sin IBAN 2', 'corriente', null, 0, null, 1, 2]);
        } finally {
            await db.rollback();
        }
    });

    test('la cadena vacía no sirve como «sin IBAN»: la segunda falla por duplicado', async () => {
        await db.beginTransaction();
        try {
            await db.execute(alta, ['Vacío 1', 'corriente', '', 0, null, 1, 2]);
            await assert.rejects(() => db.execute(alta, ['Vacío 2', 'corriente', '', 0, null, 1, 2]), { code: 'ER_DUP_ENTRY' });
        } finally {
            await db.rollback();
        }
    });
});

describe('DC-14: esquema de recibo por año', () => {
    const altaRecibo = 'INSERT INTO recibos (concepto, periodicidad, importe, cuenta_id, propietario_id, fecha_inicial, recibo_origen_id) VALUES (?, ?, ?, ?, ?, ?, ?)';

    test('fechas_cargo tiene importe y recibos tiene recibo_origen_id y replicar', async () => {
        const [filas] = await db.query(
            `SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS columna FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = ? AND ((TABLE_NAME = 'fechas_cargo' AND COLUMN_NAME = 'importe') OR (TABLE_NAME = 'recibos' AND COLUMN_NAME IN ('recibo_origen_id', 'replicar')))
             ORDER BY 1`,
            [dbName]
        );
        assert.deepEqual(
            filas.map((f) => f.columna),
            ['fechas_cargo.importe', 'recibos.recibo_origen_id', 'recibos.replicar']
        );
    });

    test('replicar vale 1 por defecto', async () => {
        await db.beginTransaction();
        try {
            const [recibo] = await db.execute(altaRecibo, ['Prueba DC-14', 'anual', 10, 1, 2, '2026-03-15', null]);
            const [[fila]] = await db.execute('SELECT replicar FROM recibos WHERE id = ?', [recibo.insertId]);
            assert.equal(fila.replicar, 1);
        } finally {
            await db.rollback();
        }
    });

    test('un recibo solo puede tener un sucesor', async () => {
        await db.beginTransaction();
        try {
            const [origen] = await db.execute(altaRecibo, ['Origen', 'anual', 10, 1, 2, '2026-03-15', null]);
            await db.execute(altaRecibo, ['Sucesor', 'anual', 10, 1, 2, '2027-03-15', origen.insertId]);
            await assert.rejects(() => db.execute(altaRecibo, ['Segundo sucesor', 'anual', 10, 1, 2, '2027-03-15', origen.insertId]), { code: 'ER_DUP_ENTRY' });
        } finally {
            await db.rollback();
        }
    });

    test('no se puede borrar un recibo que tiene sucesor', async () => {
        await db.beginTransaction();
        try {
            const [origen] = await db.execute(altaRecibo, ['Origen', 'anual', 10, 1, 2, '2026-03-15', null]);
            await db.execute(altaRecibo, ['Sucesor', 'anual', 10, 1, 2, '2027-03-15', origen.insertId]);
            await assert.rejects(() => db.execute('DELETE FROM recibos WHERE id = ?', [origen.insertId]), { code: 'ER_ROW_IS_REFERENCED_2' });
        } finally {
            await db.rollback();
        }
    });
});

describe('DC-14 a DC-18: lógica de recibos con las funciones reales de la aplicación', () => {
    const crear = async (concepto, periodicidad, fechaInicial, importe = 35) => {
        await pushRecibo(undefined, concepto, periodicidad, importe, 'General', undefined, 2, 1, fechaInicial, 'auto');
        const [[fila]] = await db.query('SELECT id FROM recibos WHERE concepto = ?', [concepto]);
        return fila.id;
    };
    const cargosDe = async (reciboId) => {
        const [filas] = await db.query("SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, estado, importe FROM fechas_cargo WHERE recibo_id = ? ORDER BY fecha", [reciboId]);
        return filas;
    };
    const actualizarCargos = (id, concepto, periodicidad, importe, cargo) => pushRecibo(id, concepto, periodicidad, importe, 'General', cargo, 2, 1, undefined, 'manual');

    test('generarFechasDelAnio: un trimestral que empieza en agosto solo llega a noviembre', () => {
        assert.deepEqual(
            generarFechasDelAnio('2026-08-15', 'trimestral').map((f) => f.fecha),
            ['2026-08-15', '2026-11-15']
        );
    });

    test('generarFechasDelAnio: un año completo da 12, 6, 4 y 1 fechas', () => {
        assert.equal(generarFechasDelAnio('2026-01-09', 'mensual').length, 12);
        assert.equal(generarFechasDelAnio('2026-01-07', 'bimestral').length, 6);
        assert.deepEqual(
            generarFechasDelAnio('2026-01-09', 'trimestral').map((f) => f.fecha),
            ['2026-01-09', '2026-04-09', '2026-07-09', '2026-10-09']
        );
        assert.equal(generarFechasDelAnio('2026-05-26', 'anual').length, 1);
    });

    test('generarFechasDelAnio: ajusta al último día del mes sin acumular desvíos', () => {
        assert.deepEqual(
            generarFechasDelAnio('2026-10-31', 'mensual').map((f) => f.fecha),
            ['2026-10-31', '2026-11-30', '2026-12-31']
        );
        const bisiesto = generarFechasDelAnio('2028-01-31', 'mensual').map((f) => f.fecha);
        assert.equal(bisiesto[1], '2028-02-29');
        assert.equal(bisiesto[2], '2028-03-31');
    });

    test('importeDelCargo: vacío si no está cargado; si lo está, el indicado, el que tenía o el del recibo', () => {
        assert.equal(importeDelCargo('pendiente', { estado: 'cargado', importe: '35.00' }, {}, 40), null);
        assert.equal(importeDelCargo('pendiente', { estado: 'pendiente', importe: '20.00' }, {}, 40), 20);
        assert.equal(importeDelCargo('pendiente', { estado: 'pendiente', importe: null }, { importe: 52.3 }, 40), 52.3);
        assert.equal(importeDelCargo('pendiente', { estado: 'pendiente', importe: '20.00' }, { importe: 40 }, 40), null);
        assert.equal(importeDelCargo('cargado', null, { importe: 37.5 }, 40), 37.5);
        assert.equal(importeDelCargo('cargado', { importe: '35.00' }, {}, 40), 35);
        assert.equal(importeDelCargo('cargado', { importe: null }, {}, 40), 40);
        assert.throws(() => importeDelCargo('cargado', null, { importe: -1 }, 40), /importe del cargo/);
    });

    test('el alta automática solo crea fechas del año de fecha_inicial', async () => {
        const id = await crear('DC16 trimestral agosto', 'trimestral', '2026-08-15');
        const cargos = await cargosDe(id);
        assert.deepEqual(
            cargos.map((c) => c.fecha),
            ['2026-08-15', '2026-11-15']
        );
        assert.ok(cargos.every((c) => c.estado === 'pendiente' && c.importe === null));
    });

    test('al pagar un cargo se guarda su importe y se conserva si cambia el del recibo', async () => {
        const concepto = 'DC15 pago e importe';
        const id = await crear(concepto, 'trimestral', '2026-01-09');
        let cargos = await cargosDe(id);
        assert.equal(cargos.length, 4);

        await actualizarCargos(id, concepto, 'trimestral', 35, [{ id: cargos[0].id, fecha: '2026-01-09', estado: 'cargado', comentario: '', activo: 1 }]);
        await actualizarCargos(id, concepto, 'trimestral', 35, [{ id: cargos[1].id, fecha: '2026-04-09', estado: 'cargado', comentario: '', activo: 1, importe: 37.5 }]);
        cargos = await cargosDe(id);
        assert.deepEqual(
            cargos.map((c) => c.importe),
            ['35.00', '37.50', null, null]
        );

        // Cambiar el importe del recibo no altera lo ya pagado
        await actualizarCargos(id, concepto, 'trimestral', 40, [{ id: cargos[0].id, fecha: '2026-01-09', estado: 'cargado', comentario: '', activo: 1 }]);
        cargos = await cargosDe(id);
        assert.equal(cargos[0].importe, '35.00');

        // Volver a pendiente vacía el importe. Con el permiso de DC-100: abril puede no ser el mes en curso
        await pushRecibo(id, concepto, 'trimestral', 40, 'General', [{ id: cargos[1].id, fecha: '2026-04-09', estado: 'pendiente', comentario: '', activo: 1 }], 2, 1, undefined, 'manual', false, null, null, true);
        cargos = await cargosDe(id);
        assert.equal(cargos[1].importe, null);

    });

    test('un cargo pendiente puede tener un importe propio; si coincide con el del recibo, lo sigue', async () => {
        const concepto = 'DC15 importe propio';
        const id = await crear(concepto, 'mensual', '2026-10-05', 30);
        let cargos = await cargosDe(id);
        assert.equal(cargos.length, 3);

        await actualizarCargos(id, concepto, 'mensual', 30, [{ id: cargos[1].id, fecha: '2026-11-05', estado: 'pendiente', comentario: '', activo: 1, importe: 52.3 }]);
        cargos = await cargosDe(id);
        assert.deepEqual(
            cargos.map((c) => c.importe),
            [null, '52.30', null]
        );

        // Guardar sin indicar importe no lo pierde
        await actualizarCargos(id, concepto, 'mensual', 30, [{ id: cargos[1].id, fecha: '2026-11-05', estado: 'pendiente', comentario: 'luz', activo: 1 }]);
        cargos = await cargosDe(id);
        assert.equal(cargos[1].importe, '52.30');

        // Al volver al importe del recibo, el cargo vuelve a seguirlo
        await actualizarCargos(id, concepto, 'mensual', 30, [{ id: cargos[1].id, fecha: '2026-11-05', estado: 'pendiente', comentario: 'luz', activo: 1, importe: 30 }]);
        cargos = await cargosDe(id);
        assert.equal(cargos[1].importe, null);
    });

    test('se puede borrar una sola fecha de un recibo mensual', async () => {
        const id = await crear('DC18 mensual fecha', 'mensual', '2026-10-05');
        assert.equal(await deleteRecibo(id, '2026-11-05', 'mensual'), true);
        assert.deepEqual(
            (await cargosDe(id)).map((c) => c.fecha),
            ['2026-10-05', '2026-12-05']
        );
        const [[recibo]] = await db.query('SELECT COUNT(*) AS total FROM recibos WHERE id = ?', [id]);
        assert.equal(Number(recibo.total), 1);
    });

    test('fechasFaltantes: generables son las posteriores al último cargo y los huecos aún no alcanzados', () => {
        const hoy = new Date(2026, 9, 21);
        const faltan = (ancla, periodicidad, existentes) => fechasFaltantes(ancla, periodicidad, existentes, 2026, hoy).map((f) => [f.fecha, f.generable]);
        // Posteriores al último cargo: todas son generables, aunque ya hayan pasado
        assert.deepEqual(faltan('2025-08-18', 'trimestral', ['2025-08-18', '2025-11-18', '2026-02-18']), [['2026-05-18', true], ['2026-08-18', true], ['2026-11-18', true]]);
        // Hueco intermedio con fecha ya pasada: se puede añadir a mano, pero no se genera
        assert.deepEqual(faltan('2025-08-18', 'trimestral', ['2025-08-18', '2025-11-18', '2026-02-18', '2026-08-18', '2026-11-18']), [['2026-05-18', false]]);
        // Hueco intermedio con fecha futura: se genera
        assert.deepEqual(faltan('2026-10-05', 'mensual', ['2026-10-05', '2026-12-05']), [['2026-11-05', true]]);
        // Un ejercicio cerrado no se completa, y un recibo completo tampoco
        assert.deepEqual(faltan('2025-01-09', 'trimestral', ['2025-01-09', '2025-04-25', '2025-07-25']), []);
        assert.deepEqual(faltan('2026-10-21', 'mensual', ['2026-10-21', '2026-11-21', '2026-12-21']), []);
        // Nunca antes de la fecha inicial; el día se ajusta al último del mes
        assert.deepEqual(faltan('2026-01-31', 'mensual', ['2026-01-31', '2026-10-31']), [
            ['2026-02-28', false], ['2026-03-31', false], ['2026-04-30', false], ['2026-05-31', false], ['2026-06-30', false], ['2026-07-31', false], ['2026-08-31', false], ['2026-09-30', false],
            ['2026-11-30', true], ['2026-12-31', true]
        ]);
        assert.deepEqual(faltan('2026-03-15', 'anual', ['2026-03-15']), []);
    });

    test('completarFechasAnio añade las posteriores al último cargo y deja los huecos pasados', async () => {
        const id = await crear('DC16 completar año', 'trimestral', '2026-01-09');
        await db.query('DELETE FROM fechas_cargo WHERE recibo_id = ? AND fecha = ?', [id, '2026-04-09']); // hueco que ya ha pasado
        await db.query('DELETE FROM fechas_cargo WHERE recibo_id = ? AND fecha > ?', [id, '2026-07-09']); // y el último cargo
        const hoy = new Date(2026, 9, 21);

        assert.equal(await completarFechasAnio(id, 2026, hoy), 1);
        assert.deepEqual(
            (await cargosDe(id)).map((c) => c.fecha),
            ['2026-01-09', '2026-07-09', '2026-10-09']
        );
        assert.equal(await completarFechasAnio(id, 2026, hoy), 0);

        // Con el año en curso posterior al de la última fecha, el ejercicio está cerrado
        await assert.rejects(() => completarFechasAnio(id, 2027, hoy), { status: 409 });
    });

    test('completarFechasAnio rellena un hueco intermedio cuya fecha aún no ha llegado', async () => {
        const id = await crear('DC16 hueco futuro', 'mensual', '2026-10-05');
        await db.query('DELETE FROM fechas_cargo WHERE recibo_id = ? AND fecha = ?', [id, '2026-11-05']);
        assert.equal(await completarFechasAnio(id, 2026, new Date(2026, 9, 21)), 1);
        assert.deepEqual(
            (await cargosDe(id)).map((c) => c.fecha),
            ['2026-10-05', '2026-11-05', '2026-12-05']
        );
    });

    test('getRecibos devuelve importe_cargo junto al importe del recibo', async () => {
        const concepto = 'DC15 lectura';
        const id = await crear(concepto, 'bimestral', '2026-01-07', 69);
        const cargos = await cargosDe(id);
        await actualizarCargos(id, concepto, 'bimestral', 69, [{ id: cargos[0].id, fecha: '2026-01-07', estado: 'cargado', comentario: '', activo: 1, importe: 65.5 }]);
        const filas = await getRecibos({ concepto });
        assert.equal(filas.length, 6);
        const pagada = filas.find((f) => f.estado === 'cargado');
        assert.equal(pagada.importe, '69.00');
        assert.equal(pagada.importe_cargo, '65.50');
        assert.ok(filas.filter((f) => f.estado === 'pendiente').every((f) => f.importe_cargo === null));
    });

    test('no se borra un recibo ni una fecha con cargos pagados (409)', async () => {
        const concepto = 'DC18 borrado bloqueado';
        const id = await crear(concepto, 'trimestral', '2026-01-09');
        const cargos = await cargosDe(id);
        await actualizarCargos(id, concepto, 'trimestral', 35, [{ id: cargos[0].id, fecha: '2026-01-09', estado: 'cargado', comentario: '', activo: 1 }]);

        await assert.rejects(() => deleteRecibo(id, null, 'trimestral'), { status: 409 });
        await assert.rejects(() => deleteRecibo(id, '2026-01-09', 'trimestral', new Date(2026, 9, 21)), { status: 409 });
        assert.equal((await cargosDe(id)).length, 4);

        assert.equal(await deleteRecibo(id, '2026-04-09', 'trimestral'), true);
        assert.equal((await cargosDe(id)).length, 3);
    });

    test('un cargo pagado solo se puede borrar durante su mes; los de meses anteriores quedan cerrados', async () => {
        const concepto = 'DC18 pagado del mes';
        const id = await crear(concepto, 'mensual', '2026-10-05');
        const cargos = await cargosDe(id);
        await actualizarCargos(id, concepto, 'mensual', 35, [{ id: cargos[0].id, fecha: '2026-10-05', estado: 'cargado', comentario: '', activo: 1 }]);
        await actualizarCargos(id, concepto, 'mensual', 35, [{ id: cargos[1].id, fecha: '2026-11-05', estado: 'cargado', comentario: '', activo: 1 }]);

        const hoy = new Date(2026, 10, 20);
        await assert.rejects(() => deleteRecibo(id, '2026-10-05', 'mensual', hoy), { status: 409 }); // octubre ya está cerrado
        assert.equal(await deleteRecibo(id, '2026-11-05', 'mensual', hoy), true); // noviembre es el mes en curso
        assert.deepEqual(
            (await cargosDe(id)).map((c) => c.fecha),
            ['2026-10-05', '2026-12-05']
        );
    });

    test('se borra un recibo sin cargos pagados con todas sus fechas', async () => {
        const id = await crear('DC18 borrado libre', 'bimestral', '2026-01-07');
        assert.equal(await deleteRecibo(id, null, 'bimestral'), true);
        const [[recibos]] = await db.query('SELECT COUNT(*) AS total FROM recibos WHERE id = ?', [id]);
        assert.equal(Number(recibos.total), 0);
        assert.equal((await cargosDe(id)).length, 0);
        assert.equal(await deleteRecibo(id, null, 'bimestral'), false);
    });

    test('con sucesor no se borra el origen; al borrar el sucesor el origen deja de replicarse', async () => {
        const origen = await crear('DC18 origen', 'anual', '2026-03-15');
        const [sucesor] = await db.execute('INSERT INTO recibos (concepto, periodicidad, importe, cuenta_id, propietario_id, fecha_inicial, recibo_origen_id) VALUES (?, ?, ?, ?, ?, ?, ?)', ['DC18 sucesor', 'anual', 35, 1, 2, '2027-03-15', origen]);
        await assert.rejects(() => deleteRecibo(origen, null, 'anual'), { status: 409 });
        assert.equal((await cargosDe(origen)).length, 1);

        assert.equal(await deleteRecibo(sucesor.insertId, null, 'anual'), true);
        const [[fila]] = await db.query('SELECT replicar FROM recibos WHERE id = ?', [origen]);
        assert.equal(fila.replicar, 0);
    });
});

describe('F-09, F-22, F-10, DC-31: categorías y borrados con las funciones reales', () => {
    const idDe = async (nombre) => {
        const [filas] = await db.query('SELECT id FROM categorias WHERE nombre = ?', [nombre]);
        return filas.length ? filas[0].id : null;
    };
    const total = async () => Number((await db.query('SELECT COUNT(*) AS total FROM categorias'))[0][0].total);
    const borrar = (...nombres) => db.query('DELETE FROM categorias WHERE nombre IN (?)', [nombres]);

    test('DC-31: el nombre se guarda sin espacios sobrantes y en minúsculas', async () => {
        try {
            await pushCategoria(undefined, '  ZZ Prueba Alta  ', 'descripción', 2);
            const [[fila]] = await db.query('SELECT nombre, descripcion FROM categorias WHERE nombre = ?', ['zz prueba alta']);
            assert.equal(fila.nombre, 'zz prueba alta');
            assert.equal(fila.descripcion, 'descripción');
        } finally {
            await borrar('zz prueba alta');
        }
    });

    test('F-09: renombrar por ID conserva el id y no crea otra categoría', async () => {
        try {
            await pushCategoria(undefined, 'zz-ren-origen', 'texto', 2);
            const id = await idDe('zz-ren-origen');
            const antes = await total();
            await pushCategoria(id, 'ZZ-Ren-Nuevo', null, 2);
            assert.equal(await total(), antes);
            assert.equal(await idDe('zz-ren-origen'), null);
            const [[fila]] = await db.query('SELECT nombre, descripcion FROM categorias WHERE id = ?', [id]);
            assert.deepEqual({ ...fila }, { nombre: 'zz-ren-nuevo', descripcion: 'texto' });
        } finally {
            await borrar('zz-ren-origen', 'zz-ren-nuevo');
        }
    });

    test('F-09: cambiar solo la descripción no cambia el nombre', async () => {
        try {
            await pushCategoria(undefined, 'zz-desc', 'antes', 2);
            const id = await idDe('zz-desc');
            await pushCategoria(id, 'zz-desc', 'después', 2);
            const [[fila]] = await db.query('SELECT nombre, descripcion FROM categorias WHERE id = ?', [id]);
            assert.deepEqual({ ...fila }, { nombre: 'zz-desc', descripcion: 'después' });
        } finally {
            await borrar('zz-desc');
        }
    });

    test('F-09: un ID que no existe se rechaza sin crear una categoría', async () => {
        const antes = await total();
        await assert.rejects(() => pushCategoria(999999, 'zz-fantasma', null, 2), /no encontrada/);
        assert.equal(await total(), antes);
    });

    test('F-22: un alta con un nombre existente se rechaza y no crea otra categoría', async () => {
        try {
            await pushCategoria(undefined, 'zz-dup', null, 2);
            const antes = await total();
            // F-47/F-48: el mensaje de negocio lleva el nombre entre comillas angulares y es un
            // ErrorDeNegocio; se comprueba la clase y el texto completo, no solo una subcadena.
            await assert.rejects(
                () => pushCategoria(undefined, 'ZZ-DUP', null, 2),
                (error) => error instanceof ErrorDeNegocio && error.message === 'Ya existe otra categoría con el nombre «zz-dup».'
            );
            assert.equal(await total(), antes);
        } finally {
            await borrar('zz-dup');
        }
    });

    test('F-22: renombrar a un nombre que tiene otra categoría se rechaza y no modifica nada', async () => {
        try {
            await pushCategoria(undefined, 'zz-a', 'a', 2);
            await pushCategoria(undefined, 'zz-b', 'b', 2);
            const idB = await idDe('zz-b');
            await assert.rejects(() => pushCategoria(idB, 'zz-a', 'cambio', 2), /Ya existe otra categoría/);
            const [[fila]] = await db.query('SELECT nombre, descripcion FROM categorias WHERE id = ?', [idB]);
            assert.deepEqual({ ...fila }, { nombre: 'zz-b', descripcion: 'b' });
        } finally {
            await borrar('zz-a', 'zz-b');
        }
    });

    test('F-10: no se borra una categoría en uso por un recibo y el mensaje es de negocio', async () => {
        let reciboId;
        try {
            await pushCategoria(undefined, 'zz-en-uso', null, 2);
            const id = await idDe('zz-en-uso');
            const [recibo] = await db.execute('INSERT INTO recibos (concepto, periodicidad, importe, cuenta_id, categoria_id, propietario_id, fecha_inicial) VALUES (?, ?, ?, ?, ?, ?, ?)', ['F10 categoría en uso', 'anual', 10, 1, id, 2, '2026-03-15']);
            reciboId = recibo.insertId;
            await assert.rejects(() => deleteCategorias([id]), /No se puede eliminar la categoría porque está en uso/);
            assert.equal(await idDe('zz-en-uso'), id);
        } finally {
            if (reciboId) await db.query('DELETE FROM recibos WHERE id = ?', [reciboId]);
            await borrar('zz-en-uso');
        }
    });

    test('F-10: borrar un ahorro con movimientos borra también sus movimientos (ON DELETE CASCADE)', async () => {
        const [ahorro] = await db.execute('INSERT INTO ahorros (concepto, descripcion, ahorrado, fecha_objetivo, periodicidad, importe_periodico, activo, propietario_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ['zz-F10 ahorro', null, 0, null, null, 0, 1, 2]);
        try {
            await db.execute('INSERT INTO ahorros_movimientos (ahorro_id, importe, fecha, tipo) VALUES (?, ?, ?, ?)', [ahorro.insertId, 25, '2026-10-01', 'regular']);
            await deleteSavings([ahorro.insertId]);
            const [[a]] = await db.query('SELECT COUNT(*) AS total FROM ahorros WHERE id = ?', [ahorro.insertId]);
            const [[m]] = await db.query('SELECT COUNT(*) AS total FROM ahorros_movimientos WHERE ahorro_id = ?', [ahorro.insertId]);
            assert.equal(Number(a.total), 0);
            assert.equal(Number(m.total), 0);
        } finally {
            await db.query('DELETE FROM ahorros WHERE id = ?', [ahorro.insertId]);
        }
    });
});

describe('Migración 0006: trazabilidad y unicidad (F-50, F-22, DC-50)', () => {
    let sqlMigracion;
    before(async () => {
        sqlMigracion = await readFile(new URL('../src/db/migrations/0006_trazabilidad_y_categoria_unica.sql', import.meta.url), 'utf8');
    });

    test('crea columnas, FK SET NULL, updated_at ON UPDATE e índice único', async () => {
        const [columnas] = await db.query(
            "SELECT TABLE_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND COLUMN_NAME = 'modificado_por' AND TABLE_NAME IN ('recibos','ahorros','anticipos','presupuestos') ORDER BY TABLE_NAME",
            [dbName]
        );
        assert.deepEqual(columnas.map((fila) => fila.TABLE_NAME), ['ahorros', 'anticipos', 'presupuestos', 'recibos']);

        const [fechas] = await db.query(
            "SELECT COLUMN_NAME, EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'recibos' AND COLUMN_NAME IN ('created_at','updated_at') ORDER BY COLUMN_NAME",
            [dbName]
        );
        assert.deepEqual(fechas.map((fila) => fila.COLUMN_NAME), ['created_at', 'updated_at']);
        assert.match(String(fechas[1].EXTRA), /on update CURRENT_TIMESTAMP/i);

        const [fks] = await db.query(
            "SELECT TABLE_NAME, DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ? AND CONSTRAINT_NAME IN ('fk_recibos_modificado_por','fk_ahorros_modificado_por','fk_anticipos_modificado_por','fk_presupuestos_modificado_por') ORDER BY TABLE_NAME",
            [dbName]
        );
        assert.deepEqual(fks.map((fila) => [fila.TABLE_NAME, String(fila.DELETE_RULE).toUpperCase()]), [
            ['ahorros', 'SET NULL'],
            ['anticipos', 'SET NULL'],
            ['presupuestos', 'SET NULL'],
            ['recibos', 'SET NULL']
        ]);

        const [indice] = await db.query(
            "SELECT NON_UNIQUE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'categorias' AND INDEX_NAME = 'uq_categorias_nombre'",
            [dbName]
        );
        assert.equal(indice.length, 1);
        assert.equal(Number(indice[0].NON_UNIQUE), 0);
    });

    test('es repetible', async () => {
        await ejecutarMigracion(db, sqlMigracion);
        const [[cuenta]] = await db.query(
            "SELECT COUNT(*) AS n FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ? AND CONSTRAINT_NAME = 'fk_recibos_modificado_por'",
            [dbName]
        );
        assert.equal(Number(cuenta.n), 1);
    });

    test('la guarda SIGNAL rechaza categorías duplicadas antes de tocar el esquema', async () => {
        await db.query('ALTER TABLE categorias DROP INDEX uq_categorias_nombre');
        try {
            await db.query("INSERT INTO categorias (nombre, descripcion, propietario_id) VALUES ('zz-m06-dup', NULL, 2), ('zz-m06-dup', NULL, 2)");
            await assert.rejects(() => ejecutarMigracion(db, sqlMigracion), /0006: hay categorias con el mismo nombre/);
        } finally {
            await db.query("DELETE FROM categorias WHERE nombre = 'zz-m06-dup'");
            await ejecutarMigracion(db, sqlMigracion);
        }
    });
});

describe('Migración 0013: un cargo por recibo y día (F-98, DC-117)', () => {
    let sqlMigracion;
    let recibo;
    const indice = async () => (await db.query("SELECT NON_UNIQUE, COLUMN_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'fechas_cargo' AND INDEX_NAME = 'uq_fechas_cargo_recibo_fecha' ORDER BY SEQ_IN_INDEX", [dbName]))[0].map((f) => [Number(f.NON_UNIQUE), f.COLUMN_NAME]);
    const PUESTO = [[0, 'recibo_id'], [0, 'fecha']];
    const cargos = async () => JSON.stringify((await db.query('SELECT * FROM fechas_cargo ORDER BY id'))[0]);
    const insertar = (fecha, estado) => db.query("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, ?, ?, '')", [recibo, fecha, estado]);

    before(async () => {
        sqlMigracion = await readFile(new URL('../src/db/migrations/0013_un_cargo_por_dia.sql', import.meta.url), 'utf8');
        recibo = (await db.query("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES ('zz-m13', 'mensual', 10, (SELECT MIN(id) FROM categorias), (SELECT MIN(id) FROM cuentas), 2, '2027-02-05')"))[0].insertId;
    });

    after(async () => {
        await db.query('DELETE FROM fechas_cargo WHERE recibo_id = ?', [recibo]);
        await db.query('DELETE FROM recibos WHERE id = ?', [recibo]);
        await ejecutarMigracion(db, sqlMigracion);
    });

    test('desde el esquema anterior añade el índice sin cambiar ningún cargo, y repetirla no cambia nada', async () => {
        await insertar('2027-02-05', 'pendiente');
        await insertar('2027-03-05', 'cargado');
        await db.query('ALTER TABLE fechas_cargo DROP INDEX uq_fechas_cargo_recibo_fecha');
        assert.deepEqual(await indice(), []);
        const antes = await cargos();
        for (let i = 0; i < 2; i += 1) {
            await ejecutarMigracion(db, sqlMigracion);
            assert.deepEqual(await indice(), PUESTO);
            assert.equal(await cargos(), antes);
        }
    });

    test('rechaza un segundo cargo el mismo día en cualquier estado', async () => {
        for (const estado of ['pendiente', 'cargado', 'rechazado']) {
            await assert.rejects(() => insertar('2027-03-05', estado), { code: 'ER_DUP_ENTRY' });
        }
    });

    test('con cargos repetidos se detiene antes de tocar el esquema y no borra ninguno', async () => {
        await db.query('ALTER TABLE fechas_cargo DROP INDEX uq_fechas_cargo_recibo_fecha');
        await insertar('2027-03-05', 'pendiente');
        const antes = await cargos();
        await assert.rejects(() => ejecutarMigracion(db, sqlMigracion), /0013: hay recibos con dos cargos en la misma fecha/);
        assert.deepEqual([await indice(), await cargos()], [[], antes]);
    });
});

describe('Migración 0014: «activo» pasa de los cargos al recibo (F-97, DC-118)', () => {
    let sqlMigracion;
    let recibos;
    const columnas = async () => (await db.query("SELECT TABLE_NAME AS tabla, COLUMN_TYPE AS tipo, IS_NULLABLE AS nula, COLUMN_DEFAULT AS defecto FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND COLUMN_NAME = 'activo' AND TABLE_NAME IN ('recibos', 'fechas_cargo')", [dbName]))[0].map((c) => ({ ...c }));
    const DESPUES = [{ tabla: 'recibos', tipo: 'tinyint(1)', nula: 'NO', defecto: '1' }];
    const procedimiento = async () => (await db.query("SELECT ROUTINE_DEFINITION AS cuerpo FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_NAME = 'generar_recibos_anio'", [dbName]))[0][0].cuerpo;
    const auxiliares = async () => (await db.query("SELECT COUNT(*) AS n FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_NAME LIKE 'timon\\_0014%'", [dbName]))[0][0].n;
    /** Todo menos `activo`: la migración no puede cambiar nada más, tampoco quién modificó el recibo ni cuándo. */
    const resto = async () => {
        const lista = async (tabla) => (await db.query(`SELECT * FROM ${tabla} ORDER BY id`))[0].map((f) => Object.entries(f).filter(([campo]) => campo !== 'activo'));
        return JSON.stringify([await lista('recibos'), await lista('fechas_cargo')]);
    };
    const activos = async () => (await db.query('SELECT activo FROM recibos WHERE id IN (?) ORDER BY id', [recibos]))[0].map((r) => r.activo);
    /** Vuelve al esquema de la 0013, con el `activo` indicado en los cargos de cada recibo. */
    const esquemaAnterior = async (porRecibo) => {
        await db.query("ALTER TABLE fechas_cargo ADD COLUMN IF NOT EXISTS activo tinyint(1) NOT NULL DEFAULT '1' AFTER fecha");
        await db.query('ALTER TABLE recibos DROP COLUMN IF EXISTS activo');
        for (const [i, valores] of porRecibo.entries()) for (const [j, activo] of valores.entries()) await db.query('UPDATE fechas_cargo SET activo = ? WHERE id = (SELECT id FROM (SELECT id FROM fechas_cargo WHERE recibo_id = ? ORDER BY id LIMIT 1 OFFSET ' + j + ') x)', [activo, recibos[i]]);
    };

    before(async () => {
        sqlMigracion = await readFile(new URL('../src/db/migrations/0014_activo_del_recibo.sql', import.meta.url), 'utf8');
        recibos = [];
        for (const cargos of [['cargado', 'pendiente'], ['cargado', 'rechazado'], []]) {
            const { insertId } = (await db.query("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial, updated_at) VALUES ('zz-m14', 'mensual', 10, (SELECT MIN(id) FROM categorias), (SELECT MIN(id) FROM cuentas), 2, '2027-02-05', '2020-01-01 00:00:00')"))[0];
            for (const [i, estado] of cargos.entries()) await db.query("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, ?, ?, '')", [insertId, `2027-0${i + 2}-05`, estado]);
            recibos.push(insertId);
        }
    });

    after(async () => {
        await db.query('DELETE FROM fechas_cargo WHERE recibo_id IN (?)', [recibos]);
        await db.query('DELETE FROM recibos WHERE id IN (?)', [recibos]);
        await ejecutarMigracion(db, sqlMigracion);
    });

    test('desde el esquema anterior: inactivo si lo estaban todos sus cargos, activo si no tenía ninguno; repetirla no cambia nada', async () => {
        await esquemaAnterior([[1, 1], [0, 0]]);
        const antes = await resto();
        for (let i = 0; i < 2; i += 1) {
            await ejecutarMigracion(db, sqlMigracion);
            assert.deepEqual([await columnas(), await activos(), await auxiliares()], [DESPUES, [1, 0, 1], 0]);
            assert.equal(await resto(), antes);
            assert.doesNotMatch(await procedimiento(), /c\.`activo`/);
        }
    });

    test('si se cortó después de añadir la columna, repetirla rellena bien', async () => {
        await esquemaAnterior([[1, 1], [0, 0]]);
        await db.query("ALTER TABLE recibos ADD COLUMN activo tinyint(1) NOT NULL DEFAULT '1'");
        await ejecutarMigracion(db, sqlMigracion);
        assert.deepEqual([await columnas(), await activos()], [DESPUES, [1, 0, 1]]);
    });

    test('con un recibo a medias se detiene antes de tocar nada', async () => {
        await esquemaAnterior([[1, 0], [0, 0]]);
        const foto = async () => JSON.stringify([await columnas(), await resto(), await procedimiento(), (await db.query('SELECT id, activo FROM fechas_cargo ORDER BY id'))[0]]);
        const antes = await foto();
        await assert.rejects(() => ejecutarMigracion(db, sqlMigracion), /0014: hay recibos con cargos activos e inactivos/);
        assert.equal(await foto(), antes);
        await db.query('UPDATE fechas_cargo SET activo = 1 WHERE recibo_id = ?', [recibos[0]]);
        await ejecutarMigracion(db, sqlMigracion);
        assert.deepEqual(await activos(), [1, 0, 1]);
    });
});

describe('F-50: trazabilidad de autor en recibos, ahorros y anticipos', () => {
    const crearUsuario = async (nombre) => {
        const [resultado] = await db.execute('INSERT INTO users (username, email, password, rol) VALUES (?, ?, ?, ?)', [nombre, nombre + '@example.test', 'x', 'user']);
        return resultado.insertId;
    };
    const idDeRecibo = async (concepto) => {
        const [filas] = await db.query('SELECT id FROM recibos WHERE concepto = ?', [concepto]);
        return filas.length ? filas[0].id : null;
    };
    const borrarRecibo = async (id) => {
        if (!id) return;
        await db.query('DELETE FROM fechas_cargo WHERE recibo_id = ?', [id]);
        await db.query('DELETE FROM recibos WHERE id = ?', [id]);
    };

    test('el alta y la edición guardan modificado_por y conservan propietario_id', async () => {
        const usuarioId = await crearUsuario('zz-f50-user-a');
        let reciboId;
        try {
            await pushRecibo(undefined, 'zz-f50-recibo-a', 'mensual', 10, 'General', [], 2, 1, '2026-01-15', 'auto', false, null, usuarioId);
            reciboId = await idDeRecibo('zz-f50-recibo-a');
            assert.ok(reciboId);

            let [[fila]] = await db.query('SELECT propietario_id, modificado_por, created_at, updated_at FROM recibos WHERE id = ?', [reciboId]);
            assert.equal(Number(fila.propietario_id), 2);
            assert.equal(Number(fila.modificado_por), usuarioId);
            assert.ok(fila.created_at);
            assert.ok(fila.updated_at);

            await db.query("UPDATE recibos SET updated_at = '2020-01-01 00:00:00' WHERE id = ?", [reciboId]);
            await pushRecibo(reciboId, 'zz-f50-recibo-a-edit', 'mensual', 11, 'General', [], 2, 1, '2026-01-15', 'auto', false, null, usuarioId);
            [[fila]] = await db.query('SELECT propietario_id, modificado_por, updated_at FROM recibos WHERE id = ?', [reciboId]);
            assert.equal(Number(fila.propietario_id), 2);
            assert.equal(Number(fila.modificado_por), usuarioId);
            assert.ok(new Date(fila.updated_at).getTime() > new Date('2020-01-01T00:00:00Z').getTime());
        } finally {
            await borrarRecibo(reciboId);
            await db.query('DELETE FROM users WHERE id = ?', [usuarioId]);
        }
    });

    test('ON DELETE SET NULL deja modificado_por nulo al borrar el usuario', async () => {
        const usuarioId = await crearUsuario('zz-f50-user-b');
        let reciboId;
        try {
            await pushRecibo(undefined, 'zz-f50-recibo-b', 'mensual', 10, 'General', [], 2, 1, '2026-01-15', 'auto', false, null, usuarioId);
            reciboId = await idDeRecibo('zz-f50-recibo-b');
            await db.query('DELETE FROM users WHERE id = ?', [usuarioId]);
            const [[fila]] = await db.query('SELECT modificado_por FROM recibos WHERE id = ?', [reciboId]);
            assert.equal(fila.modificado_por, null);
        } finally {
            await borrarRecibo(reciboId);
            await db.query('DELETE FROM users WHERE id = ?', [usuarioId]);
        }
    });

    test('los movimientos y pagos actualizan el autor del padre', async () => {
        const usuarioId = await crearUsuario('zz-f50-user-c');
        let ahorroId;
        let anticipoId;
        try {
            await pushSaving(undefined, 'zz-f50-ahorro', null, 0, null, null, 0, 1, 2, null, usuarioId);
            const [[ahorro]] = await db.query("SELECT id FROM ahorros WHERE concepto = 'zz-f50-ahorro'");
            ahorroId = ahorro.id;
            await pushMovimiento(undefined, ahorroId, 10, '2026-01-01', 'regular', null, usuarioId);
            let [[fila]] = await db.query('SELECT modificado_por FROM ahorros WHERE id = ?', [ahorroId]);
            assert.equal(Number(fila.modificado_por), usuarioId);
            const [[movimiento]] = await db.query('SELECT id FROM ahorros_movimientos WHERE ahorro_id = ?', [ahorroId]);
            await deleteMovimiento(movimiento.id, usuarioId);
            [[fila]] = await db.query('SELECT modificado_por FROM ahorros WHERE id = ?', [ahorroId]);
            assert.equal(Number(fila.modificado_por), usuarioId);

            await pushAdvance(undefined, 'zz-f50-anticipo', 100, null, '2026-01-01', null, null, 'activo', 1, null, 2, null, usuarioId);
            const [[anticipo]] = await db.query("SELECT id FROM anticipos WHERE concepto = 'zz-f50-anticipo'");
            anticipoId = anticipo.id;
            await pushPago(undefined, anticipoId, 10, '2026-01-01', 'regular', null, 'pendiente', 1, usuarioId);
            [[fila]] = await db.query('SELECT modificado_por FROM anticipos WHERE id = ?', [anticipoId]);
            assert.equal(Number(fila.modificado_por), usuarioId);
        } finally {
            if (ahorroId) {
                await db.query('DELETE FROM ahorros_movimientos WHERE ahorro_id = ?', [ahorroId]);
                await db.query('DELETE FROM ahorros WHERE id = ?', [ahorroId]);
            }
            if (anticipoId) {
                await db.query('DELETE FROM anticipos_pagos WHERE anticipo_id = ?', [anticipoId]);
                await db.query('DELETE FROM anticipos WHERE id = ?', [anticipoId]);
            }
            await db.query('DELETE FROM users WHERE id = ?', [usuarioId]);
        }
    });
});

describe('F-52: campos opcionales de ahorros', () => {
    test('pushSaving acepta undefined y guarda NULL', async () => {
        let id;
        try {
            await pushSaving(undefined, 'zz-f52', undefined, undefined, undefined, undefined, undefined, undefined, 2, undefined, 2);
            const [[fila]] = await db.query("SELECT id, descripcion, fecha_objetivo, periodicidad, importe_periodico FROM ahorros WHERE concepto = 'zz-f52'");
            id = fila.id;
            assert.equal(fila.descripcion, null);
            assert.equal(fila.fecha_objetivo, null);
            assert.equal(fila.periodicidad, null);
            assert.equal(fila.importe_periodico, null);
        } finally {
            if (id) await db.query('DELETE FROM ahorros WHERE id = ?', [id]);
        }
    });
});

describe('F-66: defensa en profundidad en db_utilsSav', () => {
    test('pushSaving y pushMovimiento rechazan entradas inválidas con 400 antes de escribir', async () => {
        const [[antesAhorros]] = await db.query('SELECT COUNT(*) AS n FROM ahorros');
        const [[antesMovs]] = await db.query('SELECT COUNT(*) AS n FROM ahorros_movimientos');

        await assert.rejects(
            () => pushSaving(undefined, '   ', null, 0, null, null, null, 1, 2, null, 2),
            (error) => error instanceof ErrorDeNegocio && error.status === 400
        );
        await assert.rejects(
            () => pushSaving(undefined, 'zz-f66-def', null, 'abc', null, null, null, 1, 2, null, 2),
            (error) => error instanceof ErrorDeNegocio && error.status === 400
        );
        await assert.rejects(
            () => pushSaving(undefined, 'zz-f66-def', null, 0, null, 'semanal', null, 1, 2, null, 2),
            (error) => error instanceof ErrorDeNegocio && error.status === 400
        );

        await assert.rejects(
            () => pushMovimiento(undefined, 999999, '', '2026-05-01', 'regular', null, 2),
            (error) => error instanceof ErrorDeNegocio && error.status === 400
        );
        await assert.rejects(
            () => pushMovimiento(undefined, 999999, 10, '2026-02-31', 'regular', null, 2),
            (error) => error instanceof ErrorDeNegocio && error.status === 400
        );
        await assert.rejects(
            () => pushMovimiento(undefined, 999999, 10, '2026-05-01', 'otro', null, 2),
            (error) => error instanceof ErrorDeNegocio && error.status === 400
        );

        const [[despuesAhorros]] = await db.query('SELECT COUNT(*) AS n FROM ahorros');
        const [[despuesMovs]] = await db.query('SELECT COUNT(*) AS n FROM ahorros_movimientos');
        assert.equal(Number(despuesAhorros.n), Number(antesAhorros.n));
        assert.equal(Number(despuesMovs.n), Number(antesMovs.n));
    });
});

describe('F-41: descripción de categorías', () => {
    test('rechaza 256 caracteres y acepta 255', async () => {
        try {
            await assert.rejects(() => pushCategoria(undefined, 'zz-f41', 'x'.repeat(256), 2), /no puede superar los 255/);
            const [[n]] = await db.query("SELECT COUNT(*) AS n FROM categorias WHERE nombre = 'zz-f41'");
            assert.equal(Number(n.n), 0);
            await pushCategoria(undefined, 'zz-f41', 'x'.repeat(255), 2);
            const [[fila]] = await db.query("SELECT CHAR_LENGTH(descripcion) AS n FROM categorias WHERE nombre = 'zz-f41'");
            assert.equal(Number(fila.n), 255);
        } finally {
            await db.query("DELETE FROM categorias WHERE nombre = 'zz-f41'");
        }
    });
});

describe('F-55: nombre de categorías', () => {
    test('rechaza 31 caracteres con un 400 de negocio y acepta 30', async () => {
        const totalDeCategorias = async () => Number((await db.query('SELECT COUNT(*) AS total FROM categorias'))[0][0].total);
        const nombre30 = 'z'.repeat(30);
        const nombre31 = 'z'.repeat(31);
        try {
            const totalAntes = await totalDeCategorias();
            await assert.rejects(
                () => pushCategoria(undefined, nombre31, null, 2),
                (error) => error instanceof ErrorDeNegocio && error.status === 400 && error.message === 'El nombre de la categoría no puede superar los 30 caracteres.'
            );
            assert.equal(await totalDeCategorias(), totalAntes);

            await pushCategoria(undefined, nombre30, null, 2);
            const [[fila]] = await db.query('SELECT CHAR_LENGTH(nombre) AS n FROM categorias WHERE nombre = ?', [nombre30]);
            assert.equal(Number(fila.n), 30);
        } finally {
            await db.query('DELETE FROM categorias WHERE nombre IN (?)', [[nombre30, nombre31]]);
        }
    });
});

describe('F-10: borrado de cuentas bloqueado por FK', () => {
    test('una cuenta usada por un recibo responde 409 de negocio', async () => {
        let cuentaId;
        let reciboId;
        try {
            const [cuenta] = await db.execute("INSERT INTO cuentas (nombre, tipo, iban, propietario_id) VALUES ('zz-f10-cuenta', 'corriente', NULL, 2)");
            cuentaId = cuenta.insertId;
            const [recibo] = await db.execute("INSERT INTO recibos (concepto, periodicidad, importe, cuenta_id, categoria_id, propietario_id, fecha_inicial) VALUES ('zz-f10-recibo', 'anual', 10, ?, 1, 2, '2026-12-31')", [cuentaId]);
            reciboId = recibo.insertId;
            await assert.rejects(
                () => deleteAccounts([cuentaId]),
                (error) => error.name === 'ErrorDeNegocio' && error.status === 409 && /en uso/.test(error.message)
            );
        } finally {
            if (reciboId) await db.query('DELETE FROM recibos WHERE id = ?', [reciboId]);
            if (cuentaId) await db.query('DELETE FROM cuentas WHERE id = ?', [cuentaId]);
        }
    });
});

describe('Migración 0005: principal guardado e importe pendiente derivado (DC-38)', () => {
    let sqlMigracion;
    before(async () => {
        sqlMigracion = await readFile(new URL('../src/db/migrations/0005_anticipos_principal_pendiente_derivado.sql', import.meta.url), 'utf8');
    });

    test('rellena el principal con el importe_total más los pagados, pasa los completados a activo, retira importe_total y es repetible', async () => {
        await db.query("DELETE FROM anticipos_pagos WHERE anticipo_id IN (SELECT id FROM anticipos WHERE concepto LIKE 'zz-m05%')");
        await db.query("DELETE FROM anticipos WHERE concepto LIKE 'zz-m05%'");
        await db.query('ALTER TABLE anticipos ADD COLUMN importe_total decimal(10,2) NULL, MODIFY COLUMN importe_original decimal(10,2) NULL');
        const altaPago = (anticipoId, importe, estado) => db.execute("INSERT INTO anticipos_pagos (anticipo_id, importe, fecha, tipo, estado, cuenta_destino_id) VALUES (?, ?, '2026-01-01', 'regular', ?, 1)", [anticipoId, importe, estado]);
        const [a] = await db.execute("INSERT INTO anticipos (concepto, importe_total, pago_sugerido, fecha_inicio, estado, cuenta_origen_id, propietario_id) VALUES ('zz-m05 a', 700, 100, '2026-01-01', 'activo', 1, 2)");
        const [b] = await db.execute("INSERT INTO anticipos (concepto, importe_total, pago_sugerido, fecha_inicio, estado, cuenta_origen_id, propietario_id) VALUES ('zz-m05 b', 0, 100, '2026-01-01', 'completado', 1, 2)");
        await altaPago(a.insertId, 300, 'pagado');
        await altaPago(a.insertId, 100, 'pendiente');
        await altaPago(a.insertId, 50, 'cancelado');
        await altaPago(b.insertId, 500, 'pagado');

        await db.query(sqlMigracion);
        const leer = async () => (await db.query("SELECT concepto, importe_original, estado FROM anticipos WHERE concepto LIKE 'zz-m05%' ORDER BY concepto"))[0].map((f) => ({ ...f }));
        const esperado = [
            { concepto: 'zz-m05 a', importe_original: '1000.00', estado: 'activo' },
            { concepto: 'zz-m05 b', importe_original: '500.00', estado: 'activo' }
        ];
        assert.deepEqual(await leer(), esperado);
        const [[columna]] = await db.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'anticipos' AND COLUMN_NAME = 'importe_total'", [dbName]);
        assert.equal(Number(columna.n), 0);

        await db.query(sqlMigracion);
        assert.deepEqual(await leer(), esperado);

        await db.query("DELETE FROM anticipos_pagos WHERE anticipo_id IN (SELECT id FROM anticipos WHERE concepto LIKE 'zz-m05%')");
        await db.query("DELETE FROM anticipos WHERE concepto LIKE 'zz-m05%'");
    });
});

describe('F-14, DC-38: principal guardado e importe pendiente derivado en anticipos', () => {
    const crearAnticipo = async (concepto, principal, estado = 'activo') => {
        const [r] = await db.execute('INSERT INTO anticipos (concepto, importe_original, pago_sugerido, fecha_inicio, fecha_fin_prevista, descripcion, estado, cuenta_origen_id, periodicidad, propietario_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [concepto, principal, 10, '2026-01-01', null, null, estado, 1, null, 2]);
        return r.insertId;
    };
    const crearPago = async (anticipoId, importe, estado) => {
        await pushPago(undefined, anticipoId, importe, '2026-11-05', 'regular', null, estado, 1);
        const [[p]] = await db.query('SELECT id FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY id DESC LIMIT 1', [anticipoId]);
        return p.id;
    };
    const editar = (pagoId, anticipoId, importe, estado = 'pagado') => pushPago(pagoId, anticipoId, importe, '2026-11-05', 'regular', null, estado, 1);
    const anticipoDe = async (id) => {
        const fila = (await getAdvances()).find((a) => a.id === id);
        return { principal: Number(fila.importe_original), pendiente: Number(fila.pendiente), estado: fila.estado };
    };
    const estadoGuardado = async (id) => (await db.query('SELECT estado FROM anticipos WHERE id = ?', [id]))[0][0].estado;
    const estadoPago = async (id) => (await db.query('SELECT estado FROM anticipos_pagos WHERE id = ?', [id]))[0][0].estado;

    beforeEach(async () => {
        await db.query("DELETE FROM anticipos_pagos WHERE anticipo_id IN (SELECT id FROM anticipos WHERE concepto LIKE 'zz-f14%')");
        await db.query("DELETE FROM anticipos WHERE concepto LIKE 'zz-f14%'");
    });

    test('el importe pendiente es el principal menos los pagos pagados; pendientes y cancelados no cuentan', async () => {
        const a = await crearAnticipo('zz-f14 pendiente', 1000);
        await crearPago(a, 300, 'pagado');
        await crearPago(a, 100, 'pendiente');
        await crearPago(a, 50, 'cancelado');
        assert.deepEqual(await anticipoDe(a), { principal: 1000, pendiente: 700, estado: 'activo' });
    });

    test('editar el importe de un pago que sigue pagado cambia el importe pendiente y no el principal', async () => {
        const a = await crearAnticipo('zz-f14 edicion', 1000);
        const p = await crearPago(a, 300, 'pagado');
        await editar(p, a, 350);
        assert.deepEqual(await anticipoDe(a), { principal: 1000, pendiente: 650, estado: 'activo' });
        await editar(p, a, 250);
        assert.deepEqual(await anticipoDe(a), { principal: 1000, pendiente: 750, estado: 'activo' });
    });

    test('completado se deduce del importe pendiente y no se guarda', async () => {
        const a = await crearAnticipo('zz-f14 completar', 300);
        const p = await crearPago(a, 300, 'pagado');
        assert.deepEqual(await anticipoDe(a), { principal: 300, pendiente: 0, estado: 'completado' });
        assert.equal(await estadoGuardado(a), 'activo');
        await editar(p, a, 250);
        assert.deepEqual(await anticipoDe(a), { principal: 300, pendiente: 50, estado: 'activo' });
        await editar(p, a, 300);
        assert.equal((await anticipoDe(a)).estado, 'completado');
    });

    test('borrar un pago pagado sube el importe pendiente y el anticipo deja de estar completado', async () => {
        const a = await crearAnticipo('zz-f14 borrar', 300);
        const p = await crearPago(a, 300, 'pagado');
        assert.equal((await anticipoDe(a)).estado, 'completado');
        await handlePaymentDeletion(p, false);
        assert.deepEqual(await anticipoDe(a), { principal: 300, pendiente: 300, estado: 'activo' });
    });

    test('handlePaymentDeletion devuelve el importe pendiente derivado', async () => {
        const a = await crearAnticipo('zz-f14 manejar', 300);
        const p = await crearPago(a, 100, 'pagado');
        const resultado = await handlePaymentDeletion(p, false);
        assert.equal(Number(resultado.pendiente), 300);
        assert.equal(resultado.anticipoId, a);
        assert.deepEqual(await anticipoDe(a), { principal: 300, pendiente: 300, estado: 'activo' });
    });

    test('pausado y cancelado se mantienen aunque el importe pendiente llegue a 0', async () => {
        const pausado = await crearAnticipo('zz-f14 pausado', 100, 'pausado');
        await crearPago(pausado, 100, 'pagado');
        assert.deepEqual(await anticipoDe(pausado), { principal: 100, pendiente: 0, estado: 'pausado' });
        const cancelado = await crearAnticipo('zz-f14 cancelado', 100, 'cancelado');
        await crearPago(cancelado, 100, 'pagado');
        assert.deepEqual(await anticipoDe(cancelado), { principal: 100, pendiente: 0, estado: 'cancelado' });
    });

    test('un pago pagado no puede cancelarse, pero sí volver a pendiente', async () => {
        const a = await crearAnticipo('zz-f14 cancelar', 1000);
        const p = await crearPago(a, 300, 'pagado');
        await assert.rejects(() => editar(p, a, 300, 'cancelado'), /no puede cancelarse/);
        assert.equal(await estadoPago(p), 'pagado');
        assert.equal((await anticipoDe(a)).pendiente, 700);
        await editar(p, a, 300, 'pendiente');
        assert.equal(await estadoPago(p), 'pendiente');
        assert.equal((await anticipoDe(a)).pendiente, 1000);
    });

    test('pushAdvance guarda el principal y genera el plan; cambiar el principal completa el plan', async () => {
        await pushAdvance(undefined, 'zz-f14 plan', 600, 100, '2026-11-03', null, null, 'activo', 1, 'mensual', 2);
        const [[fila]] = await db.query("SELECT id, importe_original FROM anticipos WHERE concepto = 'zz-f14 plan'");
        assert.equal(Number(fila.importe_original), 600);
        let [pagos] = await db.query('SELECT importe, estado FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha', [fila.id]);
        assert.equal(pagos.length, 6);
        assert.ok(pagos.every((p) => Number(p.importe) === 100 && p.estado === 'pendiente'));

        await pushAdvance(fila.id, 'zz-f14 plan', 700, 100, '2026-11-03', null, null, 'activo', 1, 'mensual', 2);
        [pagos] = await db.query('SELECT importe, estado FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha', [fila.id]);
        assert.equal(pagos.length, 7);
        assert.deepEqual(await anticipoDe(fila.id), { principal: 700, pendiente: 700, estado: 'activo' });
    });

    test('pushAdvance rechaza un importe no válido y guarda completado como activo', async () => {
        await assert.rejects(() => pushAdvance(undefined, 'zz-f14 negativo', -5, 10, '2026-11-03', null, null, 'activo', 1, null, 2), /mayor o igual que 0/);
        const [[n]] = await db.query("SELECT COUNT(*) AS total FROM anticipos WHERE concepto = 'zz-f14 negativo'");
        assert.equal(Number(n.total), 0);
        await pushAdvance(undefined, 'zz-f14 estado', 100, 10, '2026-11-03', null, null, 'completado', 1, null, 2);
        const [[fila]] = await db.query("SELECT id FROM anticipos WHERE concepto = 'zz-f14 estado'");
        assert.equal(await estadoGuardado(fila.id), 'activo');
    });
});

describe('F-27, DC-39: transacciones, borrado y sustitución de pagos en anticipos', () => {
    const crearAnticipo = async (concepto, principal, { sugerido = 10, periodicidad = null } = {}) => {
        const [r] = await db.execute('INSERT INTO anticipos (concepto, importe_original, pago_sugerido, fecha_inicio, fecha_fin_prevista, descripcion, estado, cuenta_origen_id, periodicidad, propietario_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [concepto, principal, sugerido, '2026-01-01', null, null, 'activo', 1, periodicidad, 2]);
        return r.insertId;
    };
    const crearPago = async (anticipoId, importe, estado = 'pendiente') => {
        await pushPago(undefined, anticipoId, importe, '2026-11-05', 'regular', null, estado, 1);
        const [[p]] = await db.query('SELECT id FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY id DESC LIMIT 1', [anticipoId]);
        return p.id;
    };
    const totalPagos = async (anticipoId) => Number((await db.query('SELECT COUNT(*) AS n FROM anticipos_pagos WHERE anticipo_id = ?', [anticipoId]))[0][0].n);
    const existePago = async (id) => Number((await db.query('SELECT COUNT(*) AS n FROM anticipos_pagos WHERE id = ?', [id]))[0][0].n) === 1;
    const idDe = async (concepto) => {
        const [filas] = await db.query('SELECT id FROM anticipos WHERE concepto = ?', [concepto]);
        return filas[0]?.id;
    };

    beforeEach(async () => {
        await db.query("DELETE FROM anticipos_pagos WHERE anticipo_id IN (SELECT id FROM anticipos WHERE concepto LIKE 'zz-f27%')");
        await db.query("DELETE FROM anticipos WHERE concepto LIKE 'zz-f27%'");
    });

    test('pushAdvance: si falla la generación del plan al editar, el anticipo no cambia', async () => {
        await pushAdvance(undefined, 'zz-f27 edicion', 100, 10, '2026-11-03', null, null, 'activo', 1, 'mensual', 2);
        const id = await idDe('zz-f27 edicion');
        assert.equal(await totalPagos(id), 10);
        await assert.rejects(() => pushAdvance(id, 'zz-f27 edicion', 1000000, 1, '2026-11-03', null, null, 'activo', 1, 'mensual', 2), /1200 pagos/);
        const [[a]] = await db.query('SELECT importe_original, pago_sugerido FROM anticipos WHERE id = ?', [id]);
        assert.equal(Number(a.importe_original), 100);
        assert.equal(Number(a.pago_sugerido), 10);
        assert.equal(await totalPagos(id), 10);
    });

    test('pushAdvance: si falla la generación del plan al crear, no se crea el anticipo', async () => {
        await assert.rejects(() => pushAdvance(undefined, 'zz-f27 nuevo', 1000000, 1, '2026-11-03', null, null, 'activo', 1, 'mensual', 2), /1200 pagos/);
        assert.equal(await idDe('zz-f27 nuevo'), undefined);
    });

    test('handlePaymentDeletion con reparto: si no se puede completar el plan, el pago no se borra', async () => {
        const a = await crearAnticipo('zz-f27 reparto', 1000000, { sugerido: 1, periodicidad: 'mensual' });
        const p = await crearPago(a, 100);
        await assert.rejects(() => handlePaymentDeletion(p, true), /1200 pagos/);
        assert.equal(await existePago(p), true);
    });

    test('handlePaymentDeletion: un pago inexistente da 404 y repartir sin periodicidad da 400 sin borrar nada', async () => {
        await assert.rejects(() => handlePaymentDeletion(999999, false), { status: 404 });
        const a = await crearAnticipo('zz-f27 sin periodicidad', 500);
        const p = await crearPago(a, 100);
        await assert.rejects(() => handlePaymentDeletion(p, true), { status: 400 });
        assert.equal(await existePago(p), true);
    });

    test('sustituirPago crea el pago nuevo pendiente y borra el antiguo en una sola operación', async () => {
        const a = await crearAnticipo('zz-f27 sustituir', 1000);
        const viejo = await crearPago(a, 100);
        const r = await sustituirPago(viejo, { importe: 120, fecha: '2026-12-05', tipo: 'regular', descripcion: 'nuevo', cuenta_destino_id: 1 });
        assert.equal(r.anticipoId, a);
        assert.equal(await existePago(viejo), false);
        const [[nuevo]] = await db.query("SELECT importe, estado, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, descripcion FROM anticipos_pagos WHERE id = ?", [r.pagoNuevoId]);
        assert.equal(Number(nuevo.importe), 120);
        assert.equal(nuevo.estado, 'pendiente');
        assert.equal(nuevo.fecha, '2026-12-05');
        assert.equal(nuevo.descripcion, 'nuevo');
        assert.equal(await totalPagos(a), 1);
    });

    test('sustituirPago: si el pago nuevo no se puede crear, el antiguo se conserva', async () => {
        const a = await crearAnticipo('zz-f27 cuenta', 1000);
        const viejo = await crearPago(a, 100);
        await assert.rejects(() => sustituirPago(viejo, { importe: 120, fecha: '2026-12-05', cuenta_destino_id: 999999 }), { status: 400 });
        assert.equal(await existePago(viejo), true);
        assert.equal(await totalPagos(a), 1);
    });

    test('sustituirPago rechaza datos no válidos con 400 sin cambiar nada', async () => {
        const a = await crearAnticipo('zz-f27 datos', 1000);
        const viejo = await crearPago(a, 100);
        const invalidos = [
            { importe: 0, fecha: '2026-12-05', cuenta_destino_id: 1 },
            { importe: 50, fecha: '05/12/2026', cuenta_destino_id: 1 },
            { importe: 50, fecha: '2026-13-45', cuenta_destino_id: 1 },
            { importe: 50, fecha: '2026-12-05', tipo: 'otro', cuenta_destino_id: 1 },
            { importe: 50, fecha: '2026-12-05' }
        ];
        for (const datos of invalidos) {
            await assert.rejects(() => sustituirPago(viejo, datos), { status: 400 });
        }
        await assert.rejects(() => sustituirPago(999999, { importe: 50, fecha: '2026-12-05', cuenta_destino_id: 1 }), { status: 404 });
        assert.equal(await existePago(viejo), true);
        assert.equal(await totalPagos(a), 1);
    });

    test('deleteAdvances borra el anticipo y todos sus pagos', async () => {
        const a = await crearAnticipo('zz-f27 borrar anticipo', 500);
        await crearPago(a, 100);
        await crearPago(a, 100);
        assert.equal(await deleteAdvances([a]), 1);
        assert.equal(await idDe('zz-f27 borrar anticipo'), undefined);
        assert.equal(await totalPagos(a), 0);
    });

    test('pushPago sobre un pago inexistente da 404', async () => {
        const a = await crearAnticipo('zz-f27 pago inexistente', 500);
        await assert.rejects(() => pushPago(999999, a, 10, '2026-11-05', 'regular', null, 'pendiente', 1), { status: 404 });
    });

    test('pushAdvance y pushPago traducen una cuenta inexistente a un 400 con un mensaje claro', async () => {
        await assert.rejects(() => pushAdvance(undefined, 'zz-f27 cuenta mala', 100, 10, '2026-11-03', null, null, 'activo', 999999, null, 2), { status: 400, message: 'La cuenta indicada no existe' });
        assert.equal(await idDe('zz-f27 cuenta mala'), undefined);
        const a = await crearAnticipo('zz-f27 cuenta pago', 500);
        await assert.rejects(() => pushPago(undefined, a, 10, '2026-11-05', 'regular', null, 'pendiente', 999999), { status: 400, message: 'La cuenta indicada no existe' });
    });

    test('dos regeneraciones simultáneas del plan no duplican pagos (bloqueo del anticipo)', async () => {
        const a = await crearAnticipo('zz-f27 concurrente', 300, { sugerido: 100, periodicidad: 'mensual' });
        await Promise.all([recalculatePaymentPlan(a), recalculatePaymentPlan(a)]);
        assert.equal(await totalPagos(a), 3);
    });
});

describe('DC-98 (antes DC-40): editar un pago pagado concilia los pagos pendientes', () => {
    const crearConPlan = async (concepto) => {
        await pushAdvance(undefined, concepto, 1000, 100, '2026-11-03', null, null, 'activo', 1, 'mensual', 2);
        const [[a]] = await db.query('SELECT id FROM anticipos WHERE concepto = ?', [concepto]);
        const [pagos] = await db.query('SELECT id FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha', [a.id]);
        return { anticipo: a.id, primero: pagos[0].id };
    };
    const editar = (pagoId, anticipoId, importe, estado) => pushPago(pagoId, anticipoId, importe, '2026-11-03', 'regular', null, estado, 1);
    const sumaPendientes = async (id) => Number((await db.query("SELECT COALESCE(SUM(importe), 0) AS s FROM anticipos_pagos WHERE anticipo_id = ? AND estado = 'pendiente'", [id]))[0][0].s);
    const pendienteDe = async (id) => Number((await getAdvances()).find((a) => a.id === id).pendiente);

    beforeEach(async () => {
        await db.query("DELETE FROM anticipos_pagos WHERE anticipo_id IN (SELECT id FROM anticipos WHERE concepto LIKE 'zz-c40%')");
        await db.query("DELETE FROM anticipos WHERE concepto LIKE 'zz-c40%'");
    });

    test('pagado a pagado con otro importe reparte la diferencia entre los pendientes y se puede revertir', async () => {
        const { anticipo, primero } = await crearConPlan('zz-c40 pagado');
        await editar(primero, anticipo, 100, 'pagado');
        assert.equal(await pendienteDe(anticipo), 900);
        assert.equal(await sumaPendientes(anticipo), 900);
        await editar(primero, anticipo, 150, 'pagado');
        assert.equal(await pendienteDe(anticipo), 850);
        assert.equal(await sumaPendientes(anticipo), 850);
        await editar(primero, anticipo, 100, 'pagado');
        assert.equal(await pendienteDe(anticipo), 900);
        assert.equal(await sumaPendientes(anticipo), 900);
    });

    test('pasar un pendiente a pagado con otro importe también reparte la diferencia', async () => {
        const { anticipo, primero } = await crearConPlan('zz-c40 pasar a pagado');
        await editar(primero, anticipo, 150, 'pagado');
        assert.equal(await pendienteDe(anticipo), 850);
        assert.equal(await sumaPendientes(anticipo), 850);
    });

    test('si el plan no cuadraba, cambiar el importe de un pagado lo concilia; pasar a pagado sin cambiarlo, no', async () => {
        const { anticipo, primero } = await crearConPlan('zz-c40 descuadrado');
        await db.query('DELETE FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha DESC LIMIT 3', [anticipo]);
        await editar(primero, anticipo, 100, 'pagado');
        assert.equal(await pendienteDe(anticipo), 900);
        assert.equal(await sumaPendientes(anticipo), 600);
        await editar(primero, anticipo, 150, 'pagado');
        assert.equal(await pendienteDe(anticipo), 850);
        assert.equal(await sumaPendientes(anticipo), 850);
    });
});

describe('DC-14: un recibo no puede tener fechas de más de un año', () => {
    const crear = async (concepto, periodicidad, fechaInicial) => {
        await pushRecibo(undefined, concepto, periodicidad, 35, 'General', undefined, 2, 1, fechaInicial, 'auto');
        const [[fila]] = await db.query('SELECT id FROM recibos WHERE concepto = ?', [concepto]);
        return fila.id;
    };
    const fechasDe = async (reciboId) => (await db.query("SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha FROM fechas_cargo WHERE recibo_id = ? ORDER BY fecha", [reciboId]))[0];
    const fechaInicialDe = async (reciboId) => (await db.query("SELECT DATE_FORMAT(fecha_inicial, '%Y-%m-%d') AS fecha FROM recibos WHERE id = ?", [reciboId]))[0][0].fecha;
    const guardar = (id, concepto, periodicidad, cargo, fechaInicial, modo, permitirFueraDeAnio) => pushRecibo(id, concepto, periodicidad, 35, 'General', cargo, 2, 1, fechaInicial, modo, permitirFueraDeAnio);
    const cargoDe = (fecha, extra = {}) => ({ fecha, estado: 'pendiente', comentario: '', activo: 1, ...extra });

    test('un alta manual con fechas de dos años se rechaza y no crea nada', async () => {
        await assert.rejects(() => guardar(undefined, 'DC14 alta dos años', 'bimestral', [cargoDe('2026-11-07'), cargoDe('2027-01-07')], undefined, 'manual'), /deben ser del año 2026.*2027-01-07/);
        const [[recibos]] = await db.query('SELECT COUNT(*) AS total FROM recibos WHERE concepto = ?', ['DC14 alta dos años']);
        assert.equal(Number(recibos.total), 0);
    });

    test('un alta manual con todas las fechas del mismo año se admite', async () => {
        await guardar(undefined, 'DC14 alta un año', 'bimestral', [cargoDe('2026-11-07'), cargoDe('2026-12-07')], undefined, 'manual');
        const [[fila]] = await db.query('SELECT id FROM recibos WHERE concepto = ?', ['DC14 alta un año']);
        assert.deepEqual((await fechasDe(fila.id)).map((c) => c.fecha), ['2026-11-07', '2026-12-07']);
    });

    test('en la edición manual no se puede llevar un cargo a otro año, pero sí moverlo dentro del año', async () => {
        const id = await crear('DC14 mover cargo', 'trimestral', '2026-01-09');
        const cargos = await fechasDe(id);
        await assert.rejects(() => guardar(id, 'DC14 mover cargo', 'trimestral', [cargoDe('2027-01-09', { id: cargos[3].id })], undefined, 'manual'), /deben ser del año 2026.*2027-01-09/);
        assert.deepEqual((await fechasDe(id)).map((c) => c.fecha), ['2026-01-09', '2026-04-09', '2026-07-09', '2026-10-09']);

        await guardar(id, 'DC14 mover cargo', 'trimestral', [cargoDe('2026-12-09', { id: cargos[3].id })], undefined, 'manual');
        assert.deepEqual((await fechasDe(id)).map((c) => c.fecha), ['2026-01-09', '2026-04-09', '2026-07-09', '2026-12-09']);
    });

    test('la fecha inicial de un recibo existente no puede cambiar de año', async () => {
        const id = await crear('DC14 fecha inicial', 'anual', '2026-03-15');
        const [cargo] = await fechasDe(id);
        await assert.rejects(() => guardar(id, 'DC14 fecha inicial', 'anual', [cargoDe('2026-03-15', { id: cargo.id })], '2027-03-15', 'manual'), /deben ser del año 2026.*2027-03-15/);
        assert.equal(await fechaInicialDe(id), '2026-03-15');
    });

    test('en automático no se reescriben fechas pendientes fuera del año; dentro del año sí', async () => {
        const id = await crear('DC14 automatico', 'mensual', '2026-10-05');
        await assert.rejects(() => guardar(id, 'DC14 automatico', 'mensual', undefined, '2026-11-05', 'auto'), /deben ser del año 2026.*2027-01-05/);
        assert.deepEqual((await fechasDe(id)).map((c) => c.fecha), ['2026-10-05', '2026-11-05', '2026-12-05']);
        assert.equal(await fechaInicialDe(id), '2026-10-05');

        const resultado = await guardar(id, 'DC14 automatico', 'mensual', undefined, '2026-10-06', 'auto');
        assert.deepEqual(resultado, { fechasReescritas: 3, fechasConservadas: 0 });
        assert.deepEqual((await fechasDe(id)).map((c) => c.fecha), ['2026-10-06', '2026-11-06', '2026-12-06']);
    });

    test('un cargo sin fecha (solo comentario o estado) no se valida contra el año', async () => {
        const id = await crear('DC14 comentario', 'trimestral', '2026-01-09');
        const cargos = await fechasDe(id);
        await guardar(id, 'DC14 comentario', 'trimestral', [{ id: cargos[0].id, comentario: 'solo comentario', estado: 'pendiente', activo: 1 }], undefined, 'manual');
        const [[fila]] = await db.query('SELECT comentario FROM fechas_cargo WHERE id = ?', [cargos[0].id]);
        assert.equal(fila.comentario, 'solo comentario');
    });

    test('con permitirFueraDeAnio se admiten fechas de otro año en el alta y en la edición (DC-29)', async () => {
        await guardar(undefined, 'DC29 alta dos años', 'bimestral', [cargoDe('2026-11-07'), cargoDe('2027-01-07')], undefined, 'manual', true);
        const [[alta]] = await db.query('SELECT id FROM recibos WHERE concepto = ?', ['DC29 alta dos años']);
        assert.deepEqual((await fechasDe(alta.id)).map((c) => c.fecha), ['2026-11-07', '2027-01-07']);

        const id = await crear('DC29 mover cargo', 'trimestral', '2026-01-09');
        const cargos = await fechasDe(id);
        await guardar(id, 'DC29 mover cargo', 'trimestral', [cargoDe('2027-01-09', { id: cargos[3].id })], undefined, 'manual', true);
        assert.deepEqual((await fechasDe(id)).map((c) => c.fecha), ['2026-01-09', '2026-04-09', '2026-07-09', '2027-01-09']);
    });
});

describe('Migración 0003: un recibo por año', () => {
    let sqlMigracion;
    const alta = async (concepto, periodicidad, fechaInicial, fechas) => {
        const [r] = await db.execute('INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES (?, ?, ?, 1, 1, 2, ?)', [concepto, periodicidad, 20, fechaInicial]);
        for (const [fecha, estado] of fechas) {
            await db.execute("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, ?, ?, '')", [r.insertId, fecha, estado]);
        }
        return r.insertId;
    };
    const fechasDe = async (id) => (await db.query("SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha FROM fechas_cargo WHERE recibo_id = ? ORDER BY fecha", [id]))[0].map((f) => f.fecha);
    const recibos = async () => (await db.query("SELECT id, concepto, recibo_origen_id, DATE_FORMAT(fecha_inicial, '%Y-%m-%d') AS fecha_inicial FROM recibos ORDER BY id"))[0];

    before(async () => {
        sqlMigracion = await readFile(new URL('../src/db/migrations/0003_partir_recibos_por_anio.sql', import.meta.url), 'utf8');
    });

    beforeEach(async () => {
        await db.query('DELETE FROM fechas_cargo');
        await db.query('UPDATE recibos SET recibo_origen_id = NULL');
        await db.query('DELETE FROM recibos');
    });

    test('parte un recibo que cruza de año en un recibo por año, enlazados y con sus fechas', async () => {
        const x = await alta('X cruza año', 'trimestral', '2025-08-18', [['2025-08-18', 'cargado'], ['2025-11-18', 'pendiente'], ['2026-02-18', 'pendiente'], ['2026-05-18', 'pendiente']]);
        const unico = await alta('Y un año', 'anual', '2025-05-26', [['2025-05-26', 'pendiente']]);
        await db.query(sqlMigracion);

        const filas = await recibos();
        assert.equal(filas.length, 3);
        const parte = filas.find((r) => r.recibo_origen_id === x);
        assert.equal(parte.fecha_inicial, '2026-02-18');
        assert.deepEqual(await fechasDe(x), ['2025-08-18', '2025-11-18']);
        assert.deepEqual(await fechasDe(parte.id), ['2026-02-18', '2026-05-18']);
        assert.deepEqual(await fechasDe(unico), ['2025-05-26']);
        assert.equal(filas.find((r) => r.id === unico).recibo_origen_id, null);
        const [[pagado]] = await db.query("SELECT COUNT(*) AS total FROM fechas_cargo WHERE recibo_id = ? AND estado = 'cargado'", [x]);
        assert.equal(Number(pagado.total), 1);
    });

    test('en tres años cada trozo se enlaza con el anterior y la fecha inicial sigue la secuencia', async () => {
        const x = await alta('X tres años', 'trimestral', '2025-11-30', [['2025-11-30', 'pendiente'], ['2026-02-28', 'pendiente'], ['2027-02-28', 'pendiente']]);
        await db.query(sqlMigracion);

        const filas = await recibos();
        assert.equal(filas.length, 3);
        const de2026 = filas.find((r) => r.recibo_origen_id === x);
        const de2027 = filas.find((r) => r.recibo_origen_id === de2026.id);
        assert.equal(de2026.fecha_inicial, '2026-02-28');
        assert.equal(de2027.fecha_inicial, '2027-02-28');
        assert.deepEqual(await fechasDe(de2027.id), ['2027-02-28']);
    });

    test('una segunda ejecución no cambia nada', async () => {
        await alta('X cruza año', 'trimestral', '2025-08-18', [['2025-08-18', 'pendiente'], ['2026-02-18', 'pendiente']]);
        await db.query(sqlMigracion);
        const antes = await recibos();
        await db.query(sqlMigracion);
        assert.deepEqual(await recibos(), antes);
    });
});

describe('Procedimiento generar_recibos_anio (DC-17, DC-24, DC-25)', () => {
    const alta = async (concepto, periodicidad, fechaInicial, fechas, { replicar = 1, activo = 1 } = {}) => {
        const [r] = await db.execute('INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial, replicar, activo) VALUES (?, ?, ?, 1, 1, 2, ?, ?, ?)', [concepto, periodicidad, 35, fechaInicial, replicar, activo]);
        for (const [fecha, estado, importe] of fechas) {
            await db.execute("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario, importe) VALUES (?, ?, ?, '', ?)", [r.insertId, fecha, estado, importe ?? null]);
        }
        return r.insertId;
    };
    const llamar = async (simular, forzar, ahoraUtc) => {
        const [resultado] = await db.query('CALL generar_recibos_anio(?, ?, ?)', [simular, forzar, ahoraUtc]);
        return resultado[0];
    };
    const sucesor = async (id) => (await db.query("SELECT id, importe, periodicidad, DATE_FORMAT(fecha_inicial, '%Y-%m-%d') AS fecha_inicial FROM recibos WHERE recibo_origen_id = ?", [id]))[0][0];
    const fechasDe = async (id) => (await db.query("SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha FROM fechas_cargo WHERE recibo_id = ? ORDER BY fecha", [id]))[0].map((f) => f.fecha);
    const total = async () => Number((await db.query('SELECT COUNT(*) AS n FROM recibos'))[0][0].n);
    const DICIEMBRE = '2026-12-01 02:00:00'; // 03:00 en Madrid (UTC+1)

    beforeEach(async () => {
        await db.query('DELETE FROM fechas_cargo');
        await db.query('UPDATE recibos SET recibo_origen_id = NULL');
        await db.query('DELETE FROM recibos');
        await db.query('DELETE FROM mantenimiento_logs');
        await db.query("UPDATE ajustes_sistema SET valor = '1' WHERE clave = 'crear_recibos_automaticamente'");
        await db.query("UPDATE ajustes_sistema SET valor = 'Europe/Madrid' WHERE clave = 'zona_horaria'");
    });

    const trimestral = () => alta('A trimestral', 'trimestral', '2026-01-09', [['2026-01-09', 'cargado', 35], ['2026-04-25', 'cargado', 37.5], ['2026-07-09', 'pendiente', null], ['2026-10-09', 'pendiente', null]]);

    test('antes del 1 de diciembre no crea el año siguiente', async () => {
        await trimestral();
        assert.equal((await llamar(0, 0, '2026-11-30 02:00:00')).length, 0);
        assert.equal(await total(), 1);
    });

    test('el evento solo actúa a las 03:00 de la zona horaria; la ejecución manual no tiene esa restricción', async () => {
        await trimestral();
        const fuera = await llamar(0, 0, '2026-12-01 10:00:00');
        assert.match(fuera[0].aviso, /hora programada/);
        assert.equal(await total(), 1);
        assert.equal((await llamar(0, 1, '2026-12-01 10:00:00')).length, 1);
    });

    test('desde el 1 de diciembre crea el año siguiente: importe y día del último pago, y estado; ni los inactivos ni replicar = 0 se copian', async () => {
        const a = await trimestral();
        const b = await alta('B mensual inactivo', 'mensual', '2026-10-05', [['2026-10-05', 'pendiente', null], ['2026-11-05', 'pendiente', null], ['2026-12-05', 'pendiente', null]], { activo: 0 });
        const c = await alta('C anual', 'anual', '2026-03-15', [['2026-03-15', 'pendiente', null]]);
        const d = await alta('D sin replicar', 'anual', '2026-03-15', [['2026-03-15', 'pendiente', null]], { replicar: 0 });
        const f = await alta('E fin de mes', 'mensual', '2026-01-31', [['2026-01-31', 'pendiente', null]]);

        assert.equal((await llamar(0, 0, DICIEMBRE)).length, 3);

        const a2 = await sucesor(a);
        assert.equal(a2.importe, '37.50');
        assert.equal(a2.fecha_inicial, '2027-01-25');
        assert.deepEqual(await fechasDe(a2.id), ['2027-01-25', '2027-04-25', '2027-07-25', '2027-10-25']);
        const [[pendientes]] = await db.query("SELECT COUNT(*) AS n FROM fechas_cargo WHERE recibo_id = ? AND estado = 'pendiente' AND importe IS NULL", [a2.id]);
        assert.equal(Number(pendientes.n), 4);

        assert.equal(await sucesor(b), undefined, 'DC-102');
        assert.equal((await db.query('SELECT activo FROM recibos WHERE id = ?', [a2.id]))[0][0].activo, 1);

        assert.deepEqual(await fechasDe((await sucesor(c)).id), ['2027-03-15']);
        assert.equal(await sucesor(d), undefined);
        assert.deepEqual(await fechasDe((await sucesor(f)).id), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30', '2027-07-31', '2027-08-31', '2027-09-30', '2027-10-31', '2027-11-30', '2027-12-31']);
    });

    test('el importe es el del último pago mayor que 0 o, si no hay ninguno, el del recibo (F-88, DC-103)', async () => {
        const [C, P, R] = ['cargado', 'pendiente', 'rechazado'];
        const casos = [];
        // El recibo vale 35; cada cargo es [estado, importe]
        for (const [nombre, cargos, esperado] of [
            ['último pago a 0', [[C, 40], [C, 45], [C, 50], [C, 0]], '50.00'],
            ['varios seguidos a 0', [[C, 40], [C, 0], [C, 0]], '40.00'],
            ['todos los pagos a 0', [[C, 0], [C, 0]], '35.00'],
            ['ninguno pagado', [[P, null], [P, 60]], '35.00'],
            ['un céntimo sí cuenta', [[C, 40], [C, 0.01]], '0.01'],
            ['pago sin importe propio', [[C, 40], [C, null]], '35.00'],
            ['rechazado después de pagar', [[C, 45], [R, 60]], '45.00'],
            ['solo rechazados', [[R, 60]], '35.00'],
            ['el precio sube', [[C, 40], [C, 45], [C, 50], [C, 55]], '55.00'],
            ['pendiente después de un pago a 0', [[C, 40], [C, 0], [P, 70]], '40.00']
        ]) casos.push([nombre, esperado, await alta(nombre.slice(0, 30), 'trimestral', '2026-01-10', cargos.map(([estado, importe], i) => [`2026-${['01', '04', '07', '10'][i]}-10`, estado, importe]))]);

        await llamar(0, 0, DICIEMBRE);
        for (const [nombre, esperado, id] of casos) assert.equal((await sucesor(id)).importe, esperado, nombre);
        // El día sigue saliendo del último pago, aunque sea de 0 (DC-24)
        const dia = await alta('día del pago a 0', 'trimestral', '2026-01-10', [['2026-01-10', C, 40], ['2026-04-25', C, 0]]);
        await llamar(0, 0, DICIEMBRE);
        assert.deepEqual([(await sucesor(dia)).importe, (await sucesor(dia)).fecha_inicial], ['40.00', '2027-01-25']);
    });

    test('un servicio contratado antes mantiene su cadencia: el gas del 13 de agosto da febrero, mayo, agosto y noviembre', async () => {
        const g = await alta('G gas', 'trimestral', '2025-08-13', [['2025-08-13', 'pendiente', null], ['2025-11-13', 'pendiente', null]]);
        assert.equal((await llamar(0, 0, '2025-12-01 02:00:00')).length, 1);
        const g26 = await sucesor(g);
        assert.equal(g26.fecha_inicial, '2026-02-13');
        assert.deepEqual(await fechasDe(g26.id), ['2026-02-13', '2026-05-13', '2026-08-13', '2026-11-13']);

        assert.equal((await llamar(0, 0, DICIEMBRE)).length, 1);
        const g27 = await sucesor(g26.id);
        assert.deepEqual(await fechasDe(g27.id), ['2027-02-13', '2027-05-13', '2027-08-13', '2027-11-13']);
    });

    test('es repetible: una segunda ejecución no crea nada', async () => {
        await trimestral();
        assert.equal((await llamar(0, 0, DICIEMBRE)).length, 1);
        const antes = await total();
        assert.equal((await llamar(0, 0, DICIEMBRE)).length, 0);
        assert.equal(await total(), antes);
    });

    test('con el interruptor desactivado no crea nada, salvo en la ejecución manual', async () => {
        await trimestral();
        await db.query("UPDATE ajustes_sistema SET valor = '0' WHERE clave = 'crear_recibos_automaticamente'");
        const filas = await llamar(0, 0, DICIEMBRE);
        assert.match(filas[0].aviso, /desactivada/);
        assert.equal(await total(), 1);
        assert.equal((await llamar(0, 1, DICIEMBRE)).length, 1);
        assert.equal(await total(), 2);
    });

    test('la vista previa no escribe nada y muestra primera y última fecha', async () => {
        const a = await trimestral();
        const filas = await llamar(1, 1, DICIEMBRE);
        assert.equal(filas.length, 1);
        assert.equal(filas[0].origen_id, a);
        assert.equal(filas[0].anio_nuevo, 2027);
        assert.equal(filas[0].fechas, 4);
        assert.equal(filas[0].primera, '2027-01-25');
        assert.equal(filas[0].ultima, '2027-10-25');
        assert.equal(filas[0].aviso, null);
        assert.equal(await total(), 1);
    });

    test('la vista previa avisa si el mes del último pago no encaja con la cadencia', async () => {
        await alta('H desfase', 'trimestral', '2026-01-09', [['2026-01-09', 'pendiente', null], ['2026-02-20', 'cargado', 30]]);
        const filas = await llamar(1, 1, DICIEMBRE);
        assert.equal(filas[0].primera, '2027-01-20');
        assert.match(filas[0].aviso, /cadencia/);
    });

    test('se pone al día año a año sin pasar del año en curso', async () => {
        const f = await alta('F anual antiguo', 'anual', '2024-05-10', [['2024-05-10', 'pendiente', null]]);
        assert.equal((await llamar(0, 0, '2026-06-15 01:00:00')).length, 2); // 03:00 en Madrid (UTC+2)
        const f1 = await sucesor(f);
        const f2 = await sucesor(f1.id);
        assert.equal(f1.fecha_inicial, '2025-05-10');
        assert.equal(f2.fecha_inicial, '2026-05-10');
        assert.equal(await sucesor(f2.id), undefined);
        assert.equal(await total(), 3);
    });

    test('"hoy" se calcula en la zona horaria de los ajustes', async () => {
        await alta('Z mensual', 'mensual', '2026-01-10', [['2026-01-10', 'pendiente', null]]);
        // 22:30 UTC del 30 de noviembre: en Madrid todavía es 30 de noviembre
        assert.equal((await llamar(0, 1, '2026-11-30 22:30:00')).length, 0);
        // En Auckland (UTC+13) ya es 1 de diciembre
        await db.query("UPDATE ajustes_sistema SET valor = 'Pacific/Auckland' WHERE clave = 'zona_horaria'");
        assert.equal((await llamar(0, 1, '2026-11-30 22:30:00')).length, 1);
    });

    test('anota en mantenimiento_logs la ejecución que crea recibos', async () => {
        await trimestral();
        await llamar(0, 0, DICIEMBRE);
        const [filas] = await db.query("SELECT detalles FROM mantenimiento_logs WHERE operacion = 'Generar recibos del anio'");
        assert.equal(filas.length, 1);
        assert.match(filas[0].detalles, /^1 recibos y 4 fechas creados hasta 2027/);
    });

    test('el evento existe, está activado y se lanza cada hora', async () => {
        const [[evento]] = await db.query("SELECT STATUS AS estado, INTERVAL_VALUE AS valor, INTERVAL_FIELD AS campo FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? AND EVENT_NAME = 'generar_recibos_anio_evento'", [dbName]);
        assert.equal(evento.estado, 'ENABLED');
        assert.equal(Number(evento.valor), 1);
        assert.equal(evento.campo, 'HOUR');
    });
});

describe('Ajustes del sistema y zona horaria (DC-25)', () => {
    let aj;
    let tiempo;
    let util;

    before(async () => {
        aj = await import('../src/db/db_ajustes.mjs');
        tiempo = await import('../src/utils/tiempo.mjs');
        util = await import('../src/db/db_utils.mjs');
    });

    beforeEach(async () => {
        await db.query('DELETE FROM fechas_cargo');
        await db.query('UPDATE recibos SET recibo_origen_id = NULL');
        await db.query('DELETE FROM recibos');
        await db.query("UPDATE ajustes_sistema SET valor = 'Europe/Madrid' WHERE clave = 'zona_horaria'");
        await db.query("UPDATE ajustes_sistema SET valor = '1' WHERE clave = 'crear_recibos_automaticamente'");
        aj.reiniciarCacheAjustes();
    });

    test('hoyIsoEnZonaDe calcula el día en la zona indicada, con el cambio de hora incluido', () => {
        const instante = new Date('2026-11-30T22:30:00Z');
        assert.equal(tiempo.hoyIsoEnZonaDe('Europe/Madrid', instante), '2026-11-30');
        assert.equal(tiempo.hoyIsoEnZonaDe('Pacific/Auckland', instante), '2026-12-01');
        assert.equal(tiempo.hoyIsoEnZonaDe('Europe/Madrid', new Date('2026-06-30T22:30:00Z')), '2026-07-01'); // horario de verano (UTC+2)
        assert.equal(tiempo.hoyIsoEnZonaDe('Europe/Madrid', new Date('2026-12-31T22:30:00Z')), '2026-12-31'); // horario de invierno (UTC+1)
        assert.ok(tiempo.esZonaValida('Europe/Madrid'));
        assert.ok(!tiempo.esZonaValida('No/Existe'));
        assert.ok(!tiempo.esZonaValida(''));
    });

    test('la zona horaria por defecto es Europe/Madrid y el cambio persiste y afecta a "hoy"', async () => {
        assert.equal(await aj.getZonaHoraria(), 'Europe/Madrid');
        await aj.setZonaHoraria('Pacific/Auckland');
        assert.equal(await aj.getZonaHoraria(), 'Pacific/Auckland');
        const [[fila]] = await db.query("SELECT valor FROM ajustes_sistema WHERE clave = 'zona_horaria'");
        assert.equal(fila.valor, 'Pacific/Auckland');
        const hoy = await aj.hoyEnZona(new Date('2026-11-30T22:30:00Z'));
        assert.equal(hoy.getFullYear() + '-' + (hoy.getMonth() + 1) + '-' + hoy.getDate(), '2026-12-1');
    });

    test('una zona inválida se rechaza y no cambia el ajuste', async () => {
        await assert.rejects(() => aj.setZonaHoraria('No/Existe'), { status: 400 });
        await assert.rejects(() => aj.setZonaHoraria(''), { status: 400 });
        assert.equal(await aj.getZonaHoraria(), 'Europe/Madrid');
    });

    test('el interruptor de creación automática se lee y se guarda', async () => {
        assert.equal(await aj.getCrearRecibosAutomaticamente(), true);
        await aj.setCrearRecibosAutomaticamente(false);
        const [[fila]] = await db.query("SELECT valor FROM ajustes_sistema WHERE clave = 'crear_recibos_automaticamente'");
        assert.equal(fila.valor, '0');
        assert.equal(await aj.getCrearRecibosAutomaticamente(), false);
    });

    test('generarRecibosAnio(true) devuelve la vista previa sin escribir nada', async () => {
        const [r] = await db.execute("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES ('Antiguo', 'anual', 10, 1, 1, 2, '2020-03-01')");
        await db.execute("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, '2020-03-01', 'pendiente', '')", [r.insertId]);
        const filas = await util.generarRecibosAnio(true);
        assert.ok(filas.some((f) => f.origen_id === r.insertId && f.anio_nuevo === 2021));
        const [[total]] = await db.query('SELECT COUNT(*) AS n FROM recibos');
        assert.equal(Number(total.n), 1);
    });

    test('con forzar se borra un cargo pagado de un mes cerrado; sin forzar, no', async () => {
        const [r] = await db.execute("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES ('Forzar', 'mensual', 10, 1, 1, 2, '2026-01-05')");
        await db.execute("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, '2026-01-05', 'cargado', ''), (?, '2026-02-05', 'pendiente', '')", [r.insertId, r.insertId]);
        const hoy = new Date(2026, 5, 15);
        await assert.rejects(() => util.deleteRecibo(r.insertId, '2026-01-05', 'mensual', hoy), { status: 409 });
        assert.equal(await util.deleteRecibo(r.insertId, '2026-01-05', 'mensual', hoy, true), true);
        const [[restantes]] = await db.query('SELECT COUNT(*) AS n FROM fechas_cargo WHERE recibo_id = ?', [r.insertId]);
        assert.equal(Number(restantes.n), 1);
    });

    test('las conexiones de la aplicación trabajan en UTC', async () => {
        const { getConnection } = await import('../src/db/db_connection.mjs');
        const conexion = await getConnection();
        try {
            const [[fila]] = await conexion.query('SELECT @@session.time_zone AS zona');
            assert.equal(fila.zona, '+00:00');
        } finally {
            conexion.release();
        }
    });
});

describe('F-13 y DC-05: fechas DATE como texto en el pool de la aplicación', () => {
    test('una columna DATE llega como texto YYYY-MM-DD y un TIMESTAMP sigue siendo Date', async () => {
        const { getConnection } = await import('../src/db/db_connection.mjs');
        const [alta] = await db.execute('INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES (?, ?, ?, 1, 1, 2, ?)', ['zz-F13 fecha', 'anual', 10, '2026-03-31']);
        await db.execute("INSERT INTO mantenimiento_logs (operacion) VALUES ('zz-F13')");
        const cx = await getConnection();
        try {
            const [[recibo]] = await cx.query('SELECT fecha_inicial FROM recibos WHERE id = ?', [alta.insertId]);
            assert.equal(typeof recibo.fecha_inicial, 'string');
            assert.equal(recibo.fecha_inicial, '2026-03-31');
            const [[registro]] = await cx.query("SELECT fecha FROM mantenimiento_logs WHERE operacion = 'zz-F13'");
            assert.ok(registro.fecha instanceof Date);
        } finally {
            cx.release();
            await db.execute('DELETE FROM recibos WHERE id = ?', [alta.insertId]);
            await db.execute("DELETE FROM mantenimiento_logs WHERE operacion = 'zz-F13'");
        }
    });
});
