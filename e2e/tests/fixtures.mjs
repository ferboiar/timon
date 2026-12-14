/**
 * Fixtures de la suite E2E de Timón.
 * ==================================
 *
 * Diseño (verificado en la iteración 2 con Playwright 1.65.0 sobre `connectOverCDP`):
 * - `conexion` (worker): una sola conexión CDP al Edge del portátil, con
 *   `artifactsDir` dentro del runtime para que Playwright no deje carpetas sueltas en la
 *   raíz de `/tmp`. Nunca se cierra: `browser.close()` cerraría Edge.
 * - `paginaAuth` (test): **contexto propio** (`browser.newContext`, incógnito) con
 *   `viewport: null`. Aísla los tests de autenticación del perfil del usuario. Ninguno revoca
 *   `E2E_USER`: el logout y F-54 cierran la sesión de `e2e_usuario_sesion` (F4, S-04a/DC-62), así
 *   que la sesión compartida del administrador sigue valiendo.
 * - `contextoSesion` (worker): **un** contexto y **una** pestaña para toda la ejecución, creados
 *   con el `storageState` del administrador de la caché de sesiones (un solo login por ejecución).
 * - `paginaSesion` (test): entrega esa pestaña. Su sesión es la del administrador `E2E_USER`,
 *   que ya no se revoca en ningún test (F4): `auth.spec.mjs` cierra sesión con `usuario_sesion`.
 * - `sesiones` (worker): una sesión por perfil con `storageState` (F4), capturada una vez por
 *   ejecución. Ver el comentario del fixture.
 * - La ventana se maximiza por CDP al empezar (si `E2E_MAXIMIZAR_VENTANA` no es `0`) y se
 *   restaura al terminar con los límites originales.
 */
import { test as base, chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

import { baseUrl, credencialesDeRol, debeMaximizarVentana, rutaRuntime } from '../scripts/entorno.mjs';
import { credenciales, iniciarSesion } from './helpers/timon.mjs';
import { observarPagina } from './helpers/diagnostico.mjs';

/** Maximiza la ventana de la pestaña mediante el protocolo CDP. */
async function maximizarVentana(pagina) {
    const sesion = await pagina.context().newCDPSession(pagina);
    const { windowId, bounds } = await sesion.send('Browser.getWindowForTarget');

    await sesion.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });

    return { sesion, windowId, bounds };
}

/** Devuelve la ventana a su estado y tamaño originales. */
async function restaurarVentana(estado) {
    const { sesion, windowId, bounds } = estado;

    await sesion.send('Browser.setWindowBounds', {
        windowId,
        bounds: {
            windowState: 'normal',
            left: bounds.left,
            top: bounds.top,
            width: bounds.width,
            height: bounds.height
        }
    });
}

/**
 * Estado de sesión por perfil (F4). La clave es la marca del lanzador, no el PID del worker:
 * cada fichero de spec recrea el worker y con el PID no habría reutilización entre ficheros.
 * El fichero contiene tokens: modo 600, dentro del runtime (ignorado por git) y nunca se imprime.
 */
function rutaSesiones() {
    // Sin lanzador, la clave es el PID del proceso de Playwright (`process.ppid`), compartido por
    // los workers de esa ejecución: cada pasada usa su fichero y no hereda tokens de la anterior.
    return rutaRuntime('estado', `sesiones-${process.env.E2E_MARCA_EJECUCION ?? `runner-${process.ppid}`}.json`);
}

function leerSesiones() {
    try {
        return JSON.parse(fs.readFileSync(rutaSesiones(), 'utf8'));
    } catch {
        return {};
    }
}

function guardarSesiones(estados) {
    // Se fusiona con lo que ya hay en disco: `sesiones` y `contextoSesion` comparten la caché.
    const fusion = { ...leerSesiones(), ...estados };

    fs.mkdirSync(path.dirname(rutaSesiones()), { recursive: true });
    fs.writeFileSync(rutaSesiones(), JSON.stringify(fusion), { mode: 0o600 });
    Object.assign(estados, fusion);
}

/** Credenciales de un perfil de la caché: el plantel o el administrador `E2E_USER`. */
function credencialesDe(clave) {
    return clave === 'ADMIN' ? credenciales() : credencialesDeRol(clave);
}

/** `storageState` de un perfil; hace su único login (con «Recordarme») si no está en la caché. */
async function estadoDe(conexion, estados, clave) {
    if (!estados[clave]) {
        const contexto = await conexion.newContext({ viewport: null, baseURL: baseUrl() });
        const pagina = await contexto.newPage();

        // Siembra única desde una página pública: la reserva que prevé el plan.
        await pagina.goto('/pages/notfound', { waitUntil: 'domcontentloaded', timeout: 45_000 });

        try {
            await iniciarSesion(pagina, credencialesDe(clave), { recordar: true });
        } catch (error) {
            await contexto.close().catch(() => {});

            const pista = clave === 'ADMIN' ? ' Revisa E2E_USER/E2E_PASSWORD.' : ' ¿Falta el plantel? Ejecuta e2e/scripts/sembrar-usuarios.mjs contra la base de pruebas.';

            throw new Error(`No se pudo iniciar sesión como «${clave}» (${error.message.split('\n')[0]}).${pista}`);
        }

        estados[clave] = await contexto.storageState();
        guardarSesiones(estados);
        await contexto.close().catch(() => {});
    }

    return estados[clave];
}

/** Estado de sesión cacheado de un perfil (F4/F5): un login por perfil y ejecución. */
export async function estadoDePerfil(conexion, clave) {
    return estadoDe(conexion, leerSesiones(), clave);
}

/** Adaptador de la fixture: contexto por perfil; si la página nace en blanco, la lleva al origen. */
export async function conPerfil(conexion, clave, funcion, opciones = {}) {
    const storageState = await estadoDePerfil(conexion, clave);
    const contexto = await conexion.newContext({ viewport: null, baseURL: baseUrl(), storageState, ...opciones });
    const page = await contexto.newPage();

    if (page.url() === 'about:blank') {
        await page.goto('/favicon.ico', { waitUntil: 'commit', timeout: 45_000 });

        let token = null;

        try {
            token = await page.evaluate(() => localStorage.getItem('token'));
        } catch {
            // Un documento de imagen puede no exponer localStorage; se usa la página de la app.
        }

        if (!token) await page.goto('/pages/notfound', { waitUntil: 'domcontentloaded', timeout: 45_000 });
    }

    try {
        return await funcion(page);
    } finally {
        await contexto.close().catch(() => {});
    }
}

export const test = base.extend({
    /** Conexión CDP única por worker. */
    conexion: [
        // Playwright exige que el primer argumento del fixture sea un patrón de objeto;
        // aquí no se necesita ningún fixture, de ahí el objeto vacío.
        // eslint-disable-next-line no-empty-pattern
        async ({}, use) => {
            const cdpUrl = process.env.E2E_CDP_URL;

            if (!cdpUrl) throw new Error('Falta E2E_CDP_URL en e2e/.env');

            const navegador = await chromium.connectOverCDP(cdpUrl, {
                artifactsDir: rutaRuntime('tmp', 'artifacts-browser')
            });

            await use(navegador);

            // No se llama a navegador.close(): con CDP cerraría Edge.
        },
        { scope: 'worker' }
    ],

    /** Página aislada para los tests de autenticación (contexto propio por test). */
    paginaAuth: async ({ conexion }, use) => {
        const contexto = await conexion.newContext({ viewport: null, baseURL: baseUrl() });
        const pagina = await contexto.newPage();

        observarPagina(pagina);

        try {
            await use(pagina);
        } finally {
            await contexto.close().catch(() => {});
        }
    },

    /** Contexto y pestaña de la sesión del administrador, reutilizada de la caché por ejecución. */
    contextoSesion: [
        async ({ conexion }, use) => {
            const storageState = await estadoDe(conexion, leerSesiones(), 'ADMIN');
            const contexto = await conexion.newContext({ viewport: null, baseURL: baseUrl(), storageState });
            const pagina = await contexto.newPage();

            observarPagina(pagina);

            let ventana = null;

            if (debeMaximizarVentana()) {
                ventana = await maximizarVentana(pagina).catch((error) => {
                    console.warn(`[ventana] no se pudo maximizar: ${error.message}`);
                    return null;
                });
            }

            console.log('[sesion] sesión del administrador reutilizada de la caché de la ejecución');

            await use({ contexto, pagina, ventana });

            if (ventana) await restaurarVentana(ventana).catch(() => {});
            await contexto.close().catch(() => {});
        },
        { scope: 'worker' }
    ],

    /** Sesiones por perfil con `storageState` (F4): un solo login por perfil y ejecución. */
    sesiones: [
        async ({ conexion }, use) => {
            const estados = leerSesiones();
            const abiertos = [];

            /** Contexto aislado y autenticado para la clave del plantel (o `ADMIN`). */
            const nueva = async (clave) => {
                const contexto = await conexion.newContext({ viewport: null, baseURL: baseUrl(), storageState: await estadoDe(conexion, estados, clave) });
                abiertos.push(contexto);

                return { contexto, pagina: await contexto.newPage() };
            };

            await use({ nueva });

            for (const contexto of abiertos) await contexto.close().catch(() => {});
        },
        // atajo: si el token guardado se revoca a mitad de la ejecución, el contexto nace sin
        // sesión y se verá en el primer test que lo use. Revisar cuando F5 consuma la fixture.
        { scope: 'worker' }
    ],

    /** Pestaña de la sesión compartida del administrador. */
    paginaSesion: async ({ contextoSesion }, use) => {
        await use(contextoSesion.pagina);
    }
});

export { expect };
