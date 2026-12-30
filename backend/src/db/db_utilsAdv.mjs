/**
 * Utilidades para la gestión de anticipos en la base de datos
 *
 * Este módulo proporciona funciones para interactuar con las tablas 'anticipos' y 'anticipos_pagos'.
 * Permite gestionar préstamos o anticipos con un plan de pagos asociado, incluyendo operaciones
 * como obtener todos los anticipos, crear o actualizar anticipos y sus pagos asociados,
 * eliminar anticipos, y gestionar el plan de pagos de forma automatizada según la periodicidad.
 * También incluye funcionalidad para recalcular pagos cuando se modifica un anticipo.
 *
 * Transacciones (F-27, DC-39): las operaciones públicas que escriben en más de una fila (pushAdvance, pushPago,
 * handlePaymentDeletion, sustituirPago, deleteAdvances, recalculatePaymentPlan y recalculatePendingPayments) se ejecutan
 * con enTransaccion: o se aplican enteras o no se aplica nada. Todas empiezan bloqueando la fila del anticipo
 * (bloquearAnticipo, SELECT ... FOR UPDATE), de modo que dos peticiones sobre el mismo anticipo se ejecutan una detrás
 * de otra y no pisan sus cálculos. Las funciones internas reciben la conexión de quien las llama y no abren otra.
 *
 * @module db_utilsAdv
 */

import { enTransaccion, getConnection } from './db_connection.mjs';
import { fechaISO, siguienteFechaAnclada, sumarMesesAnclado } from '../utils/fechasAnticipos.mjs';
import { ErrorDeNegocio } from '../utils/errorDeNegocio.mjs';
import { esErrorDeReferencia } from '../utils/catalogoErrores.mjs';
import { normalizarConceptoAnticipo, validarAnticipo, validarPago, validarPeriodicidadAnticipo, validarSustitucionPago } from '../utils/validacionAnticipos.mjs';
import { esFechaCalendarioISO } from '../utils/validacionFechaDecimal.mjs';
import {
    MAXIMO_PAGOS,
    aCentimos,
    calcularAjustesTrasBorrado,
    calcularCuotasConciliacion,
    calcularCuotasPlan,
    calcularRepartoEquitativo,
    deCentimos,
    importeCambiaCentimos,
    planificarConciliacion
} from '../utils/repartoAnticipos.mjs';

// DC-38: el importe pendiente no se guarda; es el principal menos la suma de los pagos pagados. El estado completado se deduce de él.
const SQL_PENDIENTE = "a.importe_original - COALESCE((SELECT SUM(p.importe) FROM anticipos_pagos p WHERE p.anticipo_id = a.id AND p.estado = 'pagado'), 0)";
const SQL_ESTADO = "CASE WHEN a.estado IN ('pausado', 'cancelado') THEN a.estado WHEN (" + SQL_PENDIENTE + ") < 0.005 THEN 'completado' ELSE 'activo' END";
const SQL_ANTICIPO = 'SELECT a.id, a.concepto, a.importe_original, ROUND(' + SQL_PENDIENTE + ', 2) AS pendiente, a.pago_sugerido, a.fecha_inicio, a.fecha_fin_prevista, a.descripcion, ' + SQL_ESTADO + ' AS estado, a.cuenta_origen_id, a.periodicidad, a.created_at, a.updated_at, a.propietario_id, a.es_privado, a.modificado_por FROM anticipos a';

async function leerPendiente(connection, anticipoId) {
    const [filas] = await connection.execute('SELECT ROUND(' + SQL_PENDIENTE + ', 2) AS pendiente FROM anticipos a WHERE a.id = ?', [anticipoId]);
    return filas.length ? filas[0].pendiente : 0;
}

// Traduce los errores de clave foránea de MariaDB (una cuenta que no existe) a un 400 con un mensaje que el usuario entienda.
// El resto de errores se devuelven tal cual: las rutas los tratan como fallos internos y no muestran su detalle.
function traducirErrorBD(error) {
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {
        return errorHttp(400, 'La cuenta indicada no existe');
    }
    return error;
}

// Crea un error con código HTTP: las rutas lo devuelven tal cual (400 datos no válidos, 404 no existe)
// F-48: es un error de negocio de la utilidad compartida, no un error con `status` suelto
function errorHttp(estado, mensaje, codigo = null) {
    return new ErrorDeNegocio(mensaje, estado, codigo);
}

/** Céntimos pagados por encima del principal, o 0 (F-101). */
async function leerExceso(connection, anticipoId) {
    return Math.max(0, -aCentimos(await leerPendiente(connection, anticipoId)));
}

const euros = (valor) => Number(valor).toFixed(2).replace('.', ',');

/** Rechaza que la operación haya aumentado lo pagado por encima del principal. Un exceso previo se puede reducir (F-101, DC-110). */
async function exigirSinMasExceso(connection, anticipoId, excesoPrevioC) {
    const excesoC = await leerExceso(connection, anticipoId);
    if (excesoC <= excesoPrevioC) return;
    const [[{ principal }]] = await connection.execute('SELECT importe_original AS principal FROM anticipos WHERE id = ?', [anticipoId]);
    throw errorHttp(400, 'Los pagos ya pagados sumarían ' + euros(deCentimos(aCentimos(principal) + excesoC)) + ' €, más que el importe del anticipo (' + euros(principal) + ' €). Sube antes el importe del anticipo o revisa los pagos.', 'EXCESO_PAGADO');
}

/** Pone como fecha fin la del último pago no cancelado y la devuelve; si no queda ninguno, conserva la que había (F-102, DC-98, DC-110). */
async function actualizarFechaFin(connection, anticipoId) {
    const [[{ guardada, ultima }]] = await connection.execute(
        "SELECT a.fecha_fin_prevista AS guardada, (SELECT MAX(p.fecha) FROM anticipos_pagos p WHERE p.anticipo_id = a.id AND p.estado <> 'cancelado') AS ultima FROM anticipos a WHERE a.id = ?",
        [anticipoId]
    );
    if (ultima === null || ultima === guardada) return guardada;
    await connection.execute('UPDATE anticipos SET fecha_fin_prevista = ? WHERE id = ?', [ultima, anticipoId]);
    console.log('anticipos - fecha fin: anticipo ' + anticipoId + ', ' + (guardada ?? 'sin fecha') + ' -> ' + ultima);
    return ultima;
}

/**
 * Cierre común de toda operación sobre los pagos de un anticipo (DC-110), dentro de la transacción que lo bloquea:
 * rechaza un exceso nuevo, actualiza la fecha fin y anota quién lo ha modificado.
 */
async function cerrarCambioDePagos(connection, anticipoId, usuarioId, { excesoC }) {
    await exigirSinMasExceso(connection, anticipoId, excesoC);
    await actualizarFechaFin(connection, anticipoId);
    await connection.execute('UPDATE anticipos SET modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [usuarioId ?? null, anticipoId]);
}

/**
 * Bloquea la fila del anticipo hasta el final de la transacción (SELECT ... FOR UPDATE). Devuelve lo pagado de más antes
 * de la operación, en céntimos, para compararlo al terminar (DC-110), o null si el anticipo no existe.
 * Todas las operaciones que modifican un anticipo o sus pagos empiezan por aquí: el bloqueo las serializa por anticipo
 * y evita, por ejemplo, que dos recálculos simultáneos del plan inserten los mismos pagos dos veces.
 * Se bloquea siempre primero el anticipo y después se leen o escriben sus pagos, en ese orden, para que dos
 * transacciones no puedan bloquearse mutuamente (interbloqueo).
 */
async function bloquearAnticipo(connection, anticipoId) {
    const [filas] = await connection.execute('SELECT id FROM anticipos WHERE id = ? FOR UPDATE', [anticipoId]);
    return filas.length > 0 ? { excesoC: await leerExceso(connection, anticipoId) } : null;
}

async function getAdvances() {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.execute(SQL_ANTICIPO + ' ORDER BY a.fecha_inicio ASC');
        return rows;
    } catch (error) {
        console.error('Error al obtener anticipos:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

/**
 * Crea o actualiza un anticipo y, si tiene periodicidad y pago sugerido, genera o completa su plan de pagos.
 *
 * Transacción (F-27, DC-39): el anticipo y su plan se guardan juntos o no se guarda nada. Si la generación del plan
 * falla (por ejemplo, porque superaría los 1200 pagos), el anticipo ni se crea ni se modifica.
 *
 * F-99, DC-109: al editar, un campo opcional omitido (undefined) conserva lo guardado, también para decidir si se completa
 * el plan. En un alta toma su valor por defecto.
 * Devuelve el id del anticipo.
 */
async function pushAdvance(id, concepto, importe_original, pago_sugerido, fecha_inicio, fecha_fin_prevista, descripcion = null, estado, cuenta_origen_id, periodicidad, propietario_id, es_privado = null, usuarioId = null) {
    // S-01/DC-48: null conserva la privacidad en la edición; 0 pública; 1 solo propietario y admin
    const valorPrivado = es_privado === undefined || es_privado === null || es_privado === '' ? null : Number(es_privado) === 1 ? 1 : 0;
    usuarioId = usuarioId ?? null;

    try {
        // F-69, F-76, DC-91: validación al inicio de la función, dentro del try (misma traza que los demás 400)
        // y antes de enTransaccion; la periodicidad se compara con el ENUM vivo
        validarAnticipo({ concepto, descripcion, importe_original, pago_sugerido, fecha_inicio, fecha_fin_prevista, estado, cuenta_origen_id });
        if (periodicidad !== undefined && periodicidad !== null) validarPeriodicidadAnticipo(periodicidad, await getPeriodicidades());

        // DC-97: se guarda el número validado, no el texto recibido
        importe_original = Number(importe_original);
        if (pago_sugerido !== undefined && pago_sugerido !== null) pago_sugerido = Number(pago_sugerido);
        cuenta_origen_id = Number(cuenta_origen_id);
        descripcion = descripcion ?? null;

        // DC-38: completado se deduce del importe pendiente y no se guarda
        estado = estado?.toLowerCase();
        if (estado === 'completado') estado = 'activo';

        // DC-31/F-44: el concepto se guarda en minúsculas; la pantalla lo capitaliza al mostrarlo
        const conceptoOriginal = concepto;
        concepto = normalizarConceptoAnticipo(concepto);
        if (conceptoOriginal !== concepto) {
            console.log('pushAdvance - Concepto normalizado a minúsculas: ' + JSON.stringify(conceptoOriginal) + ' -> ' + JSON.stringify(concepto));
        }

        // Desde aquí se escribe en varias filas (anticipo y plan): todo dentro de una transacción
        return await enTransaccion(null, async (connection) => {
            if (id) {
                // Se bloquea el anticipo antes de tocarlo: ninguna otra petición puede cambiar sus pagos mientras se recalcula el plan
                const bloqueo = await bloquearAnticipo(connection, id);
                if (!bloqueo) {
                    throw errorHttp(404, 'Anticipo con ID ' + id + ' no encontrado');
                }

                const [[actual]] = await connection.execute('SELECT pago_sugerido, fecha_fin_prevista, estado, periodicidad FROM anticipos WHERE id = ?', [id]);
                if (pago_sugerido === undefined) pago_sugerido = actual.pago_sugerido;
                if (fecha_fin_prevista === undefined) fecha_fin_prevista = actual.fecha_fin_prevista;
                if (estado === undefined) estado = actual.estado;
                if (periodicidad === undefined) periodicidad = actual.periodicidad;

                // Actualizar anticipo existente
                await connection.execute(
                    'UPDATE anticipos SET concepto = ?, importe_original = ?, pago_sugerido = ?, fecha_inicio = ?, fecha_fin_prevista = ?, descripcion = COALESCE(?, descripcion), estado = ?, cuenta_origen_id = ?, periodicidad = ?, es_privado = COALESCE(?, es_privado), modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
                    [concepto, importe_original, pago_sugerido, fecha_inicio, fecha_fin_prevista, descripcion, estado, cuenta_origen_id, periodicidad, valorPrivado, usuarioId, id]
                );

                await exigirSinMasExceso(connection, id, bloqueo.excesoC);

                // Si se especifica periodicidad y pago sugerido, recalcular el plan de pagos
                if (periodicidad && Number(pago_sugerido) > 0) {
                    await generarPlanDePagos(connection, id);
                } else {
                    console.log('pushAdvance - Plan de pagos no recalculado para el anticipo ' + id + ': requiere periodicidad y un pago sugerido mayor que 0');
                }
                return id;
            }

            // Insertar nuevo anticipo
            if (!propietario_id) throw errorHttp(400, 'Falta el propietario para crear el anticipo');
            const [result] = await connection.execute('INSERT INTO anticipos (concepto, importe_original, pago_sugerido, fecha_inicio, fecha_fin_prevista, descripcion, estado, cuenta_origen_id, periodicidad, propietario_id, es_privado, modificado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), ?)', [
                concepto,
                importe_original,
                pago_sugerido ?? null,
                fecha_inicio,
                fecha_fin_prevista ?? null,
                descripcion,
                estado ?? 'activo',
                cuenta_origen_id,
                periodicidad ?? null,
                propietario_id,
                valorPrivado,
                usuarioId
            ]);

            // El anticipo recién creado solo es visible para esta transacción, así que no hace falta bloquearlo
            const anticipoId = result.insertId;

            // Si se especifica periodicidad y pago sugerido, crear el plan de pagos
            if (periodicidad && Number(pago_sugerido) > 0) {
                await generarPlanDePagos(connection, anticipoId);
            } else {
                console.log('pushAdvance - Plan de pagos no generado para el anticipo ' + anticipoId + ': requiere periodicidad y un pago sugerido mayor que 0');
            }
            return anticipoId;
        });
    } catch (error) {
        console.error('Error en pushAdvance:', error.status ? error.message : error);
        throw traducirErrorBD(error);
    }
}

/**
 * Genera los pagos pendientes que faltan para cubrir el importe pendiente del anticipo (función interna).
 *
 * Recibe la conexión de quien la llama, que ya ha bloqueado el anticipo y es dueño de la transacción. No elimina
 * pagos existentes: al importe pendiente (principal menos pagos pagados) le resta lo que ya suman los pagos
 * pendientes y crea pagos nuevos de hasta el pago sugerido por lo que falte, a continuación del último pago.
 * Con `conciliando` (F-82, DC-98) el tope de 1200 cuenta el total de pagos y los restos menores de 1 € se unen.
 * Devuelve los pagos creados.
 */
async function generarPlanDePagos(connection, anticipoId, { conciliando = false } = {}) {
    try {

        // DC-38: todos los datos salen de la base de datos; el importe pendiente es el principal menos los pagos pagados
        const [anticipoData] = await connection.execute(SQL_ANTICIPO + ' WHERE a.id = ?', [anticipoId]);
        if (anticipoData.length === 0) {
            throw errorHttp(404, 'Anticipo con ID ' + anticipoId + ' no encontrado');
        }
        const { pendiente, fecha_inicio, periodicidad, cuenta_origen_id: cuentaDestinoId } = anticipoData[0];
        let pago_sugerido = anticipoData[0].pago_sugerido;

        // Obtener todos los pagos existentes (pagados y pendientes)
        const [existingPagos] = await connection.execute('SELECT * FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha ASC', [anticipoId]);


        // Filtrar los pagos pendientes y calcular cuotas nuevas en céntimos enteros (F-36, F-80, DC-94)
        const pagosPendientes = existingPagos.filter((pago) => pago.estado === 'pendiente');
        const importesPendientes = pagosPendientes.map((pago) => pago.importe);
        const { porPlanificarC, sugeridoValido, superaLimite, cuotas } = conciliando
            ? calcularCuotasConciliacion(pendiente, importesPendientes, pago_sugerido, existingPagos.length)
            : calcularCuotasPlan(pendiente, importesPendientes, pago_sugerido, MAXIMO_PAGOS);

        // F-46/DC-41: la secuencia está anclada en el día de fecha_inicio. Si el día no existe
        // en un mes se usa el último día de ese mes, sin arrastrar desvíos ni depender de la zona horaria.
        const mesesPeriodo = getMonthsFromPeriodicidad(periodicidad);
        if (mesesPeriodo <= 0) {
            throw errorHttp(400, 'La periodicidad del anticipo no permite generar fechas de pago');
        }
        const diaAncla = Number(fechaISO(fecha_inicio).slice(8, 10));
        let fechaPagoISO;
        if (existingPagos.length > 0) {
            const ultimaFechaExistente = fechaISO(existingPagos[existingPagos.length - 1].fecha);
            fechaPagoISO = siguienteFechaAnclada(ultimaFechaExistente, fechaISO(fecha_inicio), mesesPeriodo);
        } else {
            fechaPagoISO = fechaISO(fecha_inicio);
        }

        // Crear nuevos pagos si es necesario
        if (porPlanificarC > 0) {
            if (!sugeridoValido) {
                throw errorHttp(400, 'El pago sugerido debe ser mayor que 0 para generar el plan de pagos');
            }
            if (superaLimite) {
                throw errorHttp(400, conciliando ? 'El anticipo tendría más de 1200 pagos. Ajusta el importe o el pago sugerido.' : 'El plan tendría más de 1200 pagos. Sube el pago sugerido o baja el importe.');
            }
        }
        const creados = [];
        for (const importePago of cuotas) {
            // F-85, DC-96: único punto que crea cuotas; quien llama deshace la transacción entera
            if (!esFechaCalendarioISO(fechaPagoISO)) {
                throw errorHttp(400, 'El plan tendría pagos posteriores al año 9999. Ajusta el importe, el pago sugerido o las fechas.');
            }
            const [alta] = await connection.execute('INSERT INTO anticipos_pagos (anticipo_id, importe, fecha, tipo, estado, cuenta_destino_id) VALUES (?, ?, ?, ?, ?, ?)', [
                anticipoId,
                importePago,
                fechaPagoISO,
                'regular',
                'pendiente',
                cuentaDestinoId
            ]);
            creados.push({ id: alta.insertId, fecha: fechaPagoISO, importe: importePago });
            fechaPagoISO = sumarMesesAnclado(fechaPagoISO, mesesPeriodo, diaAncla);
        }

        // Actualizar la fecha fin prevista del anticipo con la fecha del último pago
        if (creados.length > 0) {
            await connection.execute('UPDATE anticipos SET fecha_fin_prevista = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [creados.at(-1).fecha, anticipoId]);
        }

        console.log('recalculatePaymentPlan - Plan de pagos recalculado exitosamente para el anticipo con ID: ' + anticipoId);
        return creados;
    } catch (error) {
        console.error('Error en recalculatePaymentPlan:', error.status ? error.message : error);
        throw error;
    }
}

/**
 * Genera o completa el plan de pagos de un anticipo (lo usa POST /recalculate-payment-plan).
 * Es la versión pública de generarPlanDePagos: abre su propia transacción y bloquea el anticipo, o se une a la de
 * quien la llame si se le pasa una conexión.
 */
async function recalculatePaymentPlan(anticipoId, conexion = null, usuarioId = null) {
    return enTransaccion(conexion, async (connection) => {
        const bloqueo = await bloquearAnticipo(connection, anticipoId);
        if (!bloqueo) {
            throw errorHttp(404, 'Anticipo con ID ' + anticipoId + ' no encontrado');
        }
        const resultado = await generarPlanDePagos(connection, anticipoId);
        await cerrarCambioDePagos(connection, anticipoId, usuarioId, bloqueo);
        return resultado;
    });
}

function getMonthsFromPeriodicidad(periodicidad) {
    switch (periodicidad) {
        case 'mensual':
            return 1;
        case 'bimestral':
            return 2;
        case 'trimestral':
            return 3;
        case 'anual':
            return 12;
        default:
            return 0;
    }
}

/**
 * Elimina uno o más anticipos con todos sus pagos.
 *
 * Transacción (F-27, DC-39): se bloquean los anticipos y se borran primero sus pagos y después los anticipos; si algo
 * falla no se borra nada. Devuelve cuántos anticipos se han eliminado.
 *
 * S-26: el borrado de los pagos se acota con la misma lista de identificadores validados que se usa para los
 * anticipos (`anticipo_id IN (…)`), así que nunca alcanza pagos de un anticipo que no esté en la lista. La lista llega
 * validada de la ruta (`leerListaEnterosPositivos`); aquí se vuelve a comprobar para no construir un `IN ()` inválido ni
 * aceptar identificadores que no sean enteros positivos.
 */
async function deleteAdvances(advances) {
    if (!Array.isArray(advances)) advances = [advances];
    const ids = advances.map((valor) => Number(valor));
    if (ids.length === 0 || ids.some((valor) => !Number.isSafeInteger(valor) || valor <= 0)) {
        throw errorHttp(400, 'La lista de anticipos a eliminar debe traer al menos un identificador válido');
    }
    try {
        return await enTransaccion(null, async (connection) => {
            const placeholders = ids.map(() => '?').join(',');

            // Bloqueo de todos los anticipos a borrar antes de tocar sus pagos
            await connection.execute('SELECT id FROM anticipos WHERE id IN (' + placeholders + ') FOR UPDATE', ids);

            // Eliminar pagos asociados (la clave foránea también los borraría en cascada, pero así queda traza)
            await connection.execute('DELETE FROM anticipos_pagos WHERE anticipo_id IN (' + placeholders + ')', ids);

            // Eliminar anticipos
            const [deleteAnticiposResult] = await connection.execute('DELETE FROM anticipos WHERE id IN (' + placeholders + ')', ids);
            return deleteAnticiposResult.affectedRows;
        });
    } catch (error) {
        console.error('deleteAdvances - Error al eliminar los anticipos:', error);
        if (esErrorDeReferencia(error)) {
            throw errorHttp(409, 'No se puede eliminar el anticipo porque tiene datos asociados.', 'EN_USO');
        }
        throw error;
    }
}

async function getPeriodicidades() {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.execute("SHOW COLUMNS FROM anticipos LIKE 'periodicidad'");
        return rows[0].Type.match(/enum\(([^)]+)\)/)[1]
            .split(',')
            .map((val) => val.replace(/'/g, ''));
    } catch (error) {
        console.error('Error en getPeriodicidades:', error.status ? error.message : error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

// Funciones para gestionar pagos en anticipos_pagos

async function getPagos(anticipoId) {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.execute('SELECT * FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha ASC', [anticipoId]);
        return rows;
    } catch (error) {
        console.error('Error en getPagos:', error.status ? error.message : error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

/**
 * Crea o actualiza un pago de un anticipo. El alta devuelve el id del pago; la edición, el resumen de la conciliación
 * (`recalculatePostEditPayments`) o null si no se ha conciliado.
 *
 * Transacción (F-27, DC-39): el pago y el recálculo de los demás pagos que provoca se guardan juntos. Antes de nada se
 * bloquea el anticipo (bloquearAnticipo) para que ninguna otra petición modifique sus pagos mientras se calcula.
 *
 * - Edición (id): el anticipo se deduce del propio pago. El anticipo_id que llegue en la petición se ignora, para no
 *   actuar sobre un anticipo distinto de aquel al que pertenece el pago.
 * - Alta: si el pago es extraordinario se completa el plan (generarPlanDePagos) en la misma transacción.
 * Un pago pagado no puede pasar a cancelado (DC-38).
 * Sin `estado`, la edición conserva el que tenía (F-99, DC-109) y el alta lo crea pendiente.
 * El plan se concilia si cambia el importe del pago o si este pasa a cancelado o vuelve de él (F-82, DC-98).
 */
async function pushPago(id, anticipo_id, importe, fecha, tipo, descripcion = null, estado, cuenta_destino_id, usuarioId = null) {
    usuarioId = usuarioId ?? null;
    try {
        // F-69, F-76, DC-91: validación al inicio de la función, dentro del try y antes de enTransaccion
        validarPago({ descripcion, importe, fecha, tipo, estado, cuenta_destino_id });
        // DC-97: se guarda el número validado; tipo y estado en minúsculas, porque las reglas de DC-38 y del plan los comparan así
        importe = Number(importe);
        cuenta_destino_id = Number(cuenta_destino_id);
        tipo = tipo.toLowerCase();
        estado = estado?.toLowerCase();

        return await enTransaccion(null, async (connection) => {
            if (id) {
                // El anticipo se averigua desde el propio pago
                const [duenio] = await connection.execute('SELECT anticipo_id FROM anticipos_pagos WHERE id = ?', [id]);
                if (duenio.length === 0) {
                    throw errorHttp(404, 'Pago con ID ' + id + ' no encontrado');
                }
                const anticipoDelPago = duenio[0].anticipo_id;

                // S-26: si la petición indica un anticipo, tiene que ser el del pago. La comprobación no depende solo
                // del chequeo de la ruta (S-18): la capa de base de datos no actúa sobre un anticipo distinto.
                if (anticipo_id !== undefined && anticipo_id !== null && anticipo_id !== '' && Number(anticipo_id) !== Number(anticipoDelPago)) {
                    console.log('pushPago - Rechazado: el pago ' + id + ' pertenece al anticipo ' + anticipoDelPago + ', no al ' + anticipo_id);
                    throw errorHttp(400, 'El pago no pertenece al anticipo indicado.', 'PADRE_INCORRECTO');
                }

                const bloqueo = await bloquearAnticipo(connection, anticipoDelPago);

                // El pago se lee de nuevo ya con el anticipo bloqueado y acotado a él (S-26): mientras se esperaba el
                // bloqueo otra petición pudo modificarlo, borrarlo o moverlo de anticipo
                const [existingPago] = await connection.execute('SELECT estado, importe, fecha FROM anticipos_pagos WHERE id = ? AND anticipo_id = ?', [id, anticipoDelPago]);
                if (existingPago.length === 0) {
                    throw errorHttp(404, 'Pago con ID ' + id + ' no encontrado');
                }
                const previousEstado = existingPago[0].estado;
                const previousImporte = existingPago[0].importe;
                const previousFecha = existingPago[0].fecha;
                estado = estado ?? previousEstado;

                // DC-38: un pago pagado no puede cancelarse; para rectificarlo se vuelve a pendiente
                if (previousEstado === 'pagado' && estado === 'cancelado') {
                    throw errorHttp(400, 'Un pago pagado no puede cancelarse: vuelve a pendiente si hay que rectificarlo');
                }

                // Actualizar el pago existente, acotado al anticipo al que pertenece (S-26). DC-38: el importe pendiente se deriva de los pagos pagados, así que no hay nada que ajustar
                await connection.execute('UPDATE anticipos_pagos SET importe = ?, fecha = ?, tipo = ?, descripcion = COALESCE(?, descripcion), estado = ?, cuenta_destino_id = ?, modificado_por = ? WHERE id = ? AND anticipo_id = ?', [
                    importe,
                    fecha,
                    tipo,
                    descripcion,
                    estado,
                    cuenta_destino_id,
                    usuarioId,
                    id,
                    anticipoDelPago
                ]);
                console.log('pushPago - Pago ' + id + ' del anticipo ' + anticipoDelPago + ': estado ' + previousEstado + ' -> ' + estado + ', importe ' + previousImporte + ' -> ' + importe + ', fecha ' + previousFecha + ' -> ' + fecha + ', autor ' + (usuarioId ?? 'sistema'));

                // DC-98: el resto de cambios no altera la suma del plan, y un pago que sigue cancelado no cuenta en ella
                const entraOSaleDeCancelado = (previousEstado === 'cancelado') !== (estado === 'cancelado');
                const concilia = entraOSaleDeCancelado || (estado !== 'cancelado' && importeCambiaCentimos(previousImporte, importe));
                const plan = concilia ? await recalculatePostEditPayments(connection, anticipoDelPago, { importe: previousImporte, estado: previousEstado, fecha: previousFecha }, id) : null;
                await cerrarCambioDePagos(connection, anticipoDelPago, usuarioId, bloqueo);
                return plan;
            }

            // Alta: el anticipo debe existir y se bloquea igual que en la edición
            const bloqueo = await bloquearAnticipo(connection, anticipo_id);
            if (!bloqueo) {
                throw errorHttp(404, 'Anticipo con ID ' + anticipo_id + ' no encontrado');
            }
            const [result] = await connection.execute('INSERT INTO anticipos_pagos (anticipo_id, importe, fecha, tipo, descripcion, estado, cuenta_destino_id, modificado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
                anticipo_id,
                importe,
                fecha,
                tipo,
                descripcion,
                estado ?? 'pendiente',
                cuenta_destino_id,
                usuarioId
            ]);

            // Si el pago es extraordinario, ajustar los últimos pagos regulares
            if (tipo === 'extraordinario') {
                await generarPlanDePagos(connection, anticipo_id);
            }
            await cerrarCambioDePagos(connection, anticipo_id, usuarioId, bloqueo);
            return result.insertId;
        });
    } catch (error) {
        console.error('Error en pushPago:', error.status ? error.message : error);
        throw traducirErrorBD(error);
    }
}

/**
 * Concilia el plan tras editar o cancelar un pago (F-82, DC-98) y devuelve el resumen de lo que ha cambiado.
 * Función interna: usa la conexión, y por tanto la transacción y el bloqueo del anticipo, de pushPago, que ya ha escrito
 * el pago. Las reglas están en `planificarConciliacion`; aquí solo se leen los pagos y se aplica el resultado.
 *
 * F-62: el pago editado nunca entra en su propio reparto. `pagoEditadoId` es obligatorio y se valida al entrar.
 */
async function recalculatePostEditPayments(connection, anticipoId, previo, pagoEditadoId) {
    try {
        const idEditado = Number(pagoEditadoId);
        if (!Number.isSafeInteger(idEditado) || idEditado <= 0) {
            throw new Error('recalculatePostEditPayments necesita el identificador del pago editado (entero positivo)');
        }

        const [[anticipo]] = await connection.execute('SELECT importe_original, pago_sugerido, periodicidad FROM anticipos WHERE id = ?', [anticipoId]);
        const [filas] = await connection.execute('SELECT id, importe, fecha, estado FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha ASC, id ASC', [anticipoId]);
        const { rechazo, huecoC, ajustes, porCrearC, sinPlanificarC, sobranteC } = planificarConciliacion({
            importeOriginal: anticipo.importe_original,
            pagoSugerido: anticipo.pago_sugerido,
            conPeriodicidad: Boolean(anticipo.periodicidad),
            pagos: filas.map((pago) => ({ ...pago, fecha: fechaISO(pago.fecha) })),
            pagoEditadoId: idEditado,
            previo: { ...previo, fecha: fechaISO(previo.fecha) }
        });

        if (rechazo) {
            if (rechazo.maximoC <= 0) throw errorHttp(400, 'No queda importe por pagar. Sube antes el importe del anticipo.');
            const maximo = deCentimos(rechazo.maximoC).toFixed(2).replace('.', ',');
            throw errorHttp(400, 'El importe supera lo que queda por pagar. El máximo es ' + maximo + ' €. Si el importe es correcto, sube antes el importe del anticipo.');
        }

        const modificados = [];
        const eliminados = [];
        for (const { id, fecha, anteriorC, nuevoC } of ajustes) {
            if (nuevoC === 0) {
                await connection.execute('DELETE FROM anticipos_pagos WHERE id = ? AND anticipo_id = ?', [id, anticipoId]);
                eliminados.push({ id, fecha, importe: deCentimos(anteriorC) });
            } else {
                await connection.execute('UPDATE anticipos_pagos SET importe = ?, modificado_por = NULL WHERE id = ? AND anticipo_id = ?', [deCentimos(nuevoC), id, anticipoId]);
                modificados.push({ id, fecha, importeAnterior: deCentimos(anteriorC), importe: deCentimos(nuevoC) });
            }
        }
        const creados = porCrearC > 0 ? await generarPlanDePagos(connection, anticipoId, { conciliando: true }) : [];

        const fechaFin = await actualizarFechaFin(connection, anticipoId);

        console.log(
            'recalculatePostEditPayments - Anticipo ' + anticipoId + ' conciliado tras editar el pago ' + idEditado + ': hueco ' + deCentimos(huecoC).toFixed(2) +
                ', modificados ' + modificados.length + ', eliminados ' + eliminados.length + ', creados ' + creados.length +
                ', sin planificar ' + deCentimos(sinPlanificarC).toFixed(2) + ', sobrante ' + deCentimos(sobranteC).toFixed(2)
        );
        return {
            conciliado: sinPlanificarC === 0 && sobranteC === 0,
            creados,
            modificados,
            eliminados,
            sinPlanificar: deCentimos(sinPlanificarC),
            sobrante: deCentimos(sobranteC),
            fechaFinPrevista: fechaFin
        };
    } catch (error) {
        console.error('Error en recalculatePostEditPayments:', error.status ? error.message : error);
        throw error;
    }
}

/**
 * Completa el plan de pagos tras borrar un pago con reparto (DC-12). Función interna.
 *
 * Calcula el importe que falta por colocar (importe pendiente menos lo que ya suman los pagos pendientes), sube primero
 * los pagos pendientes que estén por debajo del pago sugerido hasta ese tope y, si aún queda importe, crea pagos
 * nuevos con generarPlanDePagos. Usa la conexión (transacción y bloqueo del anticipo) de handlePaymentDeletion.
 * Devuelve cuántos pagos se han ajustado y cuántos se han creado.
 */
async function completarPlanTrasBorrado(connection, anticipoId) {
    try {
        const [anticipo] = await connection.execute(SQL_ANTICIPO + ' WHERE a.id = ?', [anticipoId]);
        if (anticipo.length === 0) {
            throw errorHttp(404, 'Anticipo con ID ' + anticipoId + ' no encontrado');
        }
        const [pendientes] = await connection.execute("SELECT id, importe FROM anticipos_pagos WHERE anticipo_id = ? AND estado = 'pendiente' ORDER BY importe ASC, fecha ASC", [anticipoId]);
        const { pendienteC, pagoSugeridoC, sumaPendientesC, restanteInicialC, restanteFinalC, ajustes } = calcularAjustesTrasBorrado(
            anticipo[0].pendiente,
            anticipo[0].pago_sugerido,
            pendientes
        );
        console.log(
            'completarPlanTrasBorrado - Anticipo ' +
                anticipoId +
                ': pendiente del anticipo ' +
                deCentimos(pendienteC).toFixed(2) +
                ', pagos pendientes ' +
                deCentimos(sumaPendientesC).toFixed(2) +
                ' en ' +
                pendientes.length +
                ' pagos, por colocar ' +
                deCentimos(restanteInicialC).toFixed(2) +
                ', pago sugerido ' +
                deCentimos(pagoSugeridoC).toFixed(2)
        );

        // Paso 1: subir los pagos pendientes que estén por debajo del pago sugerido hasta ese tope
        for (const ajuste of ajustes) {
            await connection.execute('UPDATE anticipos_pagos SET importe = ?, modificado_por = NULL WHERE id = ?', [ajuste.nuevoImporte, ajuste.id]);
            console.log(
                'completarPlanTrasBorrado - Pago ID ' +
                    ajuste.id +
                    ' de ' +
                    deCentimos(ajuste.anteriorC).toFixed(2) +
                    ' a ' +
                    deCentimos(ajuste.nuevoC).toFixed(2) +
                    ' (+' +
                    deCentimos(ajuste.incrementoC).toFixed(2) +
                    ')'
            );
        }
        const pagosAjustados = ajustes.length;

        // Paso 2: crear los pagos nuevos que hagan falta, de hasta el pago sugerido, a continuación del último pago
        let pagosCreados = 0;
        if (restanteFinalC > 0) {
            console.log('completarPlanTrasBorrado - Quedan ' + deCentimos(restanteFinalC).toFixed(2) + ' por colocar: se crean pagos nuevos de hasta ' + deCentimos(pagoSugeridoC).toFixed(2));
            const [antes] = await connection.execute('SELECT COUNT(*) AS n FROM anticipos_pagos WHERE anticipo_id = ?', [anticipoId]);
            await generarPlanDePagos(connection, anticipoId);
            const [despues] = await connection.execute('SELECT COUNT(*) AS n FROM anticipos_pagos WHERE anticipo_id = ?', [anticipoId]);
            pagosCreados = Number(despues[0].n) - Number(antes[0].n);
        }

        console.log('completarPlanTrasBorrado - Anticipo ' + anticipoId + ': ' + pagosAjustados + ' pagos ajustados y ' + pagosCreados + ' pagos nuevos');
        return { pagosAjustados, pagosCreados };
    } catch (error) {
        console.error('Error en completarPlanTrasBorrado:', error.status ? error.message : error);
        throw error;
    }
}

/**
 * Elimina un pago y, si redistribuir es true, coloca su importe en el resto del plan (DC-12).
 *
 * Transacción (F-27, DC-39): el borrado y el reparto van juntos. Si el reparto falla, por ejemplo porque el plan
 * superaría los 1200 pagos, el pago no se borra. Errores con código: 404 si el pago no existe y 400 si se pide
 * repartir y el anticipo no tiene pago sugerido y periodicidad (se comprueba antes de borrar nada).
 */
async function handlePaymentDeletion(pagoId, redistribuir = false, usuarioId = null) {
    usuarioId = usuarioId ?? null;
    try {
        return await enTransaccion(null, async (connection) => {
            // Se localiza el anticipo del pago y se bloquea antes de leer o borrar nada
            const [duenio] = await connection.execute('SELECT anticipo_id FROM anticipos_pagos WHERE id = ?', [pagoId]);
            if (duenio.length === 0) {
                throw errorHttp(404, 'Pago con ID ' + pagoId + ' no encontrado');
            }
            const anticipo_id = duenio[0].anticipo_id;
            const bloqueo = await bloquearAnticipo(connection, anticipo_id);

            // Detalles del pago a eliminar, ya con el anticipo bloqueado y acotado a él (S-26): otra petición pudo
            // borrarlo mientras se esperaba el bloqueo
            const [pago] = await connection.execute('SELECT importe, estado FROM anticipos_pagos WHERE id = ? AND anticipo_id = ?', [pagoId, anticipo_id]);
            if (pago.length === 0) {
                throw errorHttp(404, 'Pago con ID ' + pagoId + ' no encontrado');
            }
            const { importe, estado } = pago[0];

            // Recalcular puede crear pagos nuevos: hace falta pago sugerido y periodicidad, y se comprueba antes de borrar nada (DC-12)
            if (redistribuir) {
                const [datos] = await connection.execute('SELECT pago_sugerido, periodicidad FROM anticipos WHERE id = ?', [anticipo_id]);
                if (!(Number(datos[0].pago_sugerido) > 0) || !datos[0].periodicidad) {
                    throw errorHttp(400, 'No se pueden recalcular los pagos: el anticipo necesita un pago sugerido mayor que 0 y una periodicidad');
                }
            }

            // Eliminar el pago, acotado al anticipo del que se han leído sus datos (S-26)
            console.log('handlePaymentDeletion - Eliminando el pago ID: ' + pagoId + ' (anticipo ' + anticipo_id + ', importe ' + importe + ', estado ' + estado + ', redistribuir: ' + (redistribuir ? 'sí' : 'no') + ')');
            const [resultadoBaja] = await connection.execute('DELETE FROM anticipos_pagos WHERE id = ? AND anticipo_id = ?', [pagoId, anticipo_id]);
            if (resultadoBaja.affectedRows !== 1) {
                throw errorHttp(404, 'Pago con ID ' + pagoId + ' no encontrado');
            }

            // DC-38: el importe pendiente se deriva de los pagos pagados y sube solo al borrar un pagado
            const pendiente = await leerPendiente(connection, anticipo_id);

            // Completar el plan con el importe del pago eliminado: ajustar los pendientes hasta el sugerido y crear los pagos que falten (DC-12)
            let redistribuido = false;
            let pagosAjustados = 0;
            let pagosCreados = 0;
            if (redistribuir) {
                ({ pagosAjustados, pagosCreados } = await completarPlanTrasBorrado(connection, anticipo_id));
                redistribuido = pagosAjustados + pagosCreados > 0;
                if (redistribuido) {
                    console.log('handlePaymentDeletion - Importe ' + importe + ' colocado en el anticipo ' + anticipo_id + ': ' + pagosAjustados + ' pagos ajustados y ' + pagosCreados + ' pagos nuevos');
                } else {
                    console.log('handlePaymentDeletion - No había importe que colocar en el anticipo ' + anticipo_id + ': el plan ya cubre el importe pendiente');
                }
            }

            // El importe pendiente devuelto es el de antes del reparto: el reparto solo mueve importes entre pagos pendientes
            await cerrarCambioDePagos(connection, anticipo_id, usuarioId, bloqueo);
            return { pendiente, anticipoId: anticipo_id, redistribuido, pagosAjustados, pagosCreados };
        });
    } catch (error) {
        console.error('Error en handlePaymentDeletion:', error.status ? error.message : error);
        throw error;
    }
}

/**
 * Sustituye un pago por uno nuevo en una sola operación («Añadirlo en uno nuevo», F-25, F-27, DC-39).
 *
 * En una única transacción crea el pago nuevo (siempre pendiente) y borra el antiguo, sin repartir su importe: si el
 * pago nuevo no se puede crear, el antiguo se conserva. Antes eran dos peticiones y un fallo en la segunda dejaba
 * los dos pagos. Datos del pago nuevo: importe (mayor que 0), fecha (AAAA-MM-DD de calendario real, F-72), tipo (regular o extraordinario),
 * descripcion (opcional) y cuenta_destino_id. Devuelve el id del pago nuevo, el anticipo y el importe pendiente.
 */
async function sustituirPago(pagoId, datos, usuarioId = null) {
    usuarioId = usuarioId ?? null;
    try {
        const { importe, fecha, tipo = 'regular', descripcion = null, cuenta_destino_id } = datos ?? {};

        // F-69, F-72, F-76, DC-91: validación al inicio de la función, dentro del try y antes de enTransaccion
        validarSustitucionPago({ descripcion, importe, fecha, tipo, cuenta_destino_id });

        return await enTransaccion(null, async (connection) => {
            // Se localiza el anticipo del pago antiguo y se bloquea antes de crear o borrar nada
            const [duenio] = await connection.execute('SELECT anticipo_id FROM anticipos_pagos WHERE id = ?', [pagoId]);
            if (duenio.length === 0) {
                throw errorHttp(404, 'Pago con ID ' + pagoId + ' no encontrado');
            }
            const anticipo_id = duenio[0].anticipo_id;
            const bloqueo = await bloquearAnticipo(connection, anticipo_id);

            // S-26: el pago se vuelve a leer ya con el anticipo bloqueado y acotado a él. Si mientras se esperaba el
            // bloqueo otra petición lo borró o lo cambió de anticipo, no se crea el pago nuevo.
            const [pagoAntiguo] = await connection.execute('SELECT importe, estado FROM anticipos_pagos WHERE id = ? AND anticipo_id = ?', [pagoId, anticipo_id]);
            if (pagoAntiguo.length === 0) {
                throw errorHttp(404, 'Pago con ID ' + pagoId + ' no encontrado');
            }
            console.log('sustituirPago - Pago ' + pagoId + ' del anticipo ' + anticipo_id + ': importe ' + pagoAntiguo[0].importe + ', estado ' + pagoAntiguo[0].estado + ', autor ' + (usuarioId ?? 'sistema'));

            // Primero se crea el pago nuevo: si falla (por ejemplo, cuenta inexistente) no se ha borrado nada
            let resultadoAlta;
            try {
                [resultadoAlta] = await connection.execute('INSERT INTO anticipos_pagos (anticipo_id, importe, fecha, tipo, descripcion, estado, cuenta_destino_id, modificado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
                    anticipo_id,
                    Number(importe),
                    fecha,
                    tipo,
                    descripcion,
                    'pendiente',
                    Number(cuenta_destino_id),
                    usuarioId
                ]);
            } catch (error) {
                if (error.code === 'ER_NO_REFERENCED_ROW_2') {
                    throw errorHttp(400, 'La cuenta destino indicada no existe');
                }
                throw error;
            }

            // Después se borra el pago antiguo, acotado al anticipo, sin repartir su importe (S-26)
            const [resultadoBaja] = await connection.execute('DELETE FROM anticipos_pagos WHERE id = ? AND anticipo_id = ?', [pagoId, anticipo_id]);
            if (resultadoBaja.affectedRows !== 1) {
                throw errorHttp(404, 'Pago con ID ' + pagoId + ' no encontrado');
            }
            console.log('sustituirPago - Pago ' + pagoId + ' sustituido por el pago ' + resultadoAlta.insertId + ' en el anticipo ' + anticipo_id + ' (filas borradas: ' + resultadoBaja.affectedRows + '), autor ' + (usuarioId ?? 'sistema'));

            const pendiente = await leerPendiente(connection, anticipo_id);
            await cerrarCambioDePagos(connection, anticipo_id, usuarioId, bloqueo);
            return { pagoNuevoId: resultadoAlta.insertId, anticipoId: anticipo_id, pendiente };
        });
    } catch (error) {
        console.error('Error en sustituirPago:', error.status ? error.message : error);
        throw error;
    }
}

/**
 * Reparte el importe pendiente a partes iguales entre los pagos pendientes. Está exportada pero no la usa ninguna ruta.
 * Transacción y bloqueo del anticipo como el resto de operaciones compuestas (F-27, DC-39).
 */
async function recalculatePendingPayments(anticipoId, conexion = null) {
    return enTransaccion(conexion, async (connection) => {
        try {
            if (!(await bloquearAnticipo(connection, anticipoId))) {
                throw errorHttp(404, 'Anticipo con ID ' + anticipoId + ' no encontrado');
            }

            // Obtener los pagos pendientes del anticipo
            const [pendingPayments] = await connection.execute("SELECT id, importe FROM anticipos_pagos WHERE anticipo_id = ? AND estado = 'pendiente' ORDER BY fecha ASC, id ASC", [anticipoId]);

            if (pendingPayments.length === 0) {
                console.log('recalculatePendingPayments - No hay pagos pendientes para el anticipo ' + anticipoId);
                return;
            }

            // Calcular el importe pendiente del anticipo y repartir en céntimos exactos (F-80, DC-94)
            const [anticipo] = await connection.execute(SQL_ANTICIPO + ' WHERE a.id = ?', [anticipoId]);
            const importes = calcularRepartoEquitativo(anticipo[0].pendiente, pendingPayments.length);

            for (let i = 0; i < pendingPayments.length; i++) {
                await connection.execute('UPDATE anticipos_pagos SET importe = ?, modificado_por = NULL WHERE id = ?', [importes[i], pendingPayments[i].id]);
            }

            console.log('recalculatePendingPayments - Pagos pendientes recalculados para el anticipo ' + anticipoId);
        } catch (error) {
            console.error('Error en recalculatePendingPayments:', error.status ? error.message : error);
            throw error;
        }
    });
}

export { deleteAdvances, getAdvances, getPagos, getPeriodicidades, handlePaymentDeletion, pushAdvance, pushPago, recalculatePaymentPlan, recalculatePendingPayments, sustituirPago };
