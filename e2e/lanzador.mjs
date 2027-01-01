/**
 * Lanzador de la suite E2E de Timón (`npm run e2e`).
 * ==================================================
 *
 * Multiplataforma (solo Node, sin sintaxis de shell):
 * 1. Crea el directorio de ejecución y sus subcarpetas.
 * 2. Redirige los temporales del sistema a `<runtime>/tmp` (TMPDIR/TMP/TEMP) y la caché
 *    de transformación de Playwright a `<runtime>/cache`
 *    (`PLAYWRIGHT_TRANSFORM_CACHE_DIR`, soportado en Playwright 1.65).
 * 3. Ejecuta Playwright y propaga su código de salida.
 * 4. Al terminar siempre: para los servidores arrancados por la suite, conserva una copia del
 *    JSON de resultados, vacía `tmp/`, borra el estado y los diagnósticos de esta ejecución,
 *    rota `logs/` (últimos 5) y guarda el último verde si todo pasó.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { BASE_REPLICA, cargarEnv, CONEXION_REPLICA, DIR_E2E, dirRuntime, rutaRuntime, SUBDIRECTORIOS, usarReplicaPorDefecto } from './scripts/entorno.mjs';
import { pararServidores } from './scripts/servidores.mjs';
import { conTiempo, segundos } from './scripts/tiempo.mjs';
import { guardarUltimoVerde, resumenDrift } from './scripts/ultimo-verde.mjs';

/** Marca de la ejecución, para nombrar log y carpeta de diagnóstico. */
const MARCA = new Date().toISOString().replace(/[:.]/g, '-');

/** Argumentos que recibe Playwright (`npm run e2e -- <args>`). */
const ARGUMENTOS = process.argv.slice(2);

/** Intentos del preflight del Edge remoto. */
const INTENTOS_CDP = 3;

/** Máximo de logs de servidor que se conservan. */
const LOGS_A_CONSERVAR = 5;

/** Resultados en JSON de esta ejecución: se leen antes de vaciar `tmp/`. */
function rutaResultados() {
    return rutaRuntime('tmp', 'resultados.json');
}

/** Preflight del Edge remoto: sin CDP no hay navegador; tres intentos y aborta con motivo (F1). */
async function comprobarCdp() {
    cargarEnv();

    const url = process.env.E2E_CDP_URL;

    if (!url) {
        console.log('[lanzador] sin E2E_CDP_URL: no hay preflight del navegador.');
        return;
    }

    for (let intento = 1; intento <= INTENTOS_CDP; intento += 1) {
        try {
            const respuesta = await fetch(new URL('/json/version', url), { signal: AbortSignal.timeout(5000) });

            if (!respuesta.ok) throw new Error(`respuesta ${respuesta.status}`);

            console.log(`[lanzador] Edge accesible por CDP (intento ${intento}).`);

            return;
        } catch (error) {
            if (intento === INTENTOS_CDP) {
                throw new Error(`el Edge no responde por CDP tras ${INTENTOS_CDP} intentos (${error.message}): revisa E2E_CDP_URL y que el navegador esté abierto`);
            }

            await new Promise((resolver) => setTimeout(resolver, 1000 * intento));
        }
    }
}

/** Prepara el directorio de ejecución y devuelve el entorno del hijo. */
function prepararRuntime() {
    // Los logs y diagnósticos pueden llevar datos reales: el runtime queda solo para su usuario.
    fs.mkdirSync(dirRuntime(), { recursive: true, mode: 0o700 });
    fs.chmodSync(dirRuntime(), 0o700);

    for (const subdirectorio of SUBDIRECTORIOS) {
        fs.mkdirSync(rutaRuntime(subdirectorio), { recursive: true });
    }

    const directorioTemporal = rutaRuntime('tmp');

    fs.mkdirSync(rutaRuntime('diagnostico', `ejecucion-${MARCA}`), { recursive: true });

    return {
        ...process.env,
        TMPDIR: directorioTemporal,
        TMP: directorioTemporal,
        TEMP: directorioTemporal,
        PLAYWRIGHT_TRANSFORM_CACHE_DIR: rutaRuntime('cache'),
        E2E_MARCA_EJECUCION: MARCA
    };
}

/** Vacía el contenido de un directorio sin borrar el directorio. */
function vaciar(directorio) {
    if (!fs.existsSync(directorio)) return;

    for (const entrada of fs.readdirSync(directorio)) {
        fs.rmSync(path.join(directorio, entrada), { recursive: true, force: true });
    }
}

/**
 * Borra ÚNICAMENTE la carpeta de diagnóstico de la marca indicada.
 *
 * No toca otras carpetas `ejecucion-*` (son evidencia de ejecuciones anteriores) ni
 * ficheros sueltos de `diagnostico/`. Se exporta para poder verificarla en aislamiento.
 *
 * @param {string} marca Sufijo de la carpeta `ejecucion-<marca>`.
 * @param {string} [base] Directorio del runtime; por defecto, el de la suite.
 * @returns {boolean} `true` si existía la carpeta de esa marca y se borró.
 */
export function limpiarDiagnosticoDeEstaEjecucion(marca, base = dirRuntime()) {
    const ruta = path.join(base, 'diagnostico', `ejecucion-${marca}`);

    if (!fs.existsSync(ruta) || !fs.statSync(ruta).isDirectory()) return false;

    fs.rmSync(ruta, { recursive: true, force: true });

    return true;
}

/** Deja los últimos `LOGS_A_CONSERVAR` logs `servidor-<marca ISO>.log`; al llegar el sexto retira el más antiguo. */
export function rotarLogs(directorio = rutaRuntime('logs')) {
    if (!fs.existsSync(directorio)) return;

    const ordenados = fs
        .readdirSync(directorio)
        .filter((nombre) => nombre.startsWith('servidor-') && nombre.endsWith('.log'))
        .sort();

    for (const nombre of ordenados.slice(0, -LOGS_A_CONSERVAR)) {
        fs.rmSync(path.join(directorio, nombre), { force: true });
    }
}

/** Resuelve el CLI de Playwright instalado en `e2e/`. */
function rutaCliPlaywright() {
    const candidatos = [path.join(DIR_E2E, 'node_modules', '@playwright', 'test', 'cli.js'), path.join(DIR_E2E, 'node_modules', 'playwright', 'cli.js')];

    const encontrado = candidatos.find((ruta) => fs.existsSync(ruta));

    if (!encontrado) {
        throw new Error('No se encontró el CLI de Playwright. Ejecuta `npm ci` dentro de e2e/.');
    }

    return encontrado;
}

/** Ejecuta Playwright con el entorno preparado. */
function ejecutarPlaywright(entorno, { conJson }) {
    return new Promise((resolver, rechazar) => {
        const argumentos = [rutaCliPlaywright(), 'test', ...ARGUMENTOS, ...(conJson ? ['--add-reporter', 'json'] : [])];
        const opciones = { cwd: DIR_E2E, stdio: 'inherit', env: conJson ? { ...entorno, PLAYWRIGHT_JSON_OUTPUT_NAME: rutaResultados() } : entorno };
        const hijo = spawn(process.execPath, argumentos, opciones);

        hijo.on('error', rechazar);
        hijo.on('exit', (codigo, senal) => {
            if (senal) {
                rechazar(new Error(`Playwright terminó por la señal ${senal}`));
                return;
            }

            resolver(codigo ?? 1);
        });
    });
}

/**
 * Las 10 pruebas más lentas del JSON de resultados. `reportSlowTests` no sirve: informa de ficheros
 * y descarta lo repartido entre workers (F1).
 */
function topLentas() {
    let datos;

    try {
        datos = JSON.parse(fs.readFileSync(rutaResultados(), 'utf8'));
    } catch {
        console.warn('[lanzador] sin JSON de resultados: no se pueden listar las más lentas.');
        return;
    }

    const pruebas = [];
    const recorrer = (suite, prefijo = '') => {
        for (const hija of suite.suites ?? []) recorrer(hija, `${prefijo}${hija.title} › `);

        for (const spec of suite.specs ?? []) {
            for (const prueba of spec.tests ?? []) {
                for (const resultado of prueba.results ?? []) {
                    pruebas.push({ titulo: prefijo + spec.title, ms: resultado.duration, estado: resultado.status });
                }
            }
        }
    };

    for (const suite of datos.suites ?? []) recorrer(suite);

    if (pruebas.length === 0) return;

    pruebas.sort((a, b) => b.ms - a.ms);

    console.log('[lanzador] 10 pruebas más lentas de esta ejecución:');

    for (const { titulo, ms, estado } of pruebas.slice(0, 10)) {
        console.log(`  ${(ms / 1000).toFixed(1)} s  ${estado}  ${titulo}`);
    }
}

/** Copia el JSON de resultados a `os.tmpdir()/timon-e2e-tiempos` antes de vaciar `tmp/` (O-32). */
export function conservarResultados(nombre = process.env.E2E_NOMBRE_PASADA, origen = rutaResultados(), directorio = path.join(os.tmpdir(), 'timon-e2e-tiempos')) {
    if (!fs.existsSync(origen) || fs.statSync(origen).size === 0) return null;

    fs.mkdirSync(directorio, { recursive: true, mode: 0o700 });
    const ruta = path.join(directorio, `${path.basename(nombre || `resultados-${MARCA}`).replace(/\.json$/, '')}.json`);
    fs.copyFileSync(origen, ruta);
    fs.chmodSync(ruta, 0o600);

    return ruta;
}

/** Limpieza final: siempre, también con fallos. */
async function limpiar({ codigo, inicio, entorno, conFiltro }) {
    try {
        await pararServidores({ silencioso: codigo === 0 });
    } catch (error) {
        console.warn(`[lanzador] no se pudo parar los servidores: ${error.message}`);
    }

    if (codigo === 0 && !conFiltro) {
        try {
            guardarUltimoVerde({ duracionMs: Date.now() - inicio, marca: entorno.E2E_MARCA_EJECUCION });
            console.log('[lanzador] guardado e2e/.last-green.json');
        } catch (error) {
            console.warn(`[lanzador] no se pudo guardar el último verde: ${error.message}`);
        }
    } else if (codigo === 0) {
        // F1: un verde filtrado no es referencia de la suite.
        console.log('[lanzador] ejecución filtrada: NO se guarda e2e/.last-green.json (solo con la suite completa).');
    }

    if (codigo !== 0) {
        console.warn(`[lanzador] ejecución con fallos: se conservan logs y diagnósticos de ${entorno.E2E_MARCA_EJECUCION}`);
        console.warn(`[lanzador] revisa ${rutaRuntime('logs')} y ${rutaRuntime('artifacts')}`);
    }

    try {
        const copia = conservarResultados();
        if (copia) console.log(`[lanzador] resultados conservados en ${copia}`);
    } catch (error) {
        console.warn(`[lanzador] no se pudo conservar el JSON de resultados: ${error.message}`);
    }

    vaciar(rutaRuntime('tmp'));

    // Solo se retira la carpeta de diagnóstico de ESTA ejecución (vacía si todo fue bien).
    // Las de ejecuciones anteriores se conservan como evidencia (fase 0 y banco de git-crypt).
    if (codigo === 0) {
        limpiarDiagnosticoDeEstaEjecucion(entorno.E2E_MARCA_EJECUCION);
    }

    fs.rmSync(rutaRuntime('estado'), { recursive: true, force: true });
    rotarLogs();

    console.log(`[lanzador] runtime: ${dirRuntime()}`);
}

/** Ejecuta la suite y devuelve el código de salida. */
async function principal() {
    const inicio = Date.now();
    const conFiltro = ARGUMENTOS.length > 0;
    // El JSON se añade siempre salvo con `--list` y salvo que el usuario ya pida el reporter `json`.
    const conJson = !ARGUMENTOS.includes('--list') && !/--reporter[= ]\S*json/.test(ARGUMENTOS.join(' '));
    let codigo = 1;
    let entorno = null;

    console.log(`[lanzador] ejecución ${MARCA}${conFiltro ? ' (filtrada: no guarda .last-green)' : ''}`);
    console.log(`[lanzador] ${resumenDrift()}`);

    if (usarReplicaPorDefecto()) {
        console.log(`[lanzador] base sin indicar: se usa la réplica ${BASE_REPLICA}`);

        if (!ARGUMENTOS.includes('--list') && !fs.existsSync(CONEXION_REPLICA)) {
            console.error('[lanzador] no hay réplica: créala con `node e2e/scripts/replica.mjs crear` (ver e2e/README.md) o indica la base con E2E_BASES_PERMITIDAS y DB_CONFIG_PATH.');
            return codigo;
        }
    }

    try {
        await comprobarCdp();

        entorno = prepararRuntime();
        codigo = await conTiempo('suite', () => ejecutarPlaywright(entorno, { conJson }));

        if (conJson) topLentas();
    } catch (error) {
        console.error(`[lanzador] ${error.message}`);
        codigo = 1;
    } finally {
        if (entorno) await conTiempo('limpieza', () => limpiar({ codigo, inicio, entorno, conFiltro }));

        console.log(`[tiempo] total: ${segundos(Date.now() - inicio)}`);
    }

    return codigo;
}

/**
 * El módulo se ejecuta solo cuando se invoca directamente (`node lanzador.mjs`).
 * Al importarlo (por ejemplo, para probar `limpiarDiagnosticoDeEstaEjecucion`) no
 * lanza la suite.
 */
const seEjecutaDirectamente = Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (seEjecutaDirectamente) {
    process.exit(await principal());
}
