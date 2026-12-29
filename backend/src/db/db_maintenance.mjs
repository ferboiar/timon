/**
 * Utilidades para la gestión de la base de datos.
 *
 * Incluye funciones para realizar copias de seguridad y restauraciones.
 *
 * S-02 y S-40 (DC-113): la contraseña no viaja en la línea de comandos. Se entrega al
 * cliente de MySQL por un fichero de opciones (modo 600) que se borra antes de lanzarlo:
 * lo lee por un descriptor ya abierto. No aparece en `ps` ni en el log, y no se queda en el
 * disco aunque el servidor se detenga. Los comandos se ejecutan sin shell y con los
 * argumentos en un array.
 *
 * O-06: el volcado incluye rutinas y eventos (--routines --events). El estado del evento
 * viaja en su definición y el DEFINER se conserva: la copia y la restauración son fieles y
 * no se transforma el SQL. Si el DEFINER no coincide con la cuenta que restaura, MariaDB
 * exige el privilegio SET USER. O-08: la migración 0007 normaliza los objetos vivos para
 * que las copias nuevas se restauren con la misma cuenta sin SET USER.
 *
 * @module db/db_maintenance
 */

import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import readline from 'readline';
import { pipeline } from 'stream/promises';
import { getDbConfig, getDbMaintPassword, getDbPassword } from './db_utilsConn.mjs';
import { detalleParaLog, ErrorDeNegocio, esErrorDeNegocio } from '../utils/errorDeNegocio.mjs';

/** Límite del volcado que se acepta restaurar (S-02). */
export const MAX_BYTES_VOLCADO = 100 * 1024 * 1024;

/** Texto del 413, compartido con la ruta de restauración (S-02). */
export const MENSAJE_VOLCADO_DEMASIADO_GRANDE = 'El fichero supera el límite de 100 MB. Reduce el tamaño o divide el volcado.';

/** Líneas que se revisan al validar un volcado: cabecera, DROP y CREATE aparecen antes. */
const MAX_LINEAS_VALIDACION = 10000;

/** Espacio libre mínimo exigido en el directorio temporal antes de la copia previa. */
const ESPACIO_MINIMO_TEMPORAL = 100 * 1024 * 1024;

/** Tiempos máximos en milisegundos (DC-113). El de la copia es menor que los 5 minutos que espera la pantalla. */
export const TIEMPOS = { copia: 270_000, avisoRestauracion: 600_000, restauracion: 1_800_000 };

/** Antigüedad desde la que un temporal se borra al arrancar: más que la operación más larga. */
const TEMPORAL_ANTIGUO_MS = 60 * 60 * 1000;

/** Herramientas en marcha, para cortarlas si el servidor se detiene. */
const enMarcha = new Set();

/** Restauración en curso, o null. En memoria: solo protege dentro de este proceso (DC-113). */
let restauracion = null;

/** Ruta de un temporal de este proceso. El pid permite borrar solo los propios al parar. */
export function rutaTemporal(tipo, extension) {
    return path.join(os.tmpdir(), `timon-${tipo}-${process.pid}-${crypto.randomUUID()}${extension}`);
}

/** S-40: al arrancar, borra los temporales que dejó una caída y avisa de las copias previas, que no se borran nunca. */
export function limpiarTemporalesAntiguos() {
    try {
        for (const nombre of fs.readdirSync(os.tmpdir())) {
            const ruta = path.join(os.tmpdir(), nombre);
            if (nombre.startsWith('timon-pre-restore-')) {
                console.warn('db_maintenance - arranque: hay una copia previa sin borrar, quizá de una restauración que falló o se cortó: ' + ruta);
            } else if (/^timon-(mysql|backup|restore)-/.test(nombre) && Date.now() - fs.lstatSync(ruta).mtimeMs > TEMPORAL_ANTIGUO_MS) {
                fs.rmSync(ruta, { force: true });
                console.log('db_maintenance - arranque: temporal antiguo borrado: ' + ruta);
            }
        }
    } catch (error) {
        console.error('db_maintenance - limpieza al arrancar: ' + detalleParaLog(error));
    }
}

/** S-40: al detenerse el servidor, corta las herramientas en marcha y borra los temporales de este proceso. */
export function vigilarParada() {
    // SIGUSR2 es la señal con la que nodemon reinicia
    for (const senal of ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGUSR2']) {
        process.once(senal, () => {
            if (restauracion) console.error('db_maintenance - parada durante una restauración: la base puede quedar a medias; copia previa: ' + (restauracion.copiaPrevia || 'sin hacer'));
            for (const proceso of enMarcha) proceso.kill('SIGKILL');
            try {
                const propio = new RegExp(`^timon-(mysql|backup|restore)-${process.pid}-`);
                for (const nombre of fs.readdirSync(os.tmpdir())) if (propio.test(nombre)) fs.rmSync(path.join(os.tmpdir(), nombre), { force: true });
            } catch (error) {
                console.error('db_maintenance - limpieza al parar: ' + detalleParaLog(error));
            }
            process.kill(process.pid, senal);
        });
    }
}

/** S-40: mientras se restaura, otra restauración se cruzaría con ella y una copia saldría mezclada. */
function exigirSinRestauracion() {
    if (restauracion) throw new ErrorDeNegocio('Hay una restauración en curso. Espera a que termine e inténtalo de nuevo.', 409, 'RESTAURACION_EN_CURSO');
}

/**
 * F-48: una configuración incompleta es un estado que el administrador puede corregir
 * (409), no un fallo del servidor. Se indica qué dato falta.
 *
 * S-02/DC-06: se comprueban las credenciales que se van a usar de verdad (las de
 * mantenimiento si están definidas), no siempre las de la aplicación.
 *
 * @param {Object} config Configuración de la conexión sin contraseñas.
 * @param {{ usuario?: string, contrasena?: string }} credenciales Credenciales efectivas.
 */
function exigirConfiguracionCompleta(config, credenciales = {}) {
    const faltan = [];

    if (!config.DB_HOST) faltan.push('host');
    if (!config.DB_PORT) faltan.push('puerto');
    if (!credenciales.usuario) faltan.push('usuario');
    if (!credenciales.contrasena) faltan.push('contraseña');
    if (!config.DB_DATABASE) faltan.push('base de datos');

    if (faltan.length > 0) {
        throw new ErrorDeNegocio('La configuración de la base de datos está incompleta: falta «' + faltan.join('», «') + '». Revísala en la pestaña Base de Datos.', 409, 'CONFIGURACION_INCOMPLETA');
    }
}

/**
 * S-02/DC-06: credenciales del mantenimiento.
 *
 * Se usan DB_MAINT_USER y DB_MAINT_PASSWORD cuando están definidas; si no, las de la
 * aplicación. Si solo está definida una de las dos, se avisa y se usan las de la
 * aplicación: es preferible una copia con el usuario de siempre a una que falle por una
 * configuración a medias.
 *
 * @param {Object} config Configuración de la conexión sin contraseñas.
 * @returns {Promise<{ usuario: string, contrasena: string }>}
 */
async function resolverCredenciales(config) {
    const usuarioMantenimiento = String(process.env.DB_MAINT_USER || config.DB_MAINT_USER || '').trim();
    const contrasenaMantenimiento = await getDbMaintPassword();

    if (usuarioMantenimiento && contrasenaMantenimiento) {
        return { usuario: usuarioMantenimiento, contrasena: contrasenaMantenimiento };
    }

    if (usuarioMantenimiento || contrasenaMantenimiento) {
        console.warn('db_maintenance - credenciales: DB_MAINT_USER y DB_MAINT_PASSWORD deben definirse juntos; se usan las de la aplicación');
    }

    return { usuario: config.DB_USER, contrasena: await getDbPassword() };
}

/** Valor listo para un fichero de opciones de MySQL: entrecomillado y con sus escapes. */
function valorDeOpcion(valor) {
    return '"' + String(valor).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

/**
 * S-02 y S-40: deja las credenciales en un fichero de opciones ya borrado y devuelve su descriptor abierto.
 *
 * El fichero existe solo durante la escritura, así que no se queda en el disco si el servidor se detiene. MYSQL_PWD
 * evitaría también ese instante, pero el cliente de MariaDB cree que no hay contraseña y deja de verificar el
 * certificado TLS (DC-113).
 *
 * @returns {Promise<import('fs/promises').FileHandle>} Hay que cerrarlo al terminar.
 */
async function prepararCredenciales(config, credenciales) {
    const ruta = rutaTemporal('mysql', '.cnf');
    const contenido = ['[client]', 'host=' + valorDeOpcion(config.DB_HOST), 'port=' + valorDeOpcion(config.DB_PORT), 'user=' + valorDeOpcion(credenciales.usuario), 'password=' + valorDeOpcion(credenciales.contrasena), ''].join('\n');

    try {
        await fsp.writeFile(ruta, contenido, { mode: 0o600, flag: 'wx' });
        return await fsp.open(ruta, 'r');
    } finally {
        await fsp.rm(ruta, { force: true });
    }
}

/** Las herramientas reciben las credenciales por el descriptor 3 (posición en `stdio`). */
const OPCION_CREDENCIALES = '--defaults-extra-file=/dev/fd/3';

/** Error técnico de una herramienta externa: conserva el código de salida para el catálogo. */
function errorDeHerramienta(herramienta, codigo, detalle) {
    const limpio = String(detalle || '').trim();
    const error = new Error(herramienta + ' terminó con código ' + codigo + (limpio ? ': ' + limpio : ''));

    error.code = String(codigo);

    return error;
}

/** Argumentos del volcado. O-06: incluye rutinas y eventos; MariaDB 11.8 no tiene --skip-definer. */
function argumentosDeVolcado(config) {
    return [OPCION_CREDENCIALES, '--single-transaction', '--routines', '--events', config.DB_DATABASE];
}

/**
 * Lanza una herramienta y espera siempre a las dos cosas, el flujo de datos y el final del proceso (S-40): si se
 * esperase solo a la primera que falla, el error de un `spawn` fallido quedaría sin capturar y Node se detendría.
 *
 * @returns {Promise<{ codigo: number, errores: string, agotado: boolean }>}
 */
async function ejecutar(herramienta, argumentos, credenciales, { stdio, flujo, limite }) {
    const proceso = spawn(herramienta, argumentos, { stdio: [...stdio, credenciales.fd] });
    let errores = '';
    let agotado = false;
    // El `timeout` de spawn no se cancela si la herramienta no llega a arrancar
    const tope = setTimeout(() => {
        agotado = true;
        proceso.kill('SIGKILL');
    }, limite);

    enMarcha.add(proceso);
    proceso.stderr.on('data', (trozo) => {
        errores += trozo.toString();
    });

    const cerrado = new Promise((resolver, rechazar) => {
        proceso.on('close', resolver);
        proceso.on('error', rechazar);
    });
    const [datos, final] = await Promise.allSettled([flujo(proceso), cerrado]);

    clearTimeout(tope);
    enMarcha.delete(proceso);

    if (final.status === 'rejected') throw final.reason;
    // Si mysql cierra la entrada antes de tiempo (credenciales rechazadas), manda su código
    if (!agotado && datos.status === 'rejected' && !['EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(datos.reason.code)) throw datos.reason;

    return { codigo: final.value, errores, agotado };
}

/** Vuelca la base en `destino` con mysqldump, sin shell y sin contraseña en los argumentos. */
async function volcarBase(config, credenciales, destino, mensajeAgotado) {
    const { codigo, errores, agotado } = await ejecutar('mysqldump', argumentosDeVolcado(config), credenciales, {
        stdio: ['ignore', 'pipe', 'pipe'],
        flujo: (proceso) => pipeline(proceso.stdout, fs.createWriteStream(destino, { mode: 0o600 })),
        limite: TIEMPOS.copia
    });

    if (agotado) throw new ErrorDeNegocio(mensajeAgotado, 504, 'COPIA_TIEMPO_AGOTADO');
    if (codigo !== 0) throw errorDeHerramienta('mysqldump', codigo, errores);
}

/** Restaura el volcado con mysql, sin shell y sin contraseña en los argumentos. */
async function restaurarVolcado(config, credenciales, fichero) {
    const aviso = setTimeout(() => console.warn('db_maintenance - restore: sigue en marcha; se cortará si no termina antes del tiempo máximo'), TIEMPOS.avisoRestauracion);
    const { codigo, errores, agotado } = await ejecutar('mysql', [OPCION_CREDENCIALES, config.DB_DATABASE], credenciales, {
        stdio: ['pipe', 'ignore', 'pipe'],
        flujo: (proceso) => pipeline(fs.createReadStream(fichero), proceso.stdin),
        limite: TIEMPOS.restauracion
    }).finally(() => clearTimeout(aviso));

    if (agotado) {
        throw new ErrorDeNegocio(
            'La restauración no ha terminado a tiempo y se ha cortado: la base de datos puede haber quedado a medias. No sigas usándola. La copia previa se conserva y su ruta está en el registro del servidor.',
            504,
            'RESTAURACION_TIEMPO_AGOTADO'
        );
    }

    if (codigo !== 0) {
        // O-06: el SQL incluye DEFINER. Sin SET USER, MariaDB responde 1227 y la carga se corta.
        if (/\bERROR 1227\b/.test(errores)) {
            throw new ErrorDeNegocio(
                'La copia contiene rutinas o eventos con un DEFINER de otra cuenta. La restauración reproduce el DEFINER tal cual y la cuenta actual no tiene SET USER. Restaura con la cuenta que creó los objetos o con una que tenga SET USER; las copias antiguas con DEFINER=root@% seguirán necesitándolo.',
                409,
                'RESTAURACION_SIN_SET_USER'
            );
        }

        throw errorDeHerramienta('mysql', codigo, errores);
    }
}

/** Comprueba que el directorio temporal tiene espacio para la copia previa (S-02). */
async function comprobarEspacioTemporal() {
    try {
        const datos = await fsp.statfs(os.tmpdir());
        const libre = Number(datos.bavail) * Number(datos.bsize);

        if (libre < ESPACIO_MINIMO_TEMPORAL) {
            throw new ErrorDeNegocio('No hay espacio suficiente en el directorio temporal del servidor para guardar la copia previa. Libera espacio e inténtalo de nuevo.', 507, 'SIN_ESPACIO_TEMPORAL');
        }
    } catch (error) {
        if (esErrorDeNegocio(error)) throw error;
        console.warn('db_maintenance - espacio temporal: no se ha podido comprobar; se continúa (' + detalleParaLog(error) + ')');
    }
}

/**
 * Realiza un backup de la base de datos usando mysqldump.
 * @param {string} backupFilePath - La ruta donde se guardará el archivo de backup.
 */
export const backupDb = async (backupFilePath) => {
    let credenciales;
    let iniciado = false;

    try {
        exigirSinRestauracion();

        const { config } = await getDbConfig();
        const efectivas = await resolverCredenciales(config);

        exigirConfiguracionCompleta(config, efectivas);

        credenciales = await prepararCredenciales(config, efectivas);

        // DC-09: base y servidor; nunca usuario ni contraseña
        console.log('db_maintenance - backup: base ' + config.DB_DATABASE + ' en ' + config.DB_HOST + ':' + config.DB_PORT);

        iniciado = true;
        await volcarBase(config, credenciales, backupFilePath, 'La copia de seguridad no ha terminado a tiempo y se ha cancelado. Inténtalo de nuevo; si se repite, consulta el registro del servidor.');

        const { size } = await fsp.stat(backupFilePath);

        console.log('db_maintenance - backup: volcado generado (' + size + ' bytes)');
    } catch (error) {
        // F-48: el detalle va al log; la ruta compone el mensaje con el catálogo de causas
        if (!esErrorDeNegocio(error)) console.error('db_maintenance - copia de seguridad: ' + detalleParaLog(error));
        if (iniciado) await fsp.unlink(backupFilePath).catch(() => {});
        throw error;
    } finally {
        await credenciales?.close();
    }
};

/**
 * Valida si un fichero parece ser un volcado SQL válido de mysqldump.
 *
 * S-02: primero se comprueba el tamaño (límite de 100 MB, respuesta 413) y después se
 * leen hasta 10 000 líneas buscando cabecera, DROP TABLE y CREATE TABLE. Antes solo se
 * miraban las 50 primeras.
 *
 * @param {string} filePath - La ruta al archivo .sql.
 * @returns {Promise<boolean>} - True si el fichero es válido, de lo contrario lanza un error.
 */
const validateSqlDump = async (filePath) => {
    const informacion = await fsp.stat(filePath);

    if (informacion.size > MAX_BYTES_VOLCADO) {
        throw new ErrorDeNegocio(MENSAJE_VOLCADO_DEMASIADO_GRANDE, 413, 'VOLCADO_DEMASIADO_GRANDE');
    }

    const fileStream = readline.createInterface({
        input: fs.createReadStream(filePath),
        crlfDelay: Infinity
    });

    let lineCount = 0;
    let foundDumpHeader = false;
    let foundDropTable = false;
    let foundCreateTable = false;

    for await (const line of fileStream) {
        lineCount++;
        // 1. Aceptar tanto MySQL como MariaDB
        if (line.includes('MySQL dump') || line.includes('MariaDB dump')) {
            foundDumpHeader = true;
        }
        // 2. Comprobar que existen sentencias DROP y CREATE
        if (line.includes('DROP TABLE IF EXISTS')) {
            foundDropTable = true;
        }
        if (line.includes('CREATE TABLE')) {
            foundCreateTable = true;
        }

        if (lineCount >= MAX_LINEAS_VALIDACION) {
            break;
        }
    }

    // 3. Devolver errores más específicos
    if (!foundDumpHeader) {
        throw new ErrorDeNegocio('El archivo no es una copia de seguridad de Timón: no contiene una cabecera de volcado de MySQL o MariaDB.', 400, 'VOLCADO_NO_VALIDO');
    }
    if (!foundDropTable || !foundCreateTable) {
        throw new ErrorDeNegocio('La copia de seguridad está incompleta: faltan las sentencias que crean las tablas.', 400, 'VOLCADO_INCOMPLETO');
    }

    return true;
};

/**
 * Restaura la base de datos desde un archivo de volcado SQL.
 *
 * S-02: orden estricto validar (incluye el tamaño) -> copia previa -> restaurar. Si la
 * restauración falla, la copia previa se conserva y su ruta queda en el log; si va bien,
 * se borra.
 *
 * @param {string} dumpFilePath - La ruta al archivo .sql que se va a restaurar.
 */
export const restoreDb = async (dumpFilePath) => {
    let credenciales;
    let copiaPrevia = null;
    const propia = {};

    try {
        // 1. Validar el fichero (tamaño incluido) antes de hacer nada
        await validateSqlDump(dumpFilePath);
        exigirSinRestauracion();
        restauracion = propia;

        // 2. Configuración y credenciales efectivas
        const { config } = await getDbConfig();
        const efectivas = await resolverCredenciales(config);

        exigirConfiguracionCompleta(config, efectivas);

        credenciales = await prepararCredenciales(config, efectivas);

        // 3. Copia previa antes de sobrescribir nada
        await comprobarEspacioTemporal();

        const rutaCopia = path.join(os.tmpdir(), 'timon-pre-restore-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sql');

        // Con su nombre definitivo solo si está completa: una parada a mitad no debe dejar una copia previa que parezca buena
        const rutaParcial = rutaTemporal('backup', '.sql');

        try {
            await volcarBase(config, credenciales, rutaParcial, 'La copia previa no ha terminado a tiempo y la restauración se ha cancelado. La base de datos no ha cambiado.');
        } catch (error) {
            // Un volcado parcial no sirve como copia previa
            await fsp.unlink(rutaParcial).catch(() => {});
            throw error;
        }

        await fsp.rename(rutaParcial, rutaCopia);

        copiaPrevia = propia.copiaPrevia = rutaCopia;
        console.log('db_maintenance - copia previa: ' + copiaPrevia);

        // 4. Restaurar
        console.log('db_maintenance - restore: base ' + config.DB_DATABASE + ' desde ' + path.basename(dumpFilePath));

        await restaurarVolcado(config, credenciales, dumpFilePath);

        // 5. Retención: la copia se borra solo si la restauración ha ido bien
        try {
            await fsp.unlink(copiaPrevia);
            copiaPrevia = null;
        } catch (error) {
            console.error('db_maintenance - borrado de la copia previa: ' + detalleParaLog(error));
        }

        console.log('db_maintenance - restore: completada');
    } catch (error) {
        if (copiaPrevia) console.error('db_maintenance - restore: fallida; se conserva la copia previa en ' + copiaPrevia);
        // Re-lanzar el error para que el controlador de la ruta lo capture
        if (!esErrorDeNegocio(error)) console.error('db_maintenance - restauración: ' + detalleParaLog(error));
        throw error;
    } finally {
        await credenciales?.close();
        if (restauracion === propia) restauracion = null;
    }
};
