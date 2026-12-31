// O-10: verificaciones pendientes de U-13 y del borrado con cargos pagados.
// ========================================================================
// 1) U-13: ejecución real de `generarRecibosAnio(false)`, con alta del sucesor y rastro en
//    `mantenimiento_logs`.
// 2) U-13: bloqueo concurrente real: con `GET_LOCK('timon_generar_recibos')` tomado por otra
//    conexión, la llamada devuelve el aviso y no escribe nada.
// 3) Borrado de un recibo completo con cargos pagados: 409 sin permiso de sesión y borrado con
//    `forzar` (opción de administrador, DC-21).
// 4) DC-102 (F-90, F-95): qué recibos se copian y qué pasa si uno cambia durante la ejecución.
//
// Usa una base propia `conta_hogar_o10_test` (sufijo `_test` comprobado) y las funciones reales de
// `backend/src/db`. Si el usuario de pruebas no puede crear la base, la prueba falla con el error
// real: no se omite, porque una omisión no es evidencia.
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import { abrirBaseConservada } from '../../scripts/basePruebas.mjs';

let basePruebas;
let db;
let cerrarPool;
let deleteRecibo, generarRecibosAnio;

/** Id del recibo por concepto (`pushRecibo` no devuelve el id del alta). */
async function idDelRecibo(concepto) {
    const [filas] = await db.query('SELECT id FROM recibos WHERE concepto = ? ORDER BY id ASC', [concepto]);

    assert.ok(filas.length >= 1, `debe existir un recibo «${concepto}»`);

    return filas[0].id;
}

/** Número de recibos con ese concepto (el origen y sus sucesores anuales). */
async function contarRecibos(concepto) {
    const [[fila]] = await db.query('SELECT COUNT(*) AS n FROM recibos WHERE concepto = ?', [concepto]);

    return Number(fila.n);
}

/** Número de ejecuciones anotadas en el log de mantenimiento. */
async function contarLogs() {
    const [[fila]] = await db.query("SELECT COUNT(*) AS n FROM mantenimiento_logs WHERE operacion = 'Generar recibos del anio'");

    return Number(fila.n);
}

before(async () => {
    basePruebas = await abrirBaseConservada({ sufijo: 'o10' });
    db = basePruebas.db;

    await db.query(`INSERT INTO users (id, username, email, password, rol) VALUES (1, 'o10_admin', 'o10_admin@example.test', 'x', 'admin')`);
    await db.query(`INSERT INTO cuentas (id, nombre, tipo, iban, propietario_id) VALUES (1, 'Cuenta O-10', 'corriente', 'ES0000000000000000000110', 1)`);
    await db.query(`INSERT INTO categorias (id, nombre, descripcion, propietario_id) VALUES (1, 'General', NULL, 1)`);

    Object.assign(process.env, basePruebas.entorno);

    ({ closePool: cerrarPool } = await import('../src/db/db_connection.mjs'));
    ({ deleteRecibo, generarRecibosAnio } = await import('../src/db/db_utils.mjs'));
});

after(async () => {
    if (cerrarPool) await cerrarPool();
    if (basePruebas) await basePruebas.cerrar();
});

describe('O-10 / U-13: ejecución real del proceso anual', () => {
    test('generarRecibosAnio(false) crea el sucesor y deja rastro en mantenimiento_logs', async () => {
        const concepto = 'zz-O10 ejecucion real';
        const [alta] = await db.query("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES (?, 'anual', 10, 1, 1, 1, '2020-03-01')", [concepto]);
        const reciboId = alta.insertId;
        await db.execute("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, '2020-03-01', 'pendiente', '')", [reciboId]);

        const antesLogs = await contarLogs();
        const filas = await generarRecibosAnio(false);

        assert.ok(Array.isArray(filas), 'debe devolver las filas del procedimiento');
        assert.ok(filas.some((fila) => fila.origen_id === reciboId && Number(fila.anio_nuevo) > 2020), 'debe crear al menos un sucesor del recibo');
        assert.ok((await contarRecibos(concepto)) >= 2, 'el origen y su sucesor deben existir');

        const despuesLogs = await contarLogs();
        assert.ok(despuesLogs > antesLogs, 'la ejecución real debe dejar rastro en mantenimiento_logs');

        const [[ultimo]] = await db.query("SELECT operacion, detalles FROM mantenimiento_logs WHERE operacion = 'Generar recibos del anio' ORDER BY id DESC LIMIT 1");
        assert.equal(ultimo.operacion, 'Generar recibos del anio');
        assert.match(ultimo.detalles, /\d+ recibos y \d+ fechas creados/);
    });

    test('con el bloqueo ocupado por otra conexión avisa, no escribe y no lanza', async () => {
        await db.query("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES ('zz-O10 bloqueo', 'anual', 10, 1, 1, 1, '2020-04-01')");
        const reciboId = await idDelRecibo('zz-O10 bloqueo');
        await db.execute("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, '2020-04-01', 'pendiente', '')", [reciboId]);

        const [[lock]] = await db.query("SELECT GET_LOCK('timon_generar_recibos', 5) AS tomado");
        assert.equal(Number(lock.tomado), 1, 'la conexión de la prueba debe tomar el bloqueo');

        try {
            const filas = await generarRecibosAnio(false);

            assert.equal(filas.length, 1, 'solo debe devolver el aviso');
            assert.equal(filas[0].aviso, 'Hay otra ejecucion en curso');
            assert.equal(await contarRecibos('zz-O10 bloqueo'), 1, 'no debe crear ningún sucesor');
        } finally {
            await db.query("SELECT RELEASE_LOCK('timon_generar_recibos')");
        }
    });
});

describe('O-10: borrado de un recibo completo con cargos pagados', () => {
    test('sin la opción de administrador responde 409 y con forzar lo borra', async () => {
        const concepto = 'zz-O10 cargos pagados';
        const [alta] = await db.query("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES (?, 'mensual', 10, 1, 1, 1, '2026-01-05')", [concepto]);
        const reciboId = alta.insertId;
        await db.execute("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, '2026-01-05', 'cargado', ''), (?, '2026-02-05', 'pendiente', '')", [reciboId, reciboId]);

        const hoy = new Date(2026, 5, 15);

        await assert.rejects(() => deleteRecibo(reciboId, null, 'mensual', hoy), (error) => {
            assert.equal(error.status, 409);
            assert.equal(error.message, 'No se puede borrar un recibo con cargos pagados. Para quitar solo lo que quedó sin pagar, desactívalo y usa «Limpiar cargos sin pagar» en «Inactivos». Para borrarlo entero, pide a un administrador que lo haga.');

            return true;
        });

        assert.equal(await contarRecibos(concepto), 1, 'el recibo debe seguir existiendo tras el 409');

        assert.equal(await deleteRecibo(reciboId, null, 'mensual', hoy, true), true);
        assert.equal(await contarRecibos(concepto), 0, 'con forzar debe borrarse el recibo completo');
    });
});

describe('La generación anual y los recibos inactivos (F-90, F-95, DC-102)', () => {
    const DICIEMBRE = '2026-12-15 12:00:00'; // Fecha fija: el límite es 2027 sea cual sea el día real
    const [PAGADO, PENDIENTE] = ['cargado', 'pendiente'];
    const generar = async (simular = 0, conexion = db, ahora = DICIEMBRE) => (await conexion.query('CALL generar_recibos_anio(?, 1, ?)', [simular, ahora]))[0][0];
    /** Recibo trimestral con cargos de esos estados en enero, abril, julio y octubre. */
    const alta = async (estados, { anio = 2026, replicar = 1, activo = 1 } = {}) => {
        const [r] = await db.query("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial, replicar, activo) VALUES ('dc102', 'trimestral', 50, 1, 1, 1, ?, ?, ?)", [`${anio}-01-10`, replicar, activo]);
        for (const [i, estado] of estados.entries()) await db.query("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, ?, ?, '')", [r.insertId, `${anio}-${['01', '04', '07', '10'][i]}-10`, estado]);
        return r.insertId;
    };
    /** Copias en cadena: `['2027 activo 4']`, con su número de cargos. */
    const copias = async (id) => {
        const lista = [];
        for (let actual = id; ; ) {
            const [[hijo]] = await db.query('SELECT id, YEAR(fecha_inicial) AS anio, activo, (SELECT COUNT(*) FROM fechas_cargo f WHERE f.recibo_id = recibos.id) AS cargos FROM recibos WHERE recibo_origen_id = ?', [actual]);
            if (!hijo) return lista;
            lista.push(`${hijo.anio} ${hijo.activo ? 'activo' : 'inactivo'} ${hijo.cargos}`);
            actual = hijo.id;
        }
    };

    beforeEach(async () => {
        for (const sql of ['DELETE FROM fechas_cargo', 'UPDATE recibos SET recibo_origen_id = NULL', 'DELETE FROM recibos', 'DELETE FROM mantenimiento_logs']) await db.query(sql);
    });

    test('se copia si está activo, aunque no tenga cargos, y la copia nace activa', async () => {
        const casos = [];
        for (const [nombre, estados, opciones, esperado] of [
            ['inactivo', [PAGADO, PENDIENTE], { activo: 0 }, []],
            ['inactivo con todo pagado', [PAGADO, PAGADO], { activo: 0 }, []],
            ['inactivo sin cargos', [], { activo: 0 }, []],
            ['activo', [PAGADO, PENDIENTE], {}, ['2027 activo 4']],
            ['sin cargos', [], {}, ['2027 activo 4']],
            ['activo que no se replica', [PENDIENTE], { replicar: 0 }, []]
        ]) casos.push({ nombre, esperado, id: await alta(estados, opciones) });
        const esperados = casos.filter((c) => c.esperado.length).map((c) => c.id);

        assert.deepEqual((await generar(1)).map((f) => f.origen_id), esperados, 'vista previa');
        assert.deepEqual((await generar()).map((f) => f.origen_id), esperados);
        for (const { nombre, esperado, id } of casos) assert.deepEqual(await copias(id), esperado, nombre);
        assert.equal((await generar()).length, 0, 'una segunda ejecución no crea nada');
    });

    test('los años que faltan se crean si está activo y no si está inactivo', async () => {
        const [activo, inactivo] = [await alta([PAGADO], { anio: 2024 }), await alta([PAGADO], { anio: 2024, activo: 0 })];
        await generar();
        assert.deepEqual([await copias(activo), await copias(inactivo)], [['2025 activo 4', '2026 activo 4', '2027 activo 4'], []]);
    });

    test('si un candidato cambia durante la ejecución, manda lo último confirmado y los demás se copian igual', async () => {
        const abrir = async () => (await import('mysql2/promise')).default.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE });
        const [tapon, otra, evento] = [await abrir(), await abrir(), await abrir()];
        /** Espera a que el procedimiento esté parado en un bloqueo. */
        const parado = async () => {
            for (let i = 0; i < 200; i++) {
                const [[{ n }]] = await db.query("SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST WHERE DB = DATABASE() AND ID = ? AND COMMAND = 'Query' AND TIME_MS > 100", [evento.threadId]);
                if (Number(n)) return true;
                await new Promise((resolver) => setTimeout(resolver, 50));
            }
            return false;
        };

        try {
            for (const [nombre, cambios, copiado] of [
                ['limpiarlo', ['UPDATE recibos SET replicar = 0 WHERE id = ?'], 0],
                ['desactivarlo', ['UPDATE recibos SET activo = 0 WHERE id = ?'], 0],
                ['cambiarle el importe', ['UPDATE recibos SET importe = 51 WHERE id = ?'], 1],
                ['borrarlo', ['DELETE FROM fechas_cargo WHERE recibo_id = ?', 'DELETE FROM recibos WHERE id = ?'], 0]
            ]) for (const momento of ['antes de llegar a él', 'mientras espera su bloqueo']) {
                const etiqueta = nombre + ', ' + momento;
                await db.query('UPDATE recibos SET replicar = 0');
                const [primero, objetivo, resto] = [await alta([PENDIENTE]), await alta([PAGADO, PENDIENTE]), await alta([PENDIENTE])];

                await tapon.beginTransaction();
                await tapon.query('SELECT id FROM recibos WHERE id = ? FOR UPDATE', [primero]);
                const ejecucion = generar(0, evento);
                assert.ok(await parado(), etiqueta + ': espera al primero, con los candidatos ya elegidos');

                await otra.beginTransaction();
                await otra.query('SELECT id FROM recibos WHERE id = ? FOR UPDATE', [objetivo]);
                for (const sql of cambios) await otra.query(sql, [objetivo]);
                if (momento.startsWith('antes')) {
                    await otra.commit();
                    await tapon.commit();
                } else {
                    await tapon.commit();
                    await new Promise((resolver) => setTimeout(resolver, 300));
                    assert.ok(await parado(), etiqueta);
                    await otra.commit();
                }
                await ejecucion;

                assert.deepEqual([(await copias(primero)).length, (await copias(objetivo)).length, (await copias(resto)).length], [1, copiado, 1], etiqueta);
                const [[log]] = await db.query('SELECT detalles FROM mantenimiento_logs ORDER BY id DESC LIMIT 1');
                assert.match(log.detalles, new RegExp(`^${2 + copiado} recibos y \\d+ fechas creados hasta 2027$`), etiqueta);
            }
        } finally {
            for (const c of [tapon, otra, evento]) {
                await c.rollback().catch(() => {});
                await c.end().catch(() => {});
            }
        }
    });
});
