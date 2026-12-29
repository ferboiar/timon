/**
 * API para la gestión de la base de datos
 *
 * Este módulo proporciona endpoints para realizar copias de seguridad y restauraciones de la base de datos.
 *
 * Errores (F-48): son rutas de administrador. El mensaje visible explica la causa
 * (herramienta ausente, disco lleno, base no accesible) o remite al registro del
 * servidor, y el detalle completo se registra con el formato «módulo - acción: datos»
 * (DC-09). La validación del volcado es un error de negocio con su propio estado: ya
 * no se clasifica por el texto del mensaje.
 *
 * @module routes/mantenimientoDB
 */

import { backupDb, MAX_BYTES_VOLCADO, MENSAJE_VOLCADO_DEMASIADO_GRANDE, restoreDb } from '#backend/db/db_maintenance.mjs';
import { verifyAdmin } from '#backend/middleware/auth.mjs';
import { opcionesLimitadorIp } from '#backend/middleware/limitadorIp.mjs';
import { AUDIENCIA_ADMIN } from '#backend/utils/catalogoErrores.mjs';
import { detalleParaLog, ErrorDeNegocio, responderError } from '#backend/utils/errorDeNegocio.mjs';
import crypto from 'crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import fs from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';

const router = Router();

// S-36: el nombre lo elige el servidor y la ruta se guarda en res.locals: nunca se toma de la petición.
const almacen = multer.diskStorage({
    destination: os.tmpdir(),
    filename: (req, _file, cb) => {
        const nombre = 'timon-restore-' + crypto.randomUUID() + '.sql';
        req.res.locals.rutaVolcado = path.join(os.tmpdir(), nombre);
        cb(null, nombre);
    }
});

// Ficheros de trabajo en el directorio temporal del sistema. El límite de tamaño es el
// mismo que comprueba db_maintenance al validar el volcado: una sola constante (S-02).
const upload = multer({ storage: almacen, limits: { fileSize: MAX_BYTES_VOLCADO } });

/** Copias, y aparte restauraciones, que admite cada IP por ventana (S-36, DC-112). */
const MAX_OPERACIONES = 10;
const VENTANA_MINUTOS = 15;

/** Opciones del límite: las del login, pero también cuentan las peticiones correctas. */
function opcionesLimite(operacion, plural, clave, codigo) {
    return {
        ...opcionesLimitadorIp({ ipMaxIntentos: MAX_OPERACIONES, ventanaMs: VENTANA_MINUTOS * 60 * 1000 }),
        skipSuccessfulRequests: false,
        handler: (req, res) => {
            console.log(`mantenimientoDB - ${operacion} limitada: usuario ${req.user.id} desde ${req.ip}`);
            const mensaje = `Se ha llegado al límite de ${MAX_OPERACIONES} ${plural} cada ${VENTANA_MINUTOS} minutos. Espera unos minutos e inténtalo de nuevo.`;
            responderError(res, new ErrorDeNegocio(mensaje, 429, codigo), mensaje, { clave, audiencia: AUDIENCIA_ADMIN });
        }
    };
}

// Se crean en el módulo de la ruta porque es donde CodeQL los reconoce
const limiteCopias = rateLimit(opcionesLimite('copia de seguridad', 'copias de seguridad', 'error', 'LIMITE_COPIAS'));
const limiteRestauraciones = rateLimit(opcionesLimite('restauración', 'restauraciones', 'message', 'LIMITE_RESTAURACIONES'));

/** Nombre de fichero saneado para el log (DC-09): sin caracteres de control y acotado. */
function nombreParaLog(nombre) {
    let limpio = '';

    for (const caracter of String(nombre || 'sin nombre')) {
        limpio += caracter.charCodeAt(0) < 32 ? ' ' : caracter;
    }

    return limpio.slice(0, 120);
}

/**
 * S-02: recibe el volcado y convierte el exceso de tamaño en un 413 JSON.
 *
 * Sin este envoltorio, Express no tiene manejador de errores y respondería su página de
 * error en HTML. Cuando se supera el límite, multer descarta el fichero parcial: probado
 * con 4 KB y un límite de 1 KB (req.file queda indefinido y el destino, vacío).
 */
function subirVolcado(req, res, next) {
    upload.single('backupFile')(req, res, (error) => {
        if (!error) return next();

        if (error.code === 'LIMIT_FILE_SIZE') {
            return responderError(
                res,
                new ErrorDeNegocio(MENSAJE_VOLCADO_DEMASIADO_GRANDE, 413, 'VOLCADO_DEMASIADO_GRANDE'),
                'La restauración ha fallado.',
                { clave: 'message', contexto: 'mantenimientoDB - subida del volcado', audiencia: AUDIENCIA_ADMIN }
            );
        }

        console.error('mantenimientoDB - subida del volcado: ' + detalleParaLog(error));

        return responderError(res, error, 'No se ha podido recibir el archivo de copia de seguridad.', {
            clave: 'message',
            contexto: 'mantenimientoDB - subida del volcado',
            audiencia: AUDIENCIA_ADMIN
        });
    });
}

/**
 * @swagger
 * /api/db/backup:
 *   get:
 *     summary: Realiza una copia de seguridad de la base de datos
 *     description: Genera un dump SQL completo de la base de datos y lo devuelve como un archivo para descargar.
 *     tags: [Database]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Archivo de copia de seguridad SQL.
 *         content:
 *           application/sql:
 *             schema:
 *               type: string
 *               format: binary
 *       429:
 *         description: Más de 10 copias en 15 minutos desde la misma IP.
 *       500:
 *         description: Error al generar la copia de seguridad.
 */
router.get('/backup', verifyAdmin, limiteCopias, async (req, res) => {
    // S-02: nombre único en el directorio temporal (dos administradores no se pisan)
    const backupFilePath = path.join(os.tmpdir(), 'timon-backup-' + crypto.randomUUID() + '.sql');
    try {
        await backupDb(backupFilePath);
        console.log('mantenimientoDB - copia de seguridad: volcado generado');
        res.download(backupFilePath, 'backup.sql', (err) => {
            if (err) {
                console.error('mantenimientoDB - envío de la copia: ' + detalleParaLog(err));
                // Si la descarga ya había empezado no se puede cambiar la respuesta
                if (!res.headersSent) {
                    res.status(500).json({ error: 'La copia se ha generado, pero no se ha podido enviar el archivo. Comprueba la conexión e inténtalo de nuevo.' });
                }
            }
            // Eliminar el archivo de backup después de enviarlo
            fs.unlink(backupFilePath, (unlinkErr) => {
                if (unlinkErr) {
                    console.error('mantenimientoDB - borrado del volcado temporal: ' + detalleParaLog(unlinkErr));
                }
            });
        });
    } catch (error) {
        responderError(res, error, 'No se ha podido generar la copia de seguridad.', {
            clave: 'error',
            contexto: 'mantenimientoDB - copia de seguridad',
            audiencia: AUDIENCIA_ADMIN
        });
    }
});

/**
 * @swagger
 * /api/db/restore:
 *   post:
 *     summary: Restaura la base de datos desde un fichero de volcado SQL.
 *     description: Sube un fichero .sql, lo valida y lo usa para restaurar la base de datos, sobrescribiendo los datos actuales.
 *     tags: [Database]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               backupFile:
 *                 type: string
 *                 format: binary
 *                 description: El fichero .sql para restaurar.
 *     responses:
 *       200:
 *         description: Base de datos restaurada con éxito.
 *       400:
 *         description: Fichero no proporcionado o fichero de volcado no válido.
 *       429:
 *         description: Más de 10 restauraciones en 15 minutos desde la misma IP.
 *       500:
 *         description: Error durante el proceso de restauración.
 */
router.post('/restore', verifyAdmin, limiteRestauraciones, subirVolcado, async (req, res) => {
    const dumpFile = req.file;

    if (!dumpFile) {
        return res.status(400).json({ message: 'Selecciona el archivo de copia de seguridad (.sql) que quieres restaurar.' });
    }

    const dumpFilePath = res.locals.rutaVolcado;

    try {
        // DC-09: nombre saneado y tamaño; nunca el contenido del fichero
        console.log('mantenimientoDB - restore: fichero ' + nombreParaLog(dumpFile.originalname) + ' (' + dumpFile.size + ' bytes)');

        await restoreDb(dumpFilePath);

        console.log('mantenimientoDB - restore: completada');
        res.status(200).json({ message: 'Base de datos restaurada con éxito.' });
    } catch (error) {
        console.error('mantenimientoDB - restore: fallida');

        // Los errores de validación del volcado son de negocio (400) y conservan su mensaje;
        // los fallos de mysql o del sistema se componen con el catálogo de causas.
        responderError(res, error, 'La restauración ha fallado.', {
            clave: 'message',
            contexto: 'mantenimientoDB - restauración',
            audiencia: AUDIENCIA_ADMIN,
            aviso: 'Comprueba el estado de la base de datos antes de reintentar; si el problema sigue, consulta el registro del servidor.'
        });
    } finally {
        // Asegurarse de eliminar el fichero temporal después de la operación
        fs.unlink(dumpFilePath, (err) => {
            if (err) {
                console.error('mantenimientoDB - borrado del fichero temporal: ' + detalleParaLog(err));
            }
        });
    }
});

export default router;
