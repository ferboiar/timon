/**
 * Utilidades para la gestión de ahorros en la base de datos
 *
 * Este módulo proporciona funciones para interactuar con las tablas 'ahorros' y 'ahorros_movimientos'.
 * Incluye operaciones como obtener todos los ahorros, gestionar sus movimientos asociados,
 * crear o actualizar objetivos de ahorro, eliminar ahorros, y obtener las periodicidades disponibles.
 * Permite un seguimiento detallado del progreso de ahorro con registros de depósitos y retiros.
 *
 * @module db_utilsSav
 */

import { getConnection } from './db_connection.mjs';
import { ErrorDeNegocio } from '../utils/errorDeNegocio.mjs';
import { esErrorDeReferencia } from '../utils/catalogoErrores.mjs';
import { MENSAJE_SALDO_DESBORDADO, normalizarConceptoAhorro, validarAhorro, validarMovimientoAhorro, validarPeriodicidad } from '../utils/validacionAhorros.mjs';

/**
 * Bloquea la fila del ahorro hasta el final de la transacción (SELECT … FOR UPDATE, DC-39) y devuelve true si existe.
 * Las operaciones que modifican un movimiento empiezan por aquí: se bloquea primero el padre y después se lee el hijo,
 * en ese orden, para que dos transacciones no puedan bloquearse mutuamente (S-26).
 */
async function bloquearAhorro(connection, ahorroId) {
    const [filas] = await connection.execute('SELECT id FROM ahorros WHERE id = ? FOR UPDATE', [ahorroId]);
    return filas.length > 0;
}

async function getSavings() {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.execute('SELECT * FROM ahorros ORDER BY concepto ASC');
        return rows;
    } catch (error) {
        console.error('Error al obtener los ahorros:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

/**
 * Ejecuta `fn` dentro de una transacción sobre una conexión ya abierta, conservando las trazas DC-09
 * y el manejo de reversión propios de este módulo. `fn` debe devolver el `ahorroId` para la traza de confirmación.
 */
async function ejecutarTransaccion(connection, operacion, fn) {
    let enTransaccion = false;
    try {
        await connection.beginTransaction();
        enTransaccion = true;
        const ahorroId = await fn();
        await connection.commit();
        enTransaccion = false;
        console.log(`${operacion} - Transacción confirmada para el ahorro ${ahorroId}`);
    } catch (error) {
        if (enTransaccion) {
            try {
                await connection.rollback();
                console.log(`${operacion} - Transacción revertida: no se ha guardado ningún cambio`);
            } catch (rollbackError) {
                console.error(`${operacion} - Error al revertir la transacción:`, rollbackError);
            }
        }
        throw error;
    }
}

/**
 * Resuelve el ahorro dueño de un movimiento, valida opcionalmente `ahorroEsperado` (S-26), bloquea el
 * ahorro padre y relee el movimiento `FOR UPDATE` acotado a ese ahorro (DC-39).
 */
async function bloquearMovimientoYPadre(connection, id, ahorroEsperado = null) {
    // Primera lectura: a qué ahorro pertenece el movimiento
    const [duenio] = await connection.execute('SELECT ahorro_id FROM ahorros_movimientos WHERE id = ?', [id]);
    if (duenio.length === 0) {
        throw new ErrorDeNegocio('Movimiento no encontrado', 404);
    }
    const ahorroId = duenio[0].ahorro_id;

    // S-26: si la petición indica un ahorro, tiene que ser el del movimiento. La comprobación no depende solo
    // del chequeo de la ruta (S-18): la capa de base de datos no actúa sobre un ahorro distinto.
    if (ahorroEsperado !== null && ahorroEsperado !== '' && Number(ahorroEsperado) !== Number(ahorroId)) {
        console.log(`pushMovimiento - Rechazado: el movimiento ${id} pertenece al ahorro ${ahorroId}, no al ${ahorroEsperado}`);
        throw new ErrorDeNegocio('El movimiento no pertenece al ahorro indicado.', 400, 'PADRE_INCORRECTO');
    }

    // DC-39: se bloquea primero el ahorro y después se lee el movimiento acotado a él, que puede haber cambiado
    // mientras se esperaba el bloqueo
    if (!(await bloquearAhorro(connection, ahorroId))) {
        throw new ErrorDeNegocio(`Ahorro con ID ${ahorroId} no encontrado`, 404);
    }
    const [movimiento] = await connection.execute('SELECT importe FROM ahorros_movimientos WHERE id = ? AND ahorro_id = ? FOR UPDATE', [id, ahorroId]);
    if (movimiento.length === 0) {
        throw new ErrorDeNegocio('Movimiento no encontrado', 404);
    }
    return { ahorroId, importe: movimiento[0].importe };
}

function normalizarPrivado(es_privado) {
    // S-01/DC-48: null conserva la privacidad en la edición; 0 pública; 1 solo propietario y admin
    if (es_privado === undefined || es_privado === null || es_privado === '') return null;
    return Number(es_privado) === 1 ? 1 : 0;
}

function normalizarConcepto(concepto) {
    // DC-31/F-44/F-68: el concepto se guarda en minúsculas con la misma función que usa la validación
    const conceptoNormalizado = normalizarConceptoAhorro(concepto);
    if (concepto !== conceptoNormalizado) {
        console.log(`pushSaving - Concepto normalizado a minúsculas: ${JSON.stringify(concepto)} -> ${JSON.stringify(conceptoNormalizado)}`);
    }
    return conceptoNormalizado;
}

async function actualizarAhorro(connection, { id, concepto, descripcion, ahorrado, fecha_objetivo, periodicidad, importe_periodico, activo, valorPrivado, usuarioId }) {
    // Actualizar ahorro existente: ahorrado solo se puede cambiar a mano mientras no tenga movimientos
    await ejecutarTransaccion(connection, 'pushSaving', async () => {
        const [[actual]] = await connection.execute('SELECT ahorrado, fecha_objetivo, periodicidad, importe_periodico, activo FROM ahorros WHERE id = ? FOR UPDATE', [id]);
        if (!actual) {
            throw new ErrorDeNegocio(`Ahorro con ID ${id} no encontrado`, 404);
        }
        // F-99, DC-109: lo omitido (undefined) conserva lo guardado; null borra
        if (ahorrado === undefined) ahorrado = actual.ahorrado;
        if (fecha_objetivo === undefined) fecha_objetivo = actual.fecha_objetivo;
        if (periodicidad === undefined) periodicidad = actual.periodicidad;
        if (importe_periodico === undefined) importe_periodico = actual.importe_periodico;
        if (activo === undefined) activo = actual.activo;

        const [conteo] = await connection.execute('SELECT COUNT(*) AS n FROM ahorros_movimientos WHERE ahorro_id = ?', [id]);
        const numMovimientos = Number(conteo[0].n);
        const ahorradoActual = actual.ahorrado;
        const cambiaAhorrado = Math.round(Number(ahorrado) * 100) !== Math.round(Number(ahorradoActual ?? 0) * 100);

        if (numMovimientos > 0 && cambiaAhorrado) {
            console.log(`pushSaving - Rechazado: el ahorro ${id} tiene ${numMovimientos} movimientos y no se puede modificar ahorrado (actual ${ahorradoActual}, recibido ${ahorrado})`);
            throw new ErrorDeNegocio('No se puede modificar el importe ahorrado de un ahorro con movimientos; añade un movimiento positivo o negativo', 409);
        }
        if (cambiaAhorrado) {
            console.log(`pushSaving - Ahorro ${id} sin movimientos: valor inicial de ahorrado ${ahorradoActual} -> ${ahorrado}`);
        }

        const ahorradoFinal = numMovimientos > 0 ? ahorradoActual : ahorrado;
        await connection.execute('UPDATE ahorros SET concepto = ?, descripcion = COALESCE(?, descripcion), ahorrado = ?, fecha_objetivo = ?, periodicidad = ?, importe_periodico = ?, activo = ?, es_privado = COALESCE(?, es_privado), modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
            concepto,
            descripcion ?? null,
            ahorradoFinal,
            fecha_objetivo,
            periodicidad,
            importe_periodico,
            activo,
            valorPrivado,
            usuarioId,
            id
        ]);
        return id;
    });
}

async function crearAhorro(connection, { concepto, descripcion = null, ahorrado = 0, fecha_objetivo = null, periodicidad = null, importe_periodico = null, activo = 1, propietario_id, valorPrivado, usuarioId }) {
    if (!propietario_id) throw new ErrorDeNegocio('Falta el propietario para crear el ahorro');
    console.log(`pushSaving - Nuevo ahorro: ${concepto}, valor inicial de ahorrado ${ahorrado}`);
    await connection.execute('INSERT INTO ahorros (concepto, descripcion, ahorrado, fecha_objetivo, periodicidad, importe_periodico, activo, propietario_id, es_privado, modificado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), ?)', [
        concepto,
        descripcion,
        ahorrado,
        fecha_objetivo,
        periodicidad,
        importe_periodico,
        activo,
        propietario_id,
        valorPrivado,
        usuarioId
    ]);
}

async function leerPeriodicidades(connection) {
    const [rows] = await connection.execute("SHOW COLUMNS FROM ahorros LIKE 'periodicidad'");
    return rows[0].Type.match(/enum\(([^)]+)\)/)[1]
        .split(',')
        .map((value) => value.replace(/'/g, ''));
}

async function pushSaving(id, concepto, descripcion, ahorrado, fecha_objetivo, periodicidad, importe_periodico, activo, propietario_id, es_privado = null, usuarioId = null) {
    validarAhorro({ concepto, descripcion, ahorrado, fecha_objetivo, periodicidad, importe_periodico, activo });
    let connection;
    const valorPrivado = normalizarPrivado(es_privado);

    try {
        connection = await getConnection();
        if (periodicidad !== undefined && periodicidad !== null) {
            validarPeriodicidad(periodicidad, await leerPeriodicidades(connection));
        }
        concepto = normalizarConcepto(concepto);
        const datos = { id, concepto, descripcion, ahorrado, fecha_objetivo, periodicidad, importe_periodico, activo, propietario_id, valorPrivado, usuarioId };

        if (id) {
            await actualizarAhorro(connection, datos);
        } else {
            await crearAhorro(connection, datos);
        }
    } catch (error) {
        console.error('Error al insertar o actualizar el ahorro:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

async function deleteSavings(savings) {
    let connection;
    if (!Array.isArray(savings)) {
        savings = [savings];
    }
    // S-26: la lista llega validada de la ruta (leerListaEnterosPositivos); aquí se vuelve a comprobar para no
    // construir un IN () inválido ni aceptar identificadores que no sean enteros positivos. El borrado se acota con
    // esos mismos identificadores y los movimientos caen por la clave foránea en cascada (0001).
    const ids = savings.map((valor) => Number(valor));
    if (ids.length === 0 || ids.some((valor) => !Number.isSafeInteger(valor) || valor <= 0)) {
        throw new ErrorDeNegocio('La lista de ahorros a eliminar debe traer al menos un identificador válido', 400);
    }
    try {
        connection = await getConnection();
        const placeholders = ids.map(() => '?').join(',');
        await connection.execute(`DELETE FROM ahorros WHERE id IN (${placeholders})`, ids);
    } catch (error) {
        console.error('Error al eliminar los ahorros:', error);
        if (esErrorDeReferencia(error)) {
            console.log('deleteSavings - Rechazado: el ahorro tiene registros asociados: ' + String(ids));
            throw new ErrorDeNegocio('No se puede eliminar el ahorro porque tiene registros asociados', 409);
        }
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

async function getPeriodicidades() {
    let connection;
    try {
        connection = await getConnection();
        return await leerPeriodicidades(connection);
    } catch (error) {
        console.error('Error al obtener las periodicidades:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

async function getMovimientos(ahorroId) {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.execute('SELECT * FROM ahorros_movimientos WHERE ahorro_id = ? ORDER BY fecha ASC', [ahorroId]);
        return rows;
    } catch (error) {
        console.error('Error al obtener los movimientos:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

async function actualizarSaldoAhorro(connection, sql, params) {
    try {
        const [resultado] = await connection.execute(sql, params);
        return resultado;
    } catch (error) {
        if (error.code === 'ER_WARN_DATA_OUT_OF_RANGE') {
            throw new ErrorDeNegocio(MENSAJE_SALDO_DESBORDADO, 409);
        }
        throw error;
    }
}

async function pushMovimiento(id, ahorro_id, importe, fecha, tipo, descripcion = null, usuarioId = null) {
    validarMovimientoAhorro({ importe, fecha, tipo, descripcion });
    let connection;
    try {
        connection = await getConnection();

        // El movimiento y el ajuste de ahorrado se guardan juntos o no se guarda nada
        await ejecutarTransaccion(connection, 'pushMovimiento', async () => {
            let ahorroId = ahorro_id;
            let diferencia = Number(importe);

            if (id) {
                const anterior = await bloquearMovimientoYPadre(connection, id, ahorro_id);
                ahorroId = anterior.ahorroId;
                diferencia = Math.round((Number(importe) - Number(anterior.importe)) * 100) / 100;
                console.log(`pushMovimiento - Editando el movimiento ID ${id} del ahorro ${ahorroId}: importe ${anterior.importe} -> ${importe} (diferencia ${diferencia.toFixed(2)}), autor ${usuarioId ?? 'sistema'}`);

                await connection.execute('UPDATE ahorros_movimientos SET importe = ?, fecha = ?, tipo = ?, descripcion = COALESCE(?, descripcion), modificado_por = ? WHERE id = ? AND ahorro_id = ?', [importe, fecha, tipo, descripcion, usuarioId, id, ahorroId]);
            } else {
                // DC-39: insertar antes dejaría un bloqueo compartido sobre el ahorro y dos altas a la vez se interbloquearían (F-104)
                if (!(await bloquearAhorro(connection, ahorroId))) {
                    throw new ErrorDeNegocio(`Ahorro con ID ${ahorroId} no encontrado`, 404);
                }
                console.log(`pushMovimiento - Nuevo movimiento del ahorro ${ahorroId}: importe ${importe}, fecha ${fecha}, tipo ${tipo}, autor ${usuarioId ?? 'sistema'}`);
                await connection.execute('INSERT INTO ahorros_movimientos (ahorro_id, importe, fecha, tipo, descripcion, modificado_por) VALUES (?, ?, ?, ?, ?, ?)', [ahorro_id, importe, fecha, tipo, descripcion, usuarioId]);
            }

            // Actualizar ahorrado solo con la diferencia que aporta este movimiento
            const updateAhorroResult = await actualizarSaldoAhorro(
                connection,
                'UPDATE ahorros SET ahorrado = COALESCE(ahorrado, 0) + ?, modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [diferencia, usuarioId, ahorroId]
            );
            if (updateAhorroResult.affectedRows === 0) {
                throw new ErrorDeNegocio(`Ahorro con ID ${ahorroId} no encontrado`, 404);
            }

            return ahorroId;
        });
    } catch (error) {
        console.error('Error al insertar o actualizar el movimiento:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

async function deleteMovimiento(id, usuarioId = null) {
    let connection;
    try {
        connection = await getConnection();
        await ejecutarTransaccion(connection, 'deleteMovimiento', async () => {
            const { ahorroId, importe } = await bloquearMovimientoYPadre(connection, id);
            console.log(`deleteMovimiento - Eliminando el movimiento ID ${id} del ahorro ${ahorroId} (importe ${importe})`);

            // Eliminar el movimiento, acotado al ahorro del que se han leído sus datos
            const [resultadoBaja] = await connection.execute('DELETE FROM ahorros_movimientos WHERE id = ? AND ahorro_id = ?', [id, ahorroId]);
            if (resultadoBaja.affectedRows !== 1) {
                throw new ErrorDeNegocio('Movimiento no encontrado', 404);
            }

            // Actualizar el valor de ahorrado en la tabla ahorros
            await actualizarSaldoAhorro(
                connection,
                'UPDATE ahorros SET ahorrado = COALESCE(ahorrado, 0) - ?, modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                [importe, usuarioId, ahorroId]
            );

            return ahorroId;
        });
    } catch (error) {
        console.error('Error al eliminar el movimiento:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

export { deleteMovimiento, deleteSavings, getMovimientos, getPeriodicidades, getSavings, pushMovimiento, pushSaving };
