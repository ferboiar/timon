/**
 * Utilidades para la gestión de categorías en la base de datos
 *
 * Este módulo proporciona funciones para interactuar con la tabla 'categorias' de la base de datos.
 * Incluye operaciones como obtener todas las categorías (con gestión especial para la categoría "Otros"),
 * crear o actualizar categorías, y eliminar categorías mediante sus identificadores.
 * Las categorías se utilizan para clasificar los recibos y otros elementos del sistema.
 *
 * @module db_utilsCats
 */

import { getConnection } from './db_connection.mjs';
import { ErrorDeNegocio } from '../utils/errorDeNegocio.mjs';
import { campoDemasiadoLargo, esErrorDeReferencia } from '../utils/catalogoErrores.mjs';
import { mensajeDeCategoriaDemasiadoLarga, validarCategoria } from '../utils/validacionCategorias.mjs';

async function getCategorias() {
    let connection;
    try {
        connection = await getConnection();
        const [rows] = await connection.execute('SELECT * FROM categorias ORDER BY nombre ASC');
        // Mover "Otros" al final del resultado
        const otrosIndex = rows.findIndex((row) => row.nombre.toLowerCase() === 'otros');
        if (otrosIndex !== -1) {
            const otros = rows.splice(otrosIndex, 1)[0];
            rows.push(otros);
        }
        return rows;
    } catch (error) {
        console.error('Error al obtener las categorías:', error);
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

async function asegurarNombreDisponible(connection, id, nombre) {
    // F-22: el nombre no puede coincidir con el de otra categoría
    const [mismoNombre] = await connection.execute('SELECT id FROM categorias WHERE nombre = ?', [nombre]);
    if (mismoNombre.some((fila) => Number(fila.id) !== Number(id))) {
        console.log('pushCategoria - Rechazado: ya existe otra categoría con el nombre ' + nombre);
        throw new ErrorDeNegocio(`Ya existe otra categoría con el nombre «${nombre}».`);
    }
}

async function guardarCategoria(connection, { id, nombre, descripcion, propietario_id, usuarioId }) {
    const autorLog = usuarioId ?? 'sistema';
    // F-09: con ID se edita esa categoría (también para renombrarla); sin ID se crea una nueva
    if (id) {
        const [existe] = await connection.execute('SELECT id, nombre FROM categorias WHERE id = ?', [id]);
        if (existe.length === 0) {
            console.log('pushCategoria - Rechazado: la categoría con ID ' + id + ' no existe');
            throw new ErrorDeNegocio('Categoría con ID ' + id + ' no encontrada', 404);
        }
        // Actualizar categoría existente por ID
        console.log(`pushCategoria - Categoría ${id}: nombre ${existe[0].nombre} -> ${nombre}, autor ${autorLog}`);
        await connection.execute('UPDATE categorias SET nombre = ?, descripcion = COALESCE(?, descripcion), modificado_por = ? WHERE id = ?', [nombre, descripcion, usuarioId, id]);
        return;
    }

    // Insertar nueva categoría
    if (!propietario_id) throw new ErrorDeNegocio('Falta el propietario para crear la categoría');
    const nombreSeguro = nombre || 'Sin nombre';
    console.log(`pushCategoria - Nueva categoría: ${nombreSeguro}, autor ${autorLog}`);
    await connection.execute('INSERT INTO categorias (nombre, descripcion, propietario_id, modificado_por) VALUES (?, ?, ?, ?)', [nombreSeguro, descripcion, propietario_id, usuarioId]);
}

function traducirErrorDeCategoria(error, nombre) {
    if (error.code === 'ER_DUP_ENTRY') {
        console.log('pushCategoria - Rechazado por el índice único: ' + nombre);
        return new ErrorDeNegocio(`Ya existe otra categoría con el nombre «${nombre}».`);
    }
    // F-55: si el desbordamiento de columna escapa a la validación, sigue siendo un 400
    const campoDesbordado = campoDemasiadoLargo(error);
    const mensajeDesbordado = mensajeDeCategoriaDemasiadoLarga(campoDesbordado);
    if (mensajeDesbordado) {
        console.log('pushCategoria - Rechazado: ' + campoDesbordado + ' demasiado largo');
        return new ErrorDeNegocio(mensajeDesbordado, 400);
    }
    return error;
}

async function pushCategoria(id, nombre, descripcion = null, propietario_id, usuarioId = null) {
    validarCategoria({ nombre, descripcion });
    // DC-31: en la base de datos los nombres de categoría van en minúsculas; la pantalla los muestra con la primera letra en mayúscula
    nombre = typeof nombre === 'string' ? nombre.trim().toLowerCase() : nombre;
    let connection;
    try {
        connection = await getConnection();
        await asegurarNombreDisponible(connection, id, nombre);
        await guardarCategoria(connection, { id, nombre, descripcion, propietario_id, usuarioId });
    } catch (error) {
        console.error('Error al insertar o actualizar la categoría:', error);
        throw traducirErrorDeCategoria(error, nombre);
    } finally {
        if (connection) connection.release();
    }
}

async function deleteCategorias(categoriaIds) {
    let connection;
    try {
        connection = await getConnection();
        if (!Array.isArray(categoriaIds)) {
            categoriaIds = [categoriaIds];
        }
        categoriaIds = categoriaIds.map(Number); // Asegurarse de que todos los IDs sean números
        const placeholders = categoriaIds.map(() => '?').join(','); // Crear placeholders para cada ID
        await connection.execute(`DELETE FROM categorias WHERE id IN (${placeholders})`, categoriaIds); // Pasar los IDs como una lista
    } catch (error) {
        console.error('API. Error al eliminar las categorías:', error);
        if (esErrorDeReferencia(error)) {
            console.log('deleteCategorias - Rechazado: categorías en uso: ' + categoriaIds.join(', '));
            throw new ErrorDeNegocio('No se puede eliminar la categoría porque está en uso (recibos, presupuestos u otros registros)', 409);
        }
        throw error;
    } finally {
        if (connection) connection.release();
    }
}

export { deleteCategorias, getCategorias, pushCategoria };
