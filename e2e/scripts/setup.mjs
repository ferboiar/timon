/**
 * `globalSetup` de Playwright: entorno listo antes de los tests.
 * =============================================================
 *
 * - Comprueba front y back; si ya están vivos, no los toca; si falta alguno, confirma la
 *   base configurada y los arranca en un grupo propio (ver `servidores.mjs`).
 * - Calienta el arranque en frío (O-14): carga el login y Ajustes en un contexto desechable
 *   y espera elementos que solo existen con Vue montado, para que la primera prueba no pague
 *   la compilación de Vite y `retries` pueda seguir en 0.
 * - Informa del drift respecto al último verde (`ultimo-verde.mjs`).
 */
import fs from 'node:fs';
import path from 'node:path';

import { chromium } from '@playwright/test';

import { barrerHuerfanos, clienteAdmin } from '../tests/helpers/datos.mjs';
import { baseUrl, baseUrlRespaldo, credenciales, elegirBaseUrl, rutaRuntime } from './entorno.mjs';
import { asegurarServidores, comprobarBaseEnMarcha, nombreBaseConfigurada } from './servidores.mjs';
import { conTiempo } from './tiempo.mjs';
import { iniciarSesion } from '../tests/helpers/timon.mjs';
import { resumenDrift } from './ultimo-verde.mjs';

/**
 * Rutas que la primera prueba de cada spec necesita ya compiladas, con el elemento que
 * demuestra que el componente de Vue está montado.
 */
const CALENTAMIENTO = [
    { ruta: '/auth/login', selector: '#username' },
    { ruta: '/settings', selector: '[role="tab"]' }
];

/** Plazo del calentamiento: el primer `goto` de un contexto nuevo compila la ruta entera. */
const PLAZO_CALENTAMIENTO = 90_000;

/**
 * Intentos del calentamiento. Los servidores se acaban de arrancar y el primer `goto` puede
 * llegar antes de que Vite atienda en la dirección que ve el Edge (O-14, observado el 2026-11-20).
 */
const INTENTOS_CALENTAMIENTO = 3;

/** Espera entre intentos del calentamiento. */
const ESPERA_CALENTAMIENTO = 5_000;

/** Carga una ruta del calentamiento y espera un elemento montado por Vue. */
async function calentarPagina(pagina, { ruta, selector }) {
    await pagina.goto(ruta, { waitUntil: 'domcontentloaded', timeout: PLAZO_CALENTAMIENTO });
    await pagina.locator(selector).first().waitFor({ state: 'visible', timeout: PLAZO_CALENTAMIENTO });
}

/** Plazo de la sonda de alcance (O-33, O-34): solo espera la respuesta del front, no su compilación. */
const PLAZO_SONDA = 5_000;

/** ¿Llega el navegador al front en `url`? Cualquier respuesta HTTP cuenta; la compilación de Vite la cubre el calentamiento. */
async function llegaElNavegador(navegador, url) {
    let contexto = null;

    try {
        contexto = await navegador.newContext({ viewport: null });
        const pagina = await contexto.newPage();

        await pagina.goto(new URL('/auth/login', url).toString(), { waitUntil: 'commit', timeout: PLAZO_SONDA });

        return true;
    } catch {
        return false;
    } finally {
        await contexto?.close().catch(() => {});
    }
}

/**
 * Si hay `E2E_BASE_URL_BACKUP` y `E2E_BASE_URL` no responde desde el navegador, usa la de respaldo
 * en el resto de la ejecución (O-33). Los workers heredan `process.env` y `baseUrl()` se lee en
 * ellos; `use.baseURL` de la configuración se evalúa antes del setup y no cambia (los contextos de
 * `fixtures.mjs` pasan `baseURL` explícito). No se imprimen las URLs.
 */
async function elegirFront(navegador) {
    const { url, conmutada } = await elegirBaseUrl((candidata) => llegaElNavegador(navegador, candidata));

    if (!url) {
        console.warn('[base-url] ni E2E_BASE_URL ni E2E_BASE_URL_BACKUP responden desde el navegador; se sigue con E2E_BASE_URL.');
        return;
    }

    if (conmutada) {
        process.env.E2E_BASE_URL = url;
        console.warn('[base-url] E2E_BASE_URL no responde desde el navegador: se usa E2E_BASE_URL_BACKUP en el resto de la ejecución.');
    }
}

/**
 * Compila y monta las rutas del calentamiento antes de la primera prueba.
 *
 * Se conecta al mismo Edge por CDP que usa la suite y abre un contexto desechable por intento,
 * que se cierra al terminar; nunca se llama a `navegador.close()` (cerraría el Edge del usuario).
 * Un fallo aquí solo avisa: la suite continúa y sus propias esperas dicen qué falta (O-14).
 */
async function calentar() {
    const cdpUrl = process.env.E2E_CDP_URL;

    if (!cdpUrl) {
        console.warn('[calentamiento] sin E2E_CDP_URL: no se calienta nada.');
        return;
    }

    let navegador;

    try {
        navegador = await chromium.connectOverCDP(cdpUrl, { artifactsDir: rutaRuntime('tmp', 'artifacts-browser') });
    } catch (error) {
        console.warn(`[calentamiento] no se pudo conectar al Edge: ${error.message}`);
        return;
    }

    if (baseUrlRespaldo()) await elegirFront(navegador);

    for (let intento = 1; intento <= INTENTOS_CALENTAMIENTO; intento += 1) {
        let contexto = null;

        try {
            contexto = await navegador.newContext({ viewport: null, baseURL: baseUrl() });
            const pagina = await contexto.newPage();
            const [primera, ...resto] = CALENTAMIENTO;

            await calentarPagina(pagina, primera);

            // Ajustes exige sesión: es la pantalla con pestañas que usa `usuariosValidacion`.
            await iniciarSesion(pagina, credenciales(), { recordar: true });

            const rutaCache = rutaRuntime('estado', `sesiones-${process.env.E2E_MARCA_EJECUCION}.json`);
            let previo = {};

            try {
                previo = JSON.parse(fs.readFileSync(rutaCache, 'utf8'));
            } catch {
                previo = {};
            }

            fs.mkdirSync(path.dirname(rutaCache), { recursive: true });
            fs.writeFileSync(rutaCache, JSON.stringify({ ...previo, ADMIN: await contexto.storageState() }), { mode: 0o600 });
            console.log('[calentamiento] sesión de ADMIN guardada en caché de la ejecución');

            for (const entrada of resto) await calentarPagina(pagina, entrada);

            console.log(`[calentamiento] ${CALENTAMIENTO.length} rutas compiladas y montadas.`);

            return;
        } catch (error) {
            if (intento === INTENTOS_CALENTAMIENTO) {
                console.warn(`[calentamiento] no se completó tras ${INTENTOS_CALENTAMIENTO} intentos: ${error.message}`);
                return;
            }

            console.warn(`[calentamiento] intento ${intento} fallido (${error.message}); reintento en ${ESPERA_CALENTAMIENTO / 1000} s.`);
            await new Promise((resolver) => setTimeout(resolver, ESPERA_CALENTAMIENTO));
        } finally {
            await contexto?.close().catch(() => {});
        }
    }

    // No se cierra `navegador`: con CDP cerraría el Edge del usuario.
}

/** Aviso de omitidos (F1): qué variables faltan. No omite nada: eso lo decide `test.skip`. */
function avisarOmitidos() {
    const faltan = [];

    if (!process.env.E2E_MANT_USER || !process.env.E2E_MANT_PASSWORD) faltan.push('E2E_MANT_USER/E2E_MANT_PASSWORD (b, h1, h2, h3)');
    if (!process.env.E2E_LOG_SERVIDOR) faltan.push('E2E_LOG_SERVIDOR (g2)');
    if (!process.env.E2E_DB_CONFIG) faltan.push('E2E_DB_CONFIG (g3 y los recibos de un año anterior)');

    if (faltan.length > 0) {
        console.warn(`[omitidos] faltan ${faltan.join(' · ')}: esos casos se omitirán. Revisa el escenario en e2e/README.md`);
    } else {
        console.log('[omitidos] entorno completo: los casos destructivos solo se omitirán si la base en uso no termina en _test');
    }
}

export default async function setup() {
    if (!process.env.E2E_MARCA_EJECUCION) {
        process.env.E2E_MARCA_EJECUCION = `runner-${process.pid}`;
    }

    await asegurarServidores();
    await conTiempo('barrido', async () => {
        const resultado = await barrerHuerfanos(await clienteAdmin(), { base: nombreBaseConfigurada() });
        comprobarBaseEnMarcha(resultado.base);

        const rutaBase = rutaRuntime('estado', 'restos-base.json');

        fs.mkdirSync(path.dirname(rutaBase), { recursive: true });
        fs.writeFileSync(rutaBase, JSON.stringify({ claves: resultado.claves }), { mode: 0o600 });
    });
    avisarOmitidos();
    await conTiempo('calentamiento', calentar);

    console.log(`[triage] ${resumenDrift()}`);
}
