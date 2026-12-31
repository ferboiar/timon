/**
 * Utilidades para la gestión de recibos en la base de datos
 *
 * Este módulo proporciona funciones para interactuar con las tablas 'recibos' y 'fechas_cargo'.
 * Incluye operaciones como obtener, crear, actualizar y eliminar recibos,
 * así como gestionar los filtros de búsqueda y validar valores permitidos.
 * Soporta filtrado por múltiples criterios como periodicidad, fecha, año, etc.
 *
 * @module db_utils
 */

import { hoyEnZona } from './db_ajustes.mjs';
import { getConnection } from './db_connection.mjs';
import { ErrorDeNegocio } from '../utils/errorDeNegocio.mjs';
import { esErrorDeReferencia, nombreDeIndiceDuplicado } from '../utils/catalogoErrores.mjs';
import { cambiaCargoPagado, cambiaDatosRecibo, fechasInformadas, normalizarConceptoRecibo, validarBorradoRecibo, validarLimpieza, validarRecibo } from '../utils/validacionRecibos.mjs';

const validFilters = ['periodicidad', 'fecha', 'año', 'concepto', 'categoria', 'estado', 'activo'];

/**
 * Tope de pasadas de la relectura con bloqueo de `bloquearCadenaDeRecibos` (F-61).
 * Nunca es un bucle sin cota: agotado el tope, la cascada termina y deja traza.
 */
const MAX_PASADAS = 3;

/**
 * Obtiene los recibos de la base de datos según los filtros proporcionados.
 * Si no se proporcionan filtros, devuelve todos los recibos.
 * Si se proporciona un filtro no válido, lanza un error.
 * Puede manejar rangos de fechas si el filtro 'fecha' contiene dos fechas separadas por la 'a'.
 * Ej.: http://127.0.0.1:3000/api/recibos?fecha=2024-09-01a2024-12-01
 * El filtro 'estado' admite uno o varios estados separados por comas (DC-01), validados contra el ENUM de fechas_cargo.
 * Ej.: http://127.0.0.1:3000/api/recibos?estado=pendiente,rechazado
 * @param {Object} filters - Filtros para aplicar a la consulta.
 * @returns {Array} - Lista de recibos que cumplen con los filtros.
 */
async function getRecibos(filters) {
    let connection;
    try {
        connection = await getConnection();
        let query = `
            SELECT r.*, c.nombre AS categoria, fc.id AS fc_id, fc.recibo_id, fc.fecha, fc.estado, fc.comentario, fc.importe AS importe_cargo, fc.modificado_por AS cargo_modificado_por,
                   r.activo AS recibo_activo
            FROM recibos r
            LEFT JOIN fechas_cargo fc ON r.id = fc.recibo_id
            LEFT JOIN categorias c ON r.categoria_id = c.id
            WHERE 1=1
        `;
        const params = [];


        // Eliminar el parámetro vscodeBrowserReqId si está presente
        delete filters.vscodeBrowserReqId;

        // Validar filtros antes de construir la consulta
        for (const key of Object.keys(filters)) {
            if (!validFilters.includes(key) && key !== 'fecha') {
                throw new ErrorDeNegocio(`Filtro no válido: ${key}. Filtros válidos: ${validFilters.join(', ')}`);
            }
        }

        // Construir la consulta basada en los filtros válidos
        // DC-01: `estado` admite uno o varios estados separados por comas («pendiente,rechazado» en los atrasados)
        const estadosDelFiltro = filters.estado === undefined || filters.estado === null ? null : String(filters.estado).split(',').map((estado) => estado.trim()).filter(Boolean);

        for (const [key, value] of Object.entries(filters)) {
            if (value !== undefined && value !== null) {
                // Cambiado para permitir valores false
                if (key === 'año') {
                    query += ' AND YEAR(fc.fecha) = ?';
                    params.push(value);
                } else if (key === 'fecha' && value.includes('a')) {
                    const [startDate, endDate] = value.split('a');
                    query += ' AND fc.fecha BETWEEN ? AND ?';
                    params.push(startDate, endDate);
                } else if (key === 'activo') {
                    // Convertir el valor a 1 o 0, independientemente de si viene como string, boolean o number
                    const numericValue = value === true || value === 'true' || value === 1 || value === '1' ? 1 : 0;
                    query += ' AND r.activo = ?';
                    params.push(numericValue);
                } else if (key === 'estado') {
                    // DC-01: la lista se valida contra el ENUM vivo y viaja como parámetros, nunca interpolada
                    const [columnasEstado] = await connection.execute("SHOW COLUMNS FROM fechas_cargo LIKE 'estado'");
                    const estadosValidos = columnasEstado[0].Type.match(/enum\((.*)\)/)[1].replace(/'/g, '').split(',');
                    const invalidos = estadosDelFiltro.filter((estado) => !estadosValidos.includes(estado));
                    if (estadosDelFiltro.length === 0 || invalidos.length > 0) {
                        throw new ErrorDeNegocio(`El estado del cargo debe ser uno de los siguientes: ${estadosValidos.join(', ')}.`);
                    }
                    query += ` AND fc.estado IN (${estadosDelFiltro.map(() => '?').join(',')})`;
                    params.push(...estadosDelFiltro);
                } else if (validFilters.includes(key)) {
                    query += ` AND ${key === 'estado' ? 'fc.' : 'r.'}${key} = ?`;
                    params.push(value);
                }
            }
        }


        const [rows] = await connection.execute(query, params);

        return rows;
    } catch (error) {
        console.error('API. Error al obtener los recibos:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

async function getValidValues(column, table = 'recibos') {
    let connection;
    try {
        connection = await getConnection();
        if (table === 'categorias') {
            const [rows] = await connection.execute(`SELECT nombre FROM categorias`);
            return rows.map((row) => row.nombre);
        } else {
            const [rows] = await connection.execute(`SHOW COLUMNS FROM ${table} LIKE '${column}'`);
            const enumValues = rows[0].Type.match(/enum\((.*)\)/)[1]
                .replace(/'/g, '')
                .split(',');
            return enumValues;
        }
    } catch (error) {
        console.error(`API. Error al obtener valores válidos para ${column} de la tabla ${table}:`, error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

/**
 * Genera las primeras N fechas de la secuencia anclada en la fecha inicial y la periodicidad (DC-16, F-12).
 * Cada fecha se calcula sumando un múltiplo de la periodicidad a la fecha inicial, sin arrastrar desvíos: si el día
 * no existe en el mes (el 31 en abril o el 29 de febrero en un año no bisiesto) se usa el último día de ese mes.
 * Opera solo con año, mes y día, sin objetos Date en hora local, así que no depende de la zona horaria del proceso (F-13).
 * A diferencia de generarFechasDelAnio, la serie puede cruzar de año.
 * @param {string} fechaInicial - Fecha inicial en formato YYYY-MM-DD
 * @param {string} periodicidad - mensual, bimestral, trimestral o anual
 * @param {number} cantidad - Número de fechas a generar
 * @returns {Array} - Fechas con estado pendiente y el comentario vacío (F-15)
 */
function generarFechasFuturas(fechaInicial, periodicidad, cantidad) {
    const mesesPorPeriodo = { mensual: 1, bimestral: 2, trimestral: 3, anual: 12 }[periodicidad];
    if (!mesesPorPeriodo) {
        throw new ErrorDeNegocio('Periodicidad no válida: ' + periodicidad + '.');
    }
    const [anio, mes, dia] = String(fechaInicial).split('-').map(Number);
    if (![anio, mes, dia].every(Number.isFinite)) {
        throw new ErrorDeNegocio('La fecha inicial debe estar en el formato YYYY-MM-DD.');
    }
    const dosCifras = (n) => String(n).padStart(2, '0');
    const fechas = [];
    for (let k = 0; k < cantidad; k++) {
        const mesesDesdeEnero = mes - 1 + k * mesesPorPeriodo;
        const anioCargo = anio + Math.floor(mesesDesdeEnero / 12);
        const mesCargo = (mesesDesdeEnero % 12) + 1;
        const ultimoDia = new Date(Date.UTC(anioCargo, mesCargo, 0)).getUTCDate();
        const diaCargo = Math.min(dia, ultimoDia);
        fechas.push({ fecha: anioCargo + '-' + dosCifras(mesCargo) + '-' + dosCifras(diaCargo), estado: 'pendiente', comentario: '' });
    }
    return fechas;
}

/**
 * Genera las fechas de cargo de un recibo que caen en el mismo año natural que su fecha inicial (DC-16).
 * La secuencia está anclada en el día y el mes de fechaInicial: cada fecha se calcula sumando un múltiplo
 * de la periodicidad a la fecha inicial, sin arrastrar desvíos. Si el día no existe en un mes
 * (por ejemplo el 31 en abril), se usa el último día de ese mes.
 * @param {string} fechaInicial - Fecha inicial en formato YYYY-MM-DD
 * @param {string} periodicidad - mensual, bimestral, trimestral o anual
 * @returns {Array} - Fechas con estado "pendiente", desde fechaInicial hasta el 31 de diciembre de su año
 */
function generarFechasDelAnio(fechaInicial, periodicidad) {
    const mesesPorPeriodo = { mensual: 1, bimestral: 2, trimestral: 3, anual: 12 }[periodicidad];
    if (!mesesPorPeriodo) {
        throw new ErrorDeNegocio(`Periodicidad no válida: ${periodicidad}.`);
    }
    const [anio, mes, dia] = String(fechaInicial).split('-').map(Number);
    const dosCifras = (n) => String(n).padStart(2, '0');
    const fechas = [];
    for (let k = 0; ; k++) {
        const mesesDesdeEnero = mes - 1 + k * mesesPorPeriodo;
        if (mesesDesdeEnero >= 12) break;
        const mesCargo = mesesDesdeEnero + 1;
        const ultimoDia = new Date(Date.UTC(anio, mesCargo, 0)).getUTCDate();
        const diaCargo = Math.min(dia, ultimoDia);
        fechas.push({ fecha: `${anio}-${dosCifras(mesCargo)}-${dosCifras(diaCargo)}`, estado: 'pendiente', comentario: '' });
    }
    return fechas;
}

/**
 * Importe que debe quedar guardado en un cargo (DC-15). Un cargo pagado (`cargado`) guarda siempre el suyo (el indicado,
 * el que ya tuviera o el del recibo); uno pendiente o `rechazado` (DC-01) solo si se ha personalizado: si coincide con
 * el del recibo, queda vacío y lo sigue. Al pasar de `cargado` a `pendiente` o `rechazado` se vacía.
 * @param {string} estado - Estado del cargo tras la operación
 * @param {Object|null} cargoActual - Fila actual de fechas_cargo, si existe
 * @param {Object} cargoPeticion - Cargo recibido en la petición
 * @param {number} importeRecibo - Importe del recibo
 * @returns {number|null}
 */
function importeDelCargo(estado, cargoActual, cargoPeticion, importeRecibo) {
    const indicado = cargoPeticion?.importe;
    if (indicado !== undefined && indicado !== null && indicado !== '') {
        const importeIndicado = Number(indicado);
        if (!Number.isFinite(importeIndicado) || importeIndicado < 0) {
            throw new ErrorDeNegocio('El importe del cargo debe ser un número positivo.');
        }
        // Pagado: el importe queda fijado. Pendiente: solo se guarda si difiere del importe del recibo
        if (estado === 'cargado') return importeIndicado;
        return importeIndicado === Number(importeRecibo) ? null : importeIndicado;
    }
    const importeActual = cargoActual && cargoActual.importe !== null && cargoActual.importe !== undefined ? Number(cargoActual.importe) : null;
    if (estado === 'cargado') return importeActual ?? importeRecibo;
    // Pendiente sin importe indicado: conserva el personalizado de un cargo que ya estaba pendiente; al volver desde «cargado» se vacía
    return cargoActual && cargoActual.estado !== 'cargado' ? importeActual : null;
}

/** Mes AAAA-MM de una fecha local. */
const mesDe = (hoy) => hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0');

/** Mensaje al borrar entero un recibo con pagados: cómo quitar solo lo demás, si lo hay, y cómo borrarlo todo (DC-101). */
const mensajeReciboConPagados = (haySinPagar, rol) =>
    'No se puede borrar un recibo con cargos pagados.' +
    (haySinPagar ? ' Para quitar solo lo que quedó sin pagar, desactívalo y usa «Limpiar cargos sin pagar» en «Inactivos».' : '') +
    (rol === 'admin' ? ' Para borrarlo entero, activa «Permitir editar/borrar recibos pagados» en Ajustes › Administrar recibos.' : ' Para borrarlo entero, pide a un administrador que lo haga.');

/** Mensaje de DC-21, que dice cómo seguir según quien lo recibe (DC-100). */
const mensajePagadoCerrado = (verbo, rol) =>
    `Un cargo pagado solo se puede ${verbo} durante el mes en que vence. ` +
    (rol === 'admin' ? 'Para hacerlo ahora, activa «Permitir editar/borrar recibos pagados» en Ajustes › Administrar recibos.' : 'Pide a un administrador que lo haga.');

/**
 * Bloquea en orden ascendente de id todos los eslabones de la cadena de un recibo (DC-75).
 *
 * `recibo_origen_id` es UNIQUE (migración 0002), así que la cadena es una lista enlazada: como mucho
 * un sucesor y un predecesor por eslabón. Se recorren los dos sentidos con dos CTE recursivos y
 * `UNION` (no `UNION ALL`) para que unos datos con ciclo no dejen la consulta en bucle.
 *
 * Los bloqueos se piden después de leer los ids y en orden ascendente: dos cascadas simultáneas sobre
 * la misma cadena los adquieren en el mismo orden y no se interbloquean.
 *
 * F-61: entre el CTE (lectura sin bloqueo) y el `FOR UPDATE` cabe un eslabón nuevo, el que inserta
 * `generar_recibos_anio` para el año siguiente. Por eso, tras bloquear, se releen con bloqueo los
 * hijos de lo último bloqueado (`WHERE recibo_origen_id IN (...) ORDER BY id FOR UPDATE`), como mucho
 * MAX_PASADAS veces: en snapshot una lectura normal no ve lo confirmado después de abrir la
 * transacción y ante un INSERT sin confirmar el bloqueo de `fk_recibos_origen` detiene al que lee
 * hasta su COMMIT, con lo que la relectura ve el eslabón y lo incorpora a la cascada.
 *
 * @returns {Promise<number[]>} Ids de la cadena, ascendentes y sin repetir.
 */
async function bloquearCadenaDeRecibos(connection, reciboId) {
    const [filas] = await connection.execute(
        `WITH RECURSIVE anteriores (id, recibo_origen_id) AS (
             SELECT id, recibo_origen_id FROM recibos WHERE id = ?
             UNION
             SELECT r.id, r.recibo_origen_id FROM recibos r JOIN anteriores a ON r.id = a.recibo_origen_id
         ), posteriores (id, recibo_origen_id) AS (
             SELECT id, recibo_origen_id FROM recibos WHERE id = ?
             UNION
             SELECT r.id, r.recibo_origen_id FROM recibos r JOIN posteriores p ON r.recibo_origen_id = p.id
         )
         SELECT id FROM anteriores UNION SELECT id FROM posteriores`,
        [reciboId, reciboId]
    );

    let ids = [...new Set(filas.map((fila) => Number(fila.id)))].sort((a, b) => a - b);
    const marcas = ids.map(() => '?').join(',');
    await connection.execute(`SELECT id FROM recibos WHERE id IN (${marcas}) ORDER BY id FOR UPDATE`, ids);

    // F-61: relectura con bloqueo de los sucesores que hayan entrado en el hueco, acotada al tope.
    let frontera = ids;
    for (let pasada = 1; pasada <= MAX_PASADAS && frontera.length > 0; pasada++) {
        const marcasFrontera = frontera.map(() => '?').join(',');
        const [sucesores] = await connection.execute(
            `SELECT id FROM recibos WHERE recibo_origen_id IN (${marcasFrontera}) ORDER BY id FOR UPDATE`,
            frontera
        );

        const nuevos = [...new Set(sucesores.map((fila) => Number(fila.id)))]
            .filter((id) => !ids.includes(id))
            .sort((a, b) => a - b);

        if (nuevos.length === 0) break;

        console.log(`recibos - privacidad en cascada: la relectura con bloqueo añadió ${nuevos.length} eslabón(es) a la cadena del recibo ${reciboId} (pasada ${pasada} de ${MAX_PASADAS})`);

        ids = [...ids, ...nuevos].sort((a, b) => a - b);
        frontera = nuevos;

        // Nunca se pasa del tope: si la cadena sigue creciendo, se deja traza y se termina aquí.
        if (pasada === MAX_PASADAS) {
            console.log(`recibos - privacidad en cascada: tope de ${MAX_PASADAS} pasadas alcanzado en la cadena del recibo ${reciboId}; quedan eslabones sin bloquear`);
        }
    }

    return ids;
}

/**
 * Aplica `es_privado` al resto de eslabones de la cadena (DC-75).
 *
 * Solo los del **mismo propietario** que el recibo abierto y solo los que cambian de valor: así no se
 * toca `modificado_por` ni `updated_at` de los que ya estaban en el valor pedido. Los recibos con el
 * mismo concepto pero sin enlace (`recibo_origen_id`) no forman parte de la lista y no se tocan.
 *
 * @returns {Promise<number>} Eslabones actualizados, sin contar el recibo abierto.
 */
async function aplicarPrivacidadEnCadena(connection, ids, reciboId, propietarioId, valor, usuarioId) {
    const otros = ids.filter((id) => Number(id) !== Number(reciboId));

    if (otros.length === 0) return 0;

    const marcas = otros.map(() => '?').join(',');
    const [resultado] = await connection.execute(
        `UPDATE recibos SET es_privado = ?, modificado_por = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id IN (${marcas}) AND propietario_id = ? AND es_privado <> ?`,
        [valor, usuarioId, ...otros, propietarioId, valor]
    );

    return resultado.affectedRows;
}

/**
 * Cambia la fecha de varios cargos de un recibo bloqueado. Primero las deja vacías y después pone las definitivas: solo
 * importa cómo queda el conjunto, no el orden (F-98). `fechas` es un Map de id de cargo a fecha.
 */
async function cambiarFechasDeCargos(connection, reciboId, fechas, usuarioId) {
    if (fechas.size === 0) return;
    // S-25: los cargos se leyeron con `recibo_id = ?`; los UPDATE lo repiten como defensa en profundidad
    await connection.query('UPDATE fechas_cargo SET fecha = NULL WHERE recibo_id = ? AND id IN (?)', [reciboId, [...fechas.keys()]]);
    for (const [cargoId, fecha] of fechas) {
        await connection.execute('UPDATE fechas_cargo SET fecha = ?, modificado_por = ? WHERE id = ? AND recibo_id = ?', [fecha, usuarioId, cargoId, reciboId]);
    }
}

/**
 * Inserta o actualiza un recibo en la base de datos con soporte para generación automática de fechas
 *
 * @param {number} id - El ID del recibo.
 * @param {string} concepto - El concepto del recibo.
 * @param {string} periodicidad - La periodicidad del recibo.
 * @param {number} importe - El importe del recibo.
 * @param {string} categoria - La categoría del recibo.
 * @param {Array} cargo - Un array de objetos que contiene fecha, estado y comentario.
 *                        En un alta necesita al menos una fecha, salvo en modo automático, que las genera desde fecha_inicial (DC-105).
 * @param {number} propietarioId - El ID del usuario propietario del recibo.
 * @param {number} cuenta_id - El ID de la cuenta asociada al recibo.
 * @param {string} fecha_inicial - La fecha inicial para generar automáticamente las fechas de cargo. Formato YYYY-MM-DD.
 * @param {string} modoFechas - El modo de manejo de fechas: 'auto' (generar automáticamente) o 'manual' (establecidas por el usuario).
 * @param {boolean} [permitirFueraDeAnio=false] - Si es true (la ruta solo lo activa para un administrador, DC-29), no se rechazan las fechas fuera del año natural del recibo (DC-14).
 * @param {boolean} [permitirPagados=false] - Si es true (la ruta solo lo activa para un administrador, DC-21), un cargo pagado se puede cambiar fuera del mes en que vence; si no, lanza un error con status 409 (F-91, DC-100).
 * @param {string} [rol=null] - Rol de quien guarda; solo decide qué consejo da ese mensaje.
 * @returns {{fechasReescritas: number, fechasConservadas: number}} - En modo automático sobre un recibo con fechas, cuántas fechas pendientes se reescribieron y cuántas se conservaron; en los demás casos, 0 y 0. Solo al reactivar un recibo inactivo que ya no se replicaba lleva además `replica`: si vuelve a hacerlo (DC-101).
 * @throws {Error} - Si falta algún parámetro obligatorio o si algún parámetro no es válido.
 */
async function pushRecibo(id, concepto, periodicidad, importe, categoria, cargo, propietarioId, cuenta_id, fecha_inicial, modoFechas, permitirFueraDeAnio = false, es_privado = null, usuarioId = null, permitirPagados = false, rol = null) {
    validarRecibo({ id, concepto, periodicidad, importe, categoria, cuenta_id, fecha_inicial, modoFechas, cargo });
    importe = Number(importe); // DC-97: se guarda el número validado
    // S-01/DC-48: null conserva la privacidad en la edición; 0 pública; 1 solo propietario y admin
    const valorPrivado = es_privado === undefined || es_privado === null || es_privado === '' ? null : Number(es_privado) === 1 ? 1 : 0;
    usuarioId = usuarioId ?? null;

    if (!propietarioId) {
        throw new ErrorDeNegocio('Faltan campos obligatorios: propietario (usuario no identificado).');
    }

    // Manejar validaciones específicas según el modo de fechas
    if (modoFechas === 'auto') {
        if (!fecha_inicial) {
            throw new ErrorDeNegocio('En modo automático, fecha_inicial es obligatorio.');
        }
    } else if (modoFechas === 'manual') {
        if (!cargo || cargo.length === 0) {
            throw new ErrorDeNegocio('En modo manual, cargo es obligatorio y debe contener al menos un elemento.');
        }
    } else {
        // Modo no especificado, usar validación tradicional
        // Si es un nuevo recibo y no se proporcionan fechas, verificar que se proporcione fecha_inicial
        if (!id && (!cargo || cargo.length === 0) && !fecha_inicial) {
            throw new ErrorDeNegocio('Para un nuevo recibo, se debe proporcionar cargo o fecha_inicial.');
        }
    }

    // Obtener valores válidos desde la base de datos
    const validCategorias = await getValidValues('nombre', 'categorias');
    const validPeriodicidades = await getValidValues('periodicidad');
    const validEstados = await getValidValues('estado', 'fechas_cargo');

    // DC-14: un recibo es de un año natural; todas sus fechas caen en el año del recibo (DC-29: un administrador puede saltarse la regla)
    const textoDeFecha = (valor) => (valor instanceof Date && !Number.isNaN(valor.getTime()) ? valor.toISOString() : String(valor ?? ''));
    const anioDeFecha = (valor) => {
        const texto = textoDeFecha(valor);
        return texto.length >= 10 && texto[4] === '-' && texto[7] === '-' ? Number(texto.slice(0, 4)) : NaN;
    };
    const rechazarFechasFueraDelAnio = (anio, fechas) => {
        const fuera = fechas.filter((f) => Number.isFinite(anioDeFecha(f)) && anioDeFecha(f) !== anio).map((f) => textoDeFecha(f).slice(0, 10));
        if (fuera.length === 0) return;
        if (permitirFueraDeAnio) {
            console.log(`pushRecibo - Recibo ${id ?? 'nuevo'}: fechas fuera del año ${anio} admitidas por permitirFueraDeAnio: ${fuera.join(', ')}`);
            return;
        }
        console.log(`pushRecibo - Recibo ${id ?? 'nuevo'}: fechas fuera del año ${anio}: ${fuera.join(', ')}`);
        throw new ErrorDeNegocio(`Todas las fechas de un recibo deben ser del año ${anio} (DC-14). Fuera de ese año: ${fuera.join(', ')}. Para otro año se usa otro recibo.`);
    };

    // DC-31/F-44: el concepto se guarda en minúsculas; la pantalla lo capitaliza al mostrarlo
    const conceptoOriginal = concepto;
    concepto = normalizarConceptoRecibo(concepto);
    if (conceptoOriginal !== concepto) {
        console.log(`pushRecibo - Concepto normalizado a minúsculas: ${JSON.stringify(conceptoOriginal)} -> ${JSON.stringify(concepto)}`);
    }
    if (!validPeriodicidades.includes(periodicidad)) {
        throw new ErrorDeNegocio(`La periodicidad debe ser una de las siguientes: ${validPeriodicidades.join(', ')}.`);
    }
    if (!validCategorias.includes(categoria)) {
        throw new ErrorDeNegocio(`La categoría debe ser una de las siguientes: ${validCategorias.join(', ')}.`);
    }

    // Determinar si necesitamos generar fechas automáticamente
    const generarFechasAutomaticamente = modoFechas === 'auto' || !cargo || cargo.length === 0;

    // Preparar el array de fechas de cargo a procesar
    let fechasCargo = cargo;

    // Resultado que se devuelve a la ruta: fechas pendientes reescritas y fechas conservadas (modo automático)
    const resultadoFechas = { fechasReescritas: 0, fechasConservadas: 0 };

    // DC-14: fechas que fija el usuario (en automático las genera el servidor dentro del año de fecha_inicial)
    const fechasManuales = generarFechasAutomaticamente ? [] : fechasInformadas(cargo);
    const hoy = await hoyEnZona(); // DC-25: el mes y el año en curso son los de la zona de los ajustes
    const mesActual = mesDe(hoy);
    const anioActual = hoy.getFullYear();
    if (!id) {
        const anioDelAlta = fecha_inicial ? anioDeFecha(fecha_inicial) : anioDeFecha(fechasManuales[0]);
        if (Number.isFinite(anioDelAlta)) rechazarFechasFueraDelAnio(anioDelAlta, fechasManuales);
        if (anioDelAlta < anioActual) throw new ErrorDeNegocio(`No se puede crear un recibo de ${anioDelAlta}: ese ejercicio está cerrado.`); // DC-119
    }

    // Si estamos en modo automático, generar nuevas fechas
    if (generarFechasAutomaticamente && fecha_inicial) {
        // Generar las nuevas fechas
        fechasCargo = generarFechasDelAnio(fecha_inicial, periodicidad); // DC-16: solo hasta el 31 de diciembre del año de fecha_inicial
    } else {
        // En modo manual, validar el array de cargo proporcionado
        // Filtrar elementos del array cargo que tienen fecha como null; al editar uno guardado, sin fecha se actualiza el resto
        fechasCargo = cargo.filter((c) => c.fecha !== null || (id && c.id));

        // Validar cada elemento del array
        for (const c of fechasCargo) {
            if (c.estado && !validEstados.includes(c.estado)) {
                throw new ErrorDeNegocio(`El estado del cargo debe ser uno de los siguientes: ${validEstados.join(', ')}.`);
            }
        }
    }

    // DC-118: «activo» es del recibo y solo cuenta el del primer elemento; null si no llega
    const activoPedido = cargo?.[0]?.activo === undefined || cargo[0].activo === null ? null : cargo[0].activo ? 1 : 0;

    let connection;
    try {
        connection = await getConnection();
        await connection.beginTransaction();

        if (id) {
            // Comprobar si el recibo ya existe
            const [existingRecibo] = await connection.execute('SELECT * FROM recibos WHERE id = ?', [id]);

            // DC-14: el recibo es del año de su fecha_inicial guardada; ni su fecha_inicial ni sus fechas pueden salir de ese año
            const [[anioGuardado]] = await connection.execute('SELECT COALESCE(YEAR(r.fecha_inicial), (SELECT YEAR(MIN(fc.fecha)) FROM fechas_cargo fc WHERE fc.recibo_id = r.id)) AS anio FROM recibos r WHERE r.id = ?', [id]);
            const anioRecibo = Number(anioGuardado?.anio) || (fecha_inicial ? anioDeFecha(fecha_inicial) : anioDeFecha(fechasManuales[0]));
            if (Number.isFinite(anioRecibo)) {
                rechazarFechasFueraDelAnio(anioRecibo, [...(fecha_inicial ? [fecha_inicial] : []), ...fechasManuales]);
            }

            if (existingRecibo.length > 0) {
                // DC-75: si se envía privacidad se bloquea la cadena completa ANTES de escribir. Los
                // bloqueos se piden en orden ascendente de id (ver bloquearCadenaDeRecibos), así que
                // dos cascadas simultáneas no se interbloquean.
                const cadena = valorPrivado === null ? [] : await bloquearCadenaDeRecibos(connection, id);

                // Relectura con bloqueo del recibo abierto. Es la lectura autoritativa de DC-75 (la de
                // arriba no ve lo que otra transacción haya confirmado después de abrir la nuestra) y,
                // además, refresca la versión de la fila antes del UPDATE: sin ella, una modificación
                // concurrente ya confirmada hacía que el UPDATE fallara con ER_CHECKREAD («Record has
                // changed since last read»).
                const [[actual]] = await connection.execute('SELECT es_privado, propietario_id, importe, activo, concepto, periodicidad, categoria_id, cuenta_id, fecha_inicial FROM recibos WHERE id = ? FOR UPDATE', [id]);
                if (!actual) throw new ErrorDeNegocio('El recibo con el ID especificado no existe.', 404); // Borrado mientras se esperaba el bloqueo
                const propietarioGuardado = actual.propietario_id ?? null;

                // DC-20, DC-119: de un ejercicio cerrado solo cambian los cargos sin pagar, el activo y la privacidad. No hay permiso que lo salte
                const anioDelRecibo = Number(String(actual.fecha_inicial ?? anioRecibo).slice(0, 4));
                if (anioDelRecibo < anioActual) {
                    const [[pedida]] = await connection.execute('SELECT id FROM categorias WHERE nombre = ?', [categoria]);
                    const anadeCargos = cargo?.some((c) => c.fecha && c.fecha !== '1970-01-01' && !c.id);
                    if (modoFechas === 'auto' || anadeCargos || cambiaDatosRecibo(actual, { concepto, periodicidad, importe, categoria_id: pedida?.id, cuenta_id, fecha_inicial })) {
                        throw new ErrorDeRecibo(`El ejercicio ${anioDelRecibo} está cerrado: solo se pueden cambiar los cargos sin pagar y activar o desactivar el recibo.`, 409);
                    }
                } else if (fecha_inicial && anioDeFecha(fecha_inicial) < anioActual) {
                    throw new ErrorDeNegocio(`No se puede pasar el recibo a ${anioDeFecha(fecha_inicial)}: ese ejercicio está cerrado.`);
                }

                // DC-21, DC-100: importe que se guarda en un cargo existente. Un pagado de otro mes no puede cambiar y conserva el suyo, aunque esté vacío
                const importeProtegido = (guardado, nuevo) => {
                    if (guardado.estado === 'cargado' && guardado.fecha.slice(0, 7) !== mesActual) {
                        if (!cambiaCargoPagado(guardado, nuevo, actual.importe)) return guardado.importe;
                        if (!permitirPagados) throw new ErrorDeRecibo(mensajePagadoCerrado('cambiar', rol), 409);
                        console.log(`recibos - edición de pagado fuera de su mes: recibo ${id}, cargo ${guardado.id} del ${guardado.fecha}, con permitirPagados`);
                    }
                    return importeDelCargo(nuevo.estado, guardado, nuevo, importe);
                };

                let cambiaPrivacidad = false;
                if (valorPrivado !== null) {
                    const privacidadGuardada = Number(actual?.es_privado) === 1 ? 1 : 0;
                    cambiaPrivacidad = valorPrivado !== privacidadGuardada;
                }

                // Si se proporcionó una nueva fecha_inicial, actualizarla
                if (fecha_inicial) {
                    // Actualizar recibo existente con la nueva fecha_inicial
                    await connection.execute('UPDATE recibos SET concepto = ?, periodicidad = ?, importe = ?, categoria_id = (SELECT id FROM categorias WHERE nombre = ?), cuenta_id = ?, fecha_inicial = ?, es_privado = COALESCE(?, es_privado), modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
                        concepto,
                        periodicidad,
                        importe,
                        categoria,
                        cuenta_id,
                        fecha_inicial,
                        valorPrivado,
                        usuarioId,
                        id
                    ]);
                } else {
                    // Actualizar recibo existente sin cambiar fecha_inicial
                    await connection.execute('UPDATE recibos SET concepto = ?, periodicidad = ?, importe = ?, categoria_id = (SELECT id FROM categorias WHERE nombre = ?), cuenta_id = ?, es_privado = COALESCE(?, es_privado), modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
                        concepto,
                        periodicidad,
                        importe,
                        categoria,
                        cuenta_id,
                        valorPrivado,
                        usuarioId,
                        id
                    ]);
                }

                // DC-75: el resto de eslabones de la cadena con el mismo propietario toman el valor pedido
                if (cambiaPrivacidad) {
                    const eslabones = await aplicarPrivacidadEnCadena(connection, cadena, id, propietarioGuardado, valorPrivado, usuarioId);
                    console.log(`recibos - privacidad en cascada: recibo ${id} a ${valorPrivado}, ${eslabones} eslabón(es) actualizados`);
                }

                // F-98: las fechas se cambian al final y juntas; una a una, un intercambio chocaría a mitad con el índice único
                const fechasNuevas = new Map();
                const altas = [];

                // Si estamos en modo automático y tenemos ID de recibo y fecha_inicial, manejamos de forma especial
                if (modoFechas === 'auto' && id && fecha_inicial) {
                    // Obtener todas las fechas de cargo existentes para este recibo
                    const [existingFechas] = await connection.execute('SELECT * FROM fechas_cargo WHERE recibo_id = ? ORDER BY fecha ASC FOR UPDATE', [id]);

                    // Si hay fechas existentes, actualizarlas con las nuevas fechas generadas
                    if (existingFechas.length > 0) {
                        // Generar nuevas fechas basadas en fecha_inicial y periodicidad
                        const nuevasFechas = generarFechasFuturas(fecha_inicial, periodicidad, existingFechas.length);

                        // DC-14: las fechas pendientes que se reescribirían no pueden salir del año del recibo
                        if (Number.isFinite(anioRecibo)) {
                            rechazarFechasFueraDelAnio(anioRecibo, existingFechas.map((f, i) => (f.estado === 'pendiente' ? nuevasFechas[i].fecha : null)).filter(Boolean));
                        }

                        // Solo se reescriben las fechas pendientes; las cargadas y las rechazadas se conservan (F-04, DC-11, DC-01)
                        const formatear = (f) => (f instanceof Date ? f.toISOString().split('T')[0] : String(f));
                        let reescritas = 0;
                        let conservadas = 0;
                        for (let i = 0; i < existingFechas.length; i++) {
                            const actual = existingFechas[i];
                            if (actual.estado !== 'pendiente') {
                                conservadas++;
                                console.log(`pushRecibo - Recibo ${id}: fecha ${formatear(actual.fecha)} (fechas_cargo ${actual.id}) conservada por estar ${actual.estado}`);
                                continue;
                            }
                            if (formatear(actual.fecha) === nuevasFechas[i].fecha) {
                                console.log(`pushRecibo - Recibo ${id}: fecha ${nuevasFechas[i].fecha} (fechas_cargo ${actual.id}) sin cambios`);
                                continue;
                            }
                            fechasNuevas.set(actual.id, nuevasFechas[i].fecha);
                            reescritas++;
                            console.log(`pushRecibo - Recibo ${id}: fecha ${formatear(actual.fecha)} -> ${nuevasFechas[i].fecha} (fechas_cargo ${actual.id})`);
                        }
                        resultadoFechas.fechasReescritas = reescritas;
                        resultadoFechas.fechasConservadas = conservadas;
                        console.log(`pushRecibo - Recibo ${id}: modo automático, ${reescritas} fechas reescritas y ${conservadas} conservadas`);
                    } else {
                        // Si no hay fechas existentes, crear nuevas
                        for (const c of fechasCargo) {
                            await connection.execute('INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario, modificado_por) VALUES (?, ?, ?, ?, ?)', [id, c.fecha, c.estado, c.comentario || '', usuarioId]);
                        }
                    }
                } else {
                    // Modo manual: Actualizar fechas de cargo de manera tradicional
                    for (const c of cargo) {

                        // Si tiene ID pero no fecha, podría ser una actualización de solo comentario o estado
                        if (!c.fecha && c.id) {
                            try {
                                // Obtener los datos actuales para preservar la fecha. S-25: acotada al recibo que se guarda
                                const [existingCargo] = await connection.execute('SELECT * FROM fechas_cargo WHERE id = ? AND recibo_id = ? FOR UPDATE', [c.id, id]);

                                if (existingCargo.length === 0) {
                                    // S-25: el id llega en el cuerpo; un cargo de otro recibo no se lee ni se escribe
                                    console.log(`pushRecibo - Recibo ${id}: cargo ${c.id} rechazado por no pertenecer al recibo`);
                                    throw new ErrorDeNegocio('El cargo indicado no pertenece a este recibo.');
                                }

                                // Usar los valores existentes para los campos no proporcionados
                                const estado = c.estado !== undefined ? c.estado : existingCargo[0].estado;
                                const comentario = c.comentario ?? existingCargo[0].comentario; // DC-109: solo '' lo borra

                                const importeCargo = importeProtegido(existingCargo[0], { estado, comentario, importe: c.importe, fecha: existingCargo[0].fecha });
                                // La fecha no se toca: el UPDATE no la incluye y se conserva la guardada. S-25: acotado al recibo
                                await connection.execute('UPDATE fechas_cargo SET estado = ?, comentario = ?, importe = ?, modificado_por = ? WHERE id = ? AND recibo_id = ?', [estado, comentario, importeCargo, usuarioId, c.id, id]);
                            } catch (error) {
                                if (!(error instanceof ErrorDeNegocio)) console.error('API: ERROR en actualización parcial:', error.message);
                                throw error;
                            }
                            continue;
                        }

                        if (!c.fecha) {
                            continue; // Ignorar elementos sin fecha para nuevos cargos
                        }

                        ////const f = new Date(c.fecha);
                        //const fechaLocal = new Date(f.getTime() - f.getTimezoneOffset() * 60000);
                        ////const fecha = new Date(f).toISOString().split('T')[0]; // Convertir fecha al formato YYYY-MM-DD

                        const fecha = c.fecha;

                        // Validar fecha antes de procesar (evitar fechas como 1970-01-01)
                        if (fecha === '1970-01-01') {
                            continue; // Ignorar fechas inválidas
                        }

                        const estado = c.estado === '' ? 'pendiente' : c.estado; // Si estado está vacío, se considera 'pendiente'

                        if (c.id) {
                            try {
                                // Actualizar si existe. S-25: acotada al recibo que se guarda
                                const [existingCargo] = await connection.execute('SELECT * FROM fechas_cargo WHERE id = ? AND recibo_id = ? FOR UPDATE', [c.id, id]);

                                if (existingCargo.length === 0) {
                                    // S-25: el id llega en el cuerpo; un cargo de otro recibo no se lee ni se escribe
                                    console.log(`pushRecibo - Recibo ${id}: cargo ${c.id} rechazado por no pertenecer al recibo`);
                                    throw new ErrorDeNegocio('El cargo indicado no pertenece a este recibo.');
                                }

                                // Realizar la actualización

                                // DC-109: sin comentario se conserva el guardado; '' lo borra
                                const comentarioFinal = c.comentario ?? existingCargo[0].comentario;

                                // DC-15: al pagar se fija el importe del cargo; al volver a pendiente se vacía
                                const importeCargo = importeProtegido(existingCargo[0], { estado, comentario: comentarioFinal, importe: c.importe, fecha });
                                // DC-119: ni el permiso de DC-29 saca un cargo del año de un recibo cerrado. Uno que ya estaba fuera se puede pagar o devolver a su año
                                if (anioDelRecibo < anioActual && fecha !== existingCargo[0].fecha && anioDeFecha(fecha) !== anioDelRecibo) {
                                    throw new ErrorDeRecibo(`El ejercicio ${anioDelRecibo} está cerrado: sus cargos no pueden pasar a otro año.`, 409);
                                }
                                const [updateResult] = await connection.execute('UPDATE fechas_cargo SET estado = ?, comentario = ?, importe = ?, modificado_por = ? WHERE id = ? AND recibo_id = ?', [estado, comentarioFinal, importeCargo, usuarioId, c.id, id]);
                                // Si el mismo cargo llega dos veces, vale la última
                                if (existingCargo[0].fecha === fecha) fechasNuevas.delete(existingCargo[0].id);
                                else fechasNuevas.set(existingCargo[0].id, fecha);

                                // Verificar que la actualización fue efectiva
                                if (updateResult.affectedRows === 0) {
                                    console.error('API: ¡ADVERTENCIA! La actualización no afectó ninguna fila');
                                }
                            } catch (error) {
                                if (!(error instanceof ErrorDeNegocio)) console.error('API: ERROR en actualización de fecha_cargo:', error.message);
                                throw error; // Re-lanzar para manejo en nivel superior
                            }
                        } else {
                            // Insertar si no existe
                            altas.push([id, fecha, estado, c.comentario || '', importeDelCargo(estado, null, c, importe), usuarioId]);
                        }
                    }
                }

                await cambiarFechasDeCargos(connection, id, fechasNuevas, usuarioId);
                for (const alta of altas) {
                    await connection.execute('INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario, importe, modificado_por) VALUES (?, ?, ?, ?, ?, ?)', alta);
                }

                // Sin un valor pedido, el recibo sigue como estuviera, aunque el formulario sea anterior al cambio (F-97)
                if (activoPedido !== null && activoPedido !== actual.activo) {
                    await connection.execute('UPDATE recibos SET activo = ? WHERE id = ?', [activoPedido, id]);
                    console.log(`recibos - activo: recibo ${id} pasa a ${activoPedido ? 'activo' : 'inactivo'}`);

                    // DC-102: un recibo inactivo no se copiaba. Al reactivarlo vuelve a copiarse, salvo que sea de un año anterior: nacerían cargos atrasados
                    const [posteriores] = await connection.execute('SELECT id FROM recibos WHERE recibo_origen_id = ?', [id]);
                    if (activoPedido && posteriores.length === 0) {
                        resultadoFechas.replica = anioRecibo >= Number(mesActual.slice(0, 4));
                        await connection.execute('UPDATE recibos SET replicar = ? WHERE id = ?', [resultadoFechas.replica ? 1 : 0, id]);
                        console.log(`recibos - reactivación: recibo ${id} de ${anioRecibo}, ${resultadoFechas.replica ? 'vuelve a replicarse' : 'sigue sin replicarse'}`);
                    }
                }
            } else {
                throw new ErrorDeNegocio('El recibo con el ID especificado no existe.', 404);
            }
        } else {
            // Insertar nuevo recibo
            let query = 'INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, propietario_id, cuenta_id, es_privado, modificado_por, activo';
            let valuesPart = 'VALUES (?, ?, ?, (SELECT id FROM categorias WHERE nombre = ?), ?, ?, COALESCE(?, 0), ?, ?';
            let params = [concepto, periodicidad, importe, categoria, propietarioId, cuenta_id, valorPrivado, usuarioId, activoPedido ?? 1];

            // Si se proporcionó fecha_inicial, incluirla en la consulta
            if (fecha_inicial) {
                query += ', fecha_inicial)';
                valuesPart += ', ?)';
                params.push(fecha_inicial);
            } else if (cargo && cargo.length > 0) {
                // Si no se proporcionó fecha_inicial pero sí cargo, usar la primera fecha informada, en el orden de la lista
                query += ', fecha_inicial)';
                valuesPart += ', ?)';
                params.push(fechasManuales[0]);
            } else {
                query += ')';
                valuesPart += ')';
            }

            const [result] = await connection.execute(query + ' ' + valuesPart, params);
            const newReciboId = result.insertId;


            // Determinar si necesitamos generar fechas automáticamente o usar las fechas de cargo proporcionadas
            if (modoFechas === 'auto' && fecha_inicial) {
                // Generar las nuevas fechas
                const fechasAutomaticas = generarFechasDelAnio(fecha_inicial, periodicidad); // DC-16

                // Insertar las fechas generadas automáticamente
                for (const c of fechasAutomaticas) {
                    await connection.execute('INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario, modificado_por) VALUES (?, ?, ?, ?, ?)', [newReciboId, c.fecha, c.estado, c.comentario, usuarioId]);
                }
            } else if (cargo && cargo.length > 0) {
                // Insertar fechas de cargo proporcionadas manualmente
                for (const c of cargo) {
                    if (!c.fecha) {
                        continue; // Ignorar elementos sin fecha
                    }

                    const estado = c.estado === '' ? 'pendiente' : c.estado;

                    ////const f = new Date(c.fecha);
                    //const fechaLocal = new Date(f.getTime() - f.getTimezoneOffset() * 60000);
                    ////const fecha = new Date(f).toISOString().split('T')[0]; // Convertir fecha al formato YYYY-MM-DD

                    const fecha = c.fecha;

                    // Validar fecha antes de insertar (evitar fechas como 1970-01-01)
                    if (fecha === '1970-01-01') {
                        continue; // Ignorar fechas inválidas
                    }

                    await connection.execute('INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario, importe, modificado_por) VALUES (?, ?, ?, ?, ?, ?)', [newReciboId, fecha, estado, c.comentario || '', importeDelCargo(estado, null, c, importe), usuarioId]);
                }
            }
        }

        await connection.commit();
        return resultadoFechas;
    } catch (error) {
        if (connection) await connection.rollback();
        console.error('API. Error al insertar o actualizar el recibo: ', error);
        if (error.code === 'ER_NO_REFERENCED_ROW_2' && String(error.message).includes('fk_recibos_cuenta')) {
            throw new ErrorDeNegocio('La cuenta indicada no existe');
        }
        if (nombreDeIndiceDuplicado(error) === 'uq_fechas_cargo_recibo_fecha') {
            // MariaDB nombra los valores repetidos: «Duplicate entry '12-2027-03-05'»
            const [, anio, mes, dia] = String(error.message).match(/(\d{4})-(\d{2})-(\d{2})'/);
            throw new ErrorDeNegocio(`El recibo ya tiene un cargo el ${dia}/${mes}/${anio}.`, 400);
        }
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

/** Error con código HTTP asociado, para que la ruta responda con el estado adecuado. */
class ErrorDeRecibo extends ErrorDeNegocio {
    constructor(mensaje, status = 400) {
        super(mensaje, status);
        this.name = 'ErrorDeRecibo';
    }
}

/**
 * Borra un recibo que ya no tiene cargos, dentro de la transacción de quien llama (DC-18): 409 si tiene uno posterior, y
 * su origen queda con replicar = 0 para que el evento anual no lo recree.
 */
async function borrarReciboSinCargos(connection, id, reciboOrigenId, usuarioId) {
    const [sucesores] = await connection.execute('SELECT id FROM recibos WHERE recibo_origen_id = ?', [id]);
    if (sucesores.length > 0) {
        throw new ErrorDeRecibo('No se puede borrar un recibo que tiene recibos de años posteriores.', 409);
    }

    const [result] = await connection.execute('DELETE FROM recibos WHERE id = ?', [id]);
    if (reciboOrigenId) {
        await connection.execute('UPDATE recibos SET replicar = 0, modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [usuarioId, reciboOrigenId]);
    }
    return result.affectedRows > 0;
}

/**
 * Elimina un recibo completo o solo una fecha de cargo (DC-18).
 * - Con fecha solo se borra ese cargo, sea cual sea la periodicidad; si era el último, también el recibo.
 * - Si lo que se borra tiene cargos pagados, o el recibo tiene recibos de años posteriores, lanza un error con status 409.
 *   Excepción: un cargo pagado suelto sí se puede borrar durante el mes en que vence (para rectificar); fuera de ese mes, antes o después, está cerrado.
 *   Con forzar = true (opción de sesión del administrador, DC-21) también se pueden borrar los cargos pagados de otros meses. El rol solo decide qué consejo da el mensaje (DC-100).
 * - Al borrar un recibo que procede de otro, el origen queda con replicar = 0 para que el evento anual no lo recree.
 * - Si el recibo no tiene ningún cargo en la fecha pedida, lanza un 404 y no escribe nada (F-87).
 * @returns {boolean} - false si el recibo no existe
 */
async function deleteRecibo(id, fecha, periodicidad, hoy, forzar = false, usuarioId = null, rol = null) {
    validarBorradoRecibo({ id, fecha });
    let connection;
    usuarioId = usuarioId ?? null;
    try {
        connection = await getConnection();
        await connection.beginTransaction();

        hoy = hoy ?? (await hoyEnZona());
        const [recibos] = await connection.execute('SELECT id, recibo_origen_id FROM recibos WHERE id = ? FOR UPDATE', [id]);
        if (recibos.length === 0) {
            await connection.rollback();
            return false;
        }
        const reciboOrigenId = recibos[0].recibo_origen_id;

        const soloUnaFecha = Boolean(fecha);
        const filtroFecha = soloUnaFecha ? ' AND fecha = ?' : '';
        const parametros = soloUnaFecha ? [id, fecha] : [id];

        // Se bloquean todos los que se van a borrar, no solo los pagados: así ninguno puede pagarse antes del DELETE (DC-101)
        const [afectados] = await connection.execute(`SELECT estado, fecha FROM fechas_cargo WHERE recibo_id = ?${filtroFecha} FOR UPDATE`, parametros);
        const pagados = afectados.filter((c) => c.estado === 'cargado');
        if (!forzar && pagados.length > 0 && !(soloUnaFecha && fecha.slice(0, 7) === mesDe(hoy))) {
            throw new ErrorDeRecibo(soloUnaFecha ? mensajePagadoCerrado('borrar', rol) : mensajeReciboConPagados(pagados.length < afectados.length, rol), 409);
        }

        const [cargos] = await connection.execute(`DELETE FROM fechas_cargo WHERE recibo_id = ?${filtroFecha}`, parametros);
        if (soloUnaFecha && cargos.affectedRows === 0) {
            throw new ErrorDeRecibo('El recibo no tiene ningún cargo en esa fecha.', 404);
        }

        if (soloUnaFecha) {
            const [[restantes]] = await connection.execute('SELECT COUNT(*) AS total FROM fechas_cargo WHERE recibo_id = ?', [id]);
            if (Number(restantes.total) > 0) {
                await connection.execute('UPDATE recibos SET modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [usuarioId, id]);
                await connection.commit();
                return true;
            }
        }

        const borrado = await borrarReciboSinCargos(connection, id, reciboOrigenId, usuarioId);
        await connection.commit();
        return borrado;
    } catch (error) {
        if (connection) await connection.rollback();
        if (esErrorDeReferencia(error)) {
            throw new ErrorDeRecibo('No se puede borrar el recibo porque tiene datos asociados.', 409);
        }
        if (error.status !== 409) console.error('API. Error al eliminar el recibo: ', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

/**
 * Limpia un recibo inactivo (F-89, DC-101): borra los cargos sin pagar y conserva siempre los pagados. No hay permiso que lo
 * cambie; para borrar pagados está `deleteRecibo`. Si no hay ninguno pagado, borra el recibo entero.
 * - Solo actúa si `cargos` (id, estado y fecha de todos los del recibo) coincide con lo guardado: es lo que anunció el aviso.
 * - El recibo que se conserva queda con replicar = 0, para que la generación anual no lo copie.
 * @returns {{borrados: number, conservados: number, fechasConservadas: string[], reciboEliminado: boolean}}
 * @throws {Error} - Con status 404 si no existe, o 409 si ha cambiado, está activo, no hay nada que limpiar o tendría que borrarse y tiene uno posterior
 */
async function limpiarSinPagar(id, cargos, usuarioId = null) {
    validarLimpieza({ id, cargos });
    const huella = (lista) => lista.map((c) => `${Number(c.id)} ${c.fecha} ${c.estado}`).sort().join(', ');
    let connection;
    try {
        connection = await getConnection();
        await connection.beginTransaction();

        const [[recibo]] = await connection.execute('SELECT recibo_origen_id, activo FROM recibos WHERE id = ? FOR UPDATE', [id]);
        if (!recibo) throw new ErrorDeRecibo('No se ha encontrado el registro.', 404);

        const [actuales] = await connection.execute('SELECT id, fecha, estado FROM fechas_cargo WHERE recibo_id = ? ORDER BY fecha, id FOR UPDATE', [id]);
        if (huella(actuales) !== huella(cargos)) throw new ErrorDeRecibo('El recibo ha cambiado. Revisa los cargos y vuelve a intentarlo.', 409);
        if (recibo.activo) throw new ErrorDeRecibo('El recibo tiene cargos activos. Desactívalo entero antes de limpiarlo.', 409);

        const pagados = actuales.filter((c) => c.estado === 'cargado');
        const sinPagar = actuales.filter((c) => c.estado !== 'cargado');
        if (sinPagar.length === 0) throw new ErrorDeRecibo('El recibo no tiene cargos sin pagar: no hay nada que limpiar.', 409);

        await connection.execute("DELETE FROM fechas_cargo WHERE recibo_id = ? AND estado <> 'cargado'", [id]);
        const reciboEliminado = pagados.length === 0;
        if (reciboEliminado) await borrarReciboSinCargos(connection, id, recibo.recibo_origen_id, usuarioId);
        else await connection.execute('UPDATE recibos SET replicar = 0, modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [usuarioId, id]);

        await connection.commit();
        console.log(`recibos - limpieza: recibo ${id}, borrados [${huella(sinPagar)}], conservados ${pagados.length}, recibo eliminado ${reciboEliminado ? 'sí' : 'no'}`);
        return { borrados: sinPagar.length, conservados: pagados.length, fechasConservadas: pagados.map((c) => c.fecha), reciboEliminado };
    } catch (error) {
        if (connection) await connection.rollback();
        if (esErrorDeReferencia(error)) throw new ErrorDeRecibo('No se puede borrar el recibo porque tiene datos asociados.', 409);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

/**
 * Fechas que le faltan a un recibo en el año en curso (DC-16, DC-22).
 * Sigue la secuencia anclada en fechaInicial (cada fecha es un múltiplo de la periodicidad desde ella). Una fecha falta si ningún
 * cargo del recibo cae en ese mes. Solo se consideran los meses del año en curso, nunca los anteriores a fechaInicial, y nada si el
 * recibo es de un ejercicio cerrado (su última fecha es de un año anterior). Si el día no existe en un mes, se usa el último día.
 * Cada fecha lleva generable = true si es posterior al último cargo del recibo, o si es un hueco intermedio cuya fecha aún no ha
 * llegado; los huecos de fechas ya pasadas solo se pueden añadir a mano.
 * @param {string} fechaInicial - Ancla de la secuencia, en formato YYYY-MM-DD
 * @param {string} periodicidad - mensual, bimestral, trimestral o anual
 * @param {string[]} fechasExistentes - Fechas de cargo que ya tiene el recibo, en formato YYYY-MM-DD
 * @param {number} anioActual - Año en curso
 * @param {Date} [hoy] - Fecha de hoy (parámetro para poder probarlo)
 * @returns {Array} - Fechas con estado "pendiente" y la marca generable, en orden cronológico
 */
function fechasFaltantes(fechaInicial, periodicidad, fechasExistentes, anioActual, hoy = new Date()) {
    const mesesPorPeriodo = { mensual: 1, bimestral: 2, trimestral: 3, anual: 12 }[periodicidad];
    if (!mesesPorPeriodo) {
        throw new ErrorDeNegocio('Periodicidad no válida: ' + periodicidad + '.');
    }
    if (fechasExistentes.length === 0) return [];
    const indiceMes = (fecha) => {
        const [anio, mes] = String(fecha).slice(0, 10).split('-').map(Number);
        return anio * 12 + (mes - 1);
    };
    const dosCifras = (n) => String(n).padStart(2, '0');
    const existentes = new Set(fechasExistentes.map(indiceMes));
    const indiceUltimo = Math.max(...existentes);
    if (Math.floor(indiceUltimo / 12) < anioActual) return [];
    const hoyTexto = hoy.getFullYear() + '-' + dosCifras(hoy.getMonth() + 1) + '-' + dosCifras(hoy.getDate());
    const [anioAncla, mesAncla, diaAncla] = String(fechaInicial ?? fechasExistentes[0]).slice(0, 10).split('-').map(Number);
    const indiceAncla = anioAncla * 12 + (mesAncla - 1);
    const fechas = [];
    for (let indice = Math.max(indiceAncla, anioActual * 12); indice <= anioActual * 12 + 11; indice++) {
        if ((((indice - indiceAncla) % mesesPorPeriodo) + mesesPorPeriodo) % mesesPorPeriodo !== 0) continue;
        if (existentes.has(indice)) continue;
        const mes = (indice % 12) + 1;
        const ultimoDia = new Date(Date.UTC(anioActual, mes, 0)).getUTCDate();
        const fecha = anioActual + '-' + dosCifras(mes) + '-' + dosCifras(Math.min(diaAncla, ultimoDia));
        fechas.push({ fecha, estado: 'pendiente', comentario: '', generable: indice > indiceUltimo || fecha > hoyTexto });
    }
    return fechas;
}

/**
 * Añade a un recibo las fechas generables que le faltan (botón «Generar nuevas fechas»): las posteriores a su último cargo y los
 * huecos intermedios cuya fecha aún no ha llegado. Nunca toca ejercicios cerrados ni fechas existentes. Un recibo
 * inactivo no admite fechas (DC-102).
 * @param {number|string} reciboId - ID del recibo
 * @param {number} [anioActual] - Año en curso en la zona horaria de los ajustes (parámetro para poder probar el cierre de ejercicio)
 * @param {Date} [hoy] - Fecha de hoy (parámetro para poder probarlo)
 * @returns {number} - Número de fechas añadidas
 * @throws {Error} - Con status 404 si el recibo no existe, o 409 si no tiene fechas, su ejercicio está cerrado o está inactivo
 */
async function completarFechasAnio(reciboId, anioActual, hoy, usuarioId = null) {
    let connection;
    usuarioId = usuarioId ?? null;
    try {
        connection = await getConnection();
        await connection.beginTransaction();

        hoy = hoy ?? (await hoyEnZona());
        anioActual = anioActual ?? hoy.getFullYear();
        const [recibos] = await connection.execute("SELECT periodicidad, DATE_FORMAT(fecha_inicial, '%Y-%m-%d') AS fecha_inicial, activo FROM recibos WHERE id = ? FOR UPDATE", [reciboId]);
        if (recibos.length === 0) {
            throw new ErrorDeRecibo('Recibo no encontrado.', 404);
        }

        const [cargos] = await connection.execute("SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha FROM fechas_cargo WHERE recibo_id = ? AND fecha IS NOT NULL ORDER BY fecha ASC", [reciboId]);
        if (cargos.length === 0) {
            throw new ErrorDeRecibo('El recibo no tiene fechas de cargo: usa el modo automático con una fecha inicial.', 409);
        }

        const ultima = cargos[cargos.length - 1];
        const anioRecibo = Number((recibos[0].fecha_inicial ?? ultima.fecha).slice(0, 4)); // DC-119: el año es el del recibo, no el de sus cargos
        if (Math.min(anioRecibo, Number(ultima.fecha.slice(0, 4))) < anioActual) {
            throw new ErrorDeRecibo('El ejercicio de este recibo está cerrado.', 409);
        }
        if (!recibos[0].activo) {
            throw new ErrorDeRecibo('El recibo está inactivo. Reactívalo para añadir fechas.', 409);
        }

        const faltantes = fechasFaltantes(recibos[0].fecha_inicial ?? cargos[0].fecha, recibos[0].periodicidad, cargos.map((c) => c.fecha), anioActual, hoy).filter((f) => f.generable);
        for (const f of faltantes) {
            await connection.execute("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, ?, 'pendiente', '')", [reciboId, f.fecha]);
        }
        if (faltantes.length > 0) {
            await connection.execute('UPDATE recibos SET modificado_por = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [usuarioId, reciboId]);
        }
        await connection.commit();
        return faltantes.length;
    } catch (error) {
        if (connection) await connection.rollback();
        if (!error.status) console.error('API. Error al completar las fechas del recibo: ', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

/**
 * Lanza el procedimiento que crea los recibos del año siguiente y pone al día los que falten (DC-17, DC-24).
 * Es una acción explícita del administrador: ignora el interruptor y la hora programada del evento.
 * @param {boolean} [simular] - Si es true (por defecto) solo devuelve lo que crearía, sin escribir nada
 * @returns {Promise<Array>} - Una fila por recibo y año: origen_id, nuevo_id, concepto, anio_nuevo, fechas, primera, ultima y aviso
 */
async function generarRecibosAnio(simular = true, fechaSimulada = null) {
    if (fechaSimulada !== null && (!simular || !/^\d{4}-12-01$/.test(fechaSimulada))) {
        throw Object.assign(new Error('Solo se admite simular un 1 de diciembre, sin crear recibos.'), { status: 400 });
    }
    let connection;
    try {
        connection = await getConnection();
        let referencia = null;
        if (fechaSimulada !== null) {
            const [[fila]] = await connection.query(
                "SELECT DATE_FORMAT(COALESCE(CONVERT_TZ(CONCAT(?, ' 12:00:00'), COALESCE((SELECT valor FROM ajustes_sistema WHERE clave = 'zona_horaria'), 'Europe/Madrid'), '+00:00'), CONCAT(?, ' 12:00:00')), '%Y-%m-%d %H:%i:%s') AS utc",
                [fechaSimulada, fechaSimulada]
            );
            referencia = fila.utc;
        }
        console.log('generarRecibosAnio - Solicitud:', { simular, fechaSimulada });
        const [resultado] = await connection.query('CALL generar_recibos_anio(?, 1, ?)', [simular ? 1 : 0, referencia]);
        return Array.isArray(resultado[0]) ? resultado[0] : [];
    } catch (error) {
        console.error('API. Error al generar los recibos del año: ', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

// `bloquearCadenaDeRecibos` y `aplicarPrivacidadEnCadena` se exportan para las pruebas de la carrera
// de F-61, que necesitan abrir la ventana entre la lectura de la cadena y su bloqueo (mismo criterio
// que `generarFechasFuturas` en `backend/test/fechas.test.mjs`).
export { aplicarPrivacidadEnCadena, bloquearCadenaDeRecibos, completarFechasAnio, deleteRecibo, fechasFaltantes, generarFechasDelAnio, generarFechasFuturas, generarRecibosAnio, getRecibos, importeDelCargo, limpiarSinPagar, pushRecibo };
