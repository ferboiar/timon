/**
 * API para la gestión de recibos
 *
 * Este módulo proporciona endpoints para administrar recibos o facturas periódicas.
 * Permite obtener recibos con diversos filtros (periodicidad, fecha, año, etc.),
 * crear o actualizar recibos y eliminar recibos individuales o en masa.
 * Cada recibo puede tener fechas de cargo asociadas y estados específicos.
 *
 * @module routes/recibos
 */

// Importamos Router de express para crear rutas
import { completarFechasAnio, deleteRecibo, getRecibos, limpiarSinPagar, pushRecibo } from '#backend/db/db_utils.mjs';
import { autorizar } from '#backend/middleware/auth.mjs';
import { leerEnteroPositivo, leerEsPrivado } from '#backend/utils/parametros.mjs';
import { filtrarVisibles } from '../utils/autorizacion.mjs';
import { asegurarBorrado, asegurarCambioPrivacidad, asegurarEdicion, privacidadParaGuardar, registroDeRecibo } from '../utils/propiedad.mjs';
import { detalleParaLog, responderError } from '../utils/errorDeNegocio.mjs';
import { validarBorradoRecibo, validarLimpieza, validarRecibo } from '../utils/validacionRecibos.mjs';
import { Router } from 'express';

// Creamos una instancia de Router
const router = Router();

// Definimos una ruta GET para obtener recibos
router.get('/', autorizar('recibos', 'lectura'), async (req, res) => {
    // Obtenemos los filtros de la consulta
    const filters = req.query;
    try {
        // Llamamos a la función getRecibos con los filtros y enviamos la respuesta en formato JSON
        const recibos = await getRecibos(filters);
        //It sends the recibos data as a JSON response to the client, facilitating the transfer of structured data between the server and the client.
        res.json(filtrarVisibles(req.usuario, recibos, 'recibos'));
    } catch (error) {
        // Si hay un error, enviamos una respuesta con el código de estado y el mensaje de error
        responderError(res, error, 'No se pudieron obtener los recibos.', { contexto: 'recibos - GET' });
    }
});

router.post('/', autorizar('recibos', 'escritura'), async (req, res) => {
    const { id, concepto, periodicidad, importe, categoria, cargo, cuenta_id, fecha_inicial, modoFechas, permitirFueraDeAnio, permitirPagados, es_privado } = req.body;

    // Si estamos en modo automático y no se proporciona fecha_inicial, error
    if (modoFechas === 'auto' && !fecha_inicial) {
        return res.status(400).json({
            error: 'En modo automático, el campo fecha_inicial es obligatorio.'
        });
    }

    // Si estamos en modo manual y no se proporciona cargo, error
    if (modoFechas === 'manual' && (!cargo || !Array.isArray(cargo) || cargo.length === 0)) {
        return res.status(400).json({
            error: 'En modo manual, el campo cargo es obligatorio y debe ser un array no vacío.'
        });
    }

    // Si no se especifica modoFechas, verificar requisitos tradicionales
    if (!modoFechas) {
        // Si no se proporciona cargo, verificar que se haya proporcionado fecha_inicial
        if (!cargo && !fecha_inicial) {
            return res.status(400).json({
                error: 'Se debe proporcionar al menos uno de estos campos: cargo o fecha_inicial.'
            });
        }

        // Si se proporciona cargo, verificar que sea un array
        if (cargo && !Array.isArray(cargo)) {
            return res.status(400).json({
                error: 'El campo cargo debe ser un array.'
            });
        }
    }

    if (!cuenta_id) {
        return res.status(400).json({ error: 'El campo cuenta_id es obligatorio.' });
    }

    try {
        // Verificar que req.user y req.user.id existen
        if (!req.user || !req.user.id) {
            return res.status(401).json({ error: 'No se pudo identificar al usuario. Posible error de autenticación.' });
        }

        // DC-75: 0/1, o null si el campo no viaja (entonces se conserva el valor guardado)
        const privacidad = leerEsPrivado(es_privado);
        // F-75, DC-91: el 400 de campo precede al 404 y al 403 del registro; el catch deja la traza (DC-09)
        validarRecibo({ id, concepto, periodicidad, importe, categoria, cuenta_id, fecha_inicial, modoFechas, cargo });

        const propietarioId = req.usuario.id; // Obtenemos el ID del usuario del token JWT

        const fueraDeAnioPermitido = permitirFueraDeAnio === true && req.usuario.rol === 'admin'; // DC-29: solo un administrador puede saltarse la regla del año del recibo
        const pagadosPermitidos = permitirPagados === true && req.usuario.rol === 'admin'; // DC-21, DC-100: igual para cambiar un pagado fuera de su mes

        // DC-75: en el alta el creador es el propietario y el valor va tal cual. Al editar, solo
        // escribe la privacidad quien puede cambiarla: la decisión usa el rol y `propietario_id`
        // (estables), no el valor leído, así que un cambio del propietario entre la lectura y el
        // bloqueo no permite a un tercero escribirla.
        let privacidadEfectiva = privacidad;
        if (id) {
            const registro = asegurarEdicion(req.usuario, await registroDeRecibo(id), 'recibos');
            asegurarCambioPrivacidad(req.usuario, registro, 'recibos', privacidad);
            privacidadEfectiva = privacidadParaGuardar(req.usuario, registro, 'recibos', privacidad);
        }

        const resultado = await pushRecibo(id, concepto, periodicidad, importe, categoria, cargo, propietarioId, cuenta_id, fecha_inicial, modoFechas, fueraDeAnioPermitido, privacidadEfectiva, req.usuario.id, pagadosPermitidos, req.usuario.rol);
        console.log('recibos - pushRecibo completado con éxito para ID:', id);
        res.status(201).json({ message: 'Recibo insertado o actualizado correctamente', ...resultado });
    } catch (error) {
        console.error('recibos - alta o edición: ' + detalleParaLog(error));
        responderError(res, error, 'No se pudo guardar el recibo.', { contexto: 'recibos - POST' });
    }
});

// Definimos una ruta DELETE para eliminar recibos
router.delete('/:id', autorizar('recibos', 'borrado'), async (req, res) => {
    try {
        const { id } = req.params;
        const { fecha, periodicidad } = req.query;
        const forzar = req.query.permitirPagados === '1' && req.usuario.rol === 'admin'; // Opción de sesión del administrador (DC-21)
        // F-87, DC-91: el 400 precede al 404 y al 403 del registro
        validarBorradoRecibo({ id, fecha });
        asegurarBorrado(req.usuario, await registroDeRecibo(id), 'recibos');
        const success = await deleteRecibo(id, fecha, periodicidad, undefined, forzar, req.usuario.id, req.usuario.rol);
        if (success) {
            console.log('recibos - borrado: recibo ' + id + (fecha ? ', cargo del ' + fecha : ' entero'));
            res.status(200).send({ message: 'Recibo eliminado correctamente' });
        } else {
            res.status(404).send({ message: 'Recibo no encontrado' });
        }
    } catch (error) {
        console.log('recibos - borrado rechazado: ' + detalleParaLog(error));
        responderError(res, error, 'No se pudo eliminar el recibo.', { clave: 'message', contexto: 'recibos - DELETE' });
    }
});

// Borra los cargos sin pagar de un recibo inactivo y conserva los pagados (F-89, DC-101). `permitirPagados` no se lee: aquí nunca se borran
router.post('/:id/limpiar-sin-pagar', autorizar('recibos', 'borrado'), async (req, res) => {
    try {
        const { id } = req.params;
        const { cargos } = req.body ?? {};
        validarLimpieza({ id, cargos }); // DC-91: el 400 precede al 404 y al 403 del registro
        asegurarBorrado(req.usuario, await registroDeRecibo(id), 'recibos');
        const resultado = await limpiarSinPagar(id, cargos, req.usuario.id);
        res.status(200).json({ message: resultado.reciboEliminado ? 'Recibo eliminado correctamente' : 'Cargos sin pagar eliminados correctamente', ...resultado });
    } catch (error) {
        console.log('recibos - limpieza rechazada: ' + detalleParaLog(error));
        responderError(res, error, 'No se pudo limpiar el recibo.', { contexto: 'recibos - limpiar-sin-pagar' });
    }
});

// Ruta para generar nuevas fechas de cargo para un recibo específico
router.post('/:id/generar-fechas', autorizar('recibos', 'escritura'), async (req, res) => {
    try {
        const id = leerEnteroPositivo(req.params.id, 'id'); // F-94, DC-91: la base leería «15abc» como 15
        asegurarEdicion(req.usuario, await registroDeRecibo(id), 'recibos');
        const creadas = await completarFechasAnio(id, undefined, undefined, req.usuario.id);
        console.log(`recibos - generar-fechas: recibo ${id}, ${creadas} fecha(s) añadidas`);
        res.status(200).json({
            message: creadas > 0 ? 'Se han añadido ' + creadas + ' fecha(s) de cargo hasta completar el año' : 'No faltan fechas de cargo para completar el año',
            creadas
        });
    } catch (error) {
        console.log('recibos - generar-fechas rechazada: ' + detalleParaLog(error));
        responderError(res, error, 'No se pudieron generar nuevas fechas.', { contexto: 'recibos - generar-fechas' });
    }
});

export default router;
