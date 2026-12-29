/**
 * Utilidades para la gestión de cuentas bancarias en la base de datos
 *
 * Este módulo proporciona funciones para interactuar con la tabla 'cuentas' de la base de datos.
 * Incluye operaciones como obtener todas las cuentas, crear o actualizar cuentas,
 * eliminar cuentas y obtener los tipos de cuentas válidos desde la definición de la tabla.
 * Gestiona cuentas bancarias con atributos como nombre, tipo, IBAN, saldo y estado activo.
 *
 * @module db_utilsAcc
 */

import { getConnection } from './db_connection.mjs';
import { ErrorDeNegocio } from '../utils/errorDeNegocio.mjs';
import { esErrorDeReferencia } from '../utils/catalogoErrores.mjs';
import { normalizarIbanCuenta, normalizarNombreCuenta, validarCuenta } from '../utils/validacionCuentas.mjs';

async function getAccounts() {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.execute('SELECT * FROM cuentas ORDER BY nombre ASC');
        return rows;
    } catch (error) {
        console.error('Error al obtener las cuentas:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

function normalizarIban(iban) {
    // El IBAN es opcional: vacío o solo espacios se guarda como NULL, porque UNIQUE(iban) admite varios NULL pero no varias cadenas vacías (F-06)
    const ibanNormalizado = normalizarIbanCuenta(iban);
    if (iban !== ibanNormalizado) {
        console.log(`pushAccount - IBAN normalizado: ${JSON.stringify(iban)} -> ${JSON.stringify(ibanNormalizado)}`);
    }
    return ibanNormalizado;
}

function normalizarNombre(nombre) {
    // DC-31/F-44: el nombre se guarda en minúsculas; la pantalla lo capitaliza al mostrarlo
    const nombreNormalizado = normalizarNombreCuenta(nombre);
    if (nombre !== nombreNormalizado) {
        console.log(`pushAccount - Nombre normalizado a minúsculas: ${JSON.stringify(nombre)} -> ${JSON.stringify(nombreNormalizado)}`);
    }
    return nombreNormalizado;
}

async function errorIbanDuplicado(connection, iban) {
    console.error('Error: Entrada duplicada para IBAN:', iban);
    let mensaje = `El IBAN ${iban} ya está asignado a otra cuenta.`;
    try {
        const [filas] = await connection.execute('SELECT nombre FROM cuentas WHERE iban = ?', [iban]);
        if (filas.length > 0) {
            mensaje = `El IBAN ${iban} ya está asignado a la cuenta «${filas[0].nombre}».`;
        }
    } catch (consultaError) {
        console.error('pushAccount - No se pudo identificar la cuenta con el IBAN duplicado:', consultaError);
    }
    return new ErrorDeNegocio(mensaje, 409, 'IBAN_DUPLICADO');
}

function errorCuentaNoEncontrada(id) {
    console.log(`pushAccount - Rechazado: la cuenta con ID ${id} no existe`);
    return new ErrorDeNegocio('Cuenta con ID ' + id + ' no encontrada', 404);
}

/**
 * Crea o edita una cuenta. Al editar, un campo opcional omitido (`undefined`) conserva lo guardado (F-77, DC-109); `null` o
 * vacío borra el IBAN, `null` vacía el saldo y '' borra la descripción (`null` la conserva). En un alta: saldo 0 y activa 1.
 */
async function pushAccount(id, nombre, tipo, iban, saldo_actual, descripcion = null, activa, propietario_id, usuarioId = null) {
    validarCuenta({ nombre, iban, tipo, saldo_actual, activa, descripcion });
    let connection;
    try {
        connection = await getConnection();
        const conservaIban = Boolean(id) && iban === undefined;
        iban = conservaIban ? null : normalizarIban(iban);
        nombre = normalizarNombre(nombre);
        const ibanLog = conservaIban ? 'sin cambios' : (iban ?? 'sin IBAN');
        const autorLog = usuarioId ?? 'sistema';

        if (id) {
            // F-73: existencia antes de escribir (mismo patrón que Categorías, Ahorros y Anticipos)
            const [existe] = await connection.execute('SELECT id FROM cuentas WHERE id = ?', [id]);
            if (existe.length === 0) throw errorCuentaNoEncontrada(id);
            // Actualizar cuenta existente
            console.log(`pushAccount - Actualizando la cuenta ${id}: ${nombre} (${tipo}), IBAN: ${ibanLog}, autor ${autorLog}`);
            const [resultado] = await connection.execute('UPDATE cuentas SET nombre = ?, tipo = ?, iban = IF(?, iban, ?), saldo_actual = IF(?, saldo_actual, ?), descripcion = COALESCE(?, descripcion), activa = COALESCE(?, activa), modificado_por = ? WHERE id = ?', [
                nombre,
                tipo,
                conservaIban,
                iban,
                saldo_actual === undefined,
                saldo_actual ?? null,
                descripcion,
                activa ?? null,
                usuarioId,
                id
            ]);
            // Segunda barrera ante una baja concurrente entre el SELECT y el UPDATE: mysql2 activa
            // FOUND_ROWS por defecto y affectedRows cuenta filas encontradas, no solo las cambiadas
            if (resultado.affectedRows === 0) throw errorCuentaNoEncontrada(id);
        } else {
            // Insertar nueva cuenta
            if (!propietario_id) throw new ErrorDeNegocio('Falta el propietario para crear la cuenta');
            console.log(`pushAccount - Nueva cuenta: ${nombre} (${tipo}), IBAN: ${ibanLog}, autor ${autorLog}`);
            await connection.execute('INSERT INTO cuentas (nombre, tipo, iban, saldo_actual, descripcion, activa, propietario_id, modificado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [nombre, tipo, iban, saldo_actual === undefined ? 0 : saldo_actual, descripcion, activa ?? 1, propietario_id, usuarioId]);
        }
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            throw await errorIbanDuplicado(connection, iban);
        }
        console.error('Error al insertar o actualizar la cuenta:', error);
        throw error;
    } finally {
        if (connection) {
            connection.release();
        }
    }
}

async function deleteAccounts(accounts) {
    let connection;
    try {
        connection = await getConnection();
        if (!Array.isArray(accounts)) {
            accounts = [accounts];
        }
        const placeholders = accounts.map(() => '?').join(',');
        await connection.execute(`DELETE FROM cuentas WHERE id IN (${placeholders})`, accounts);
    } catch (error) {
        console.error('Error al eliminar las cuentas:', error);
        if (esErrorDeReferencia(error)) {
            throw new ErrorDeNegocio('No se puede eliminar la cuenta porque está en uso (recibos, anticipos o presupuestos).', 409, 'EN_USO');
        }
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

async function getTipos() {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.execute("SHOW COLUMNS FROM cuentas LIKE 'tipo'");
        return rows[0].Type.match(/enum\(([^)]+)\)/)[1]
            .split(',')
            .map((value) => value.replace(/'/g, ''));
    } catch (error) {
        console.error('Error al obtener los tipos:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

export { deleteAccounts, getAccounts, getTipos, pushAccount };
