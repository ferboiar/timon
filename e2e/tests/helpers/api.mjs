/**
 * Utilidades de API para los specs E2E que necesitan comprobar respuestas del servidor.
 * La sesión del fixture guarda el token en localStorage o sessionStorage; se reutiliza
 * desde la propia página para no duplicar credenciales ni abrir sesiones nuevas.
 */
import { apiLocal, clienteConToken, clienteDePagina } from './datos.mjs';
import { expect, urlDe } from './timon.mjs';

/** Origen real de la API, a partir de la primera respuesta /api/ de la aplicación. */
export async function origenApi(page) {
    const respuestas = [];
    const escuchar = (respuesta) => {
        if (new URL(respuesta.url()).pathname.startsWith('/api/')) respuestas.push(respuesta);
    };

    page.on('response', escuchar);
    try {
        await page.goto(urlDe('/dashboard'), { waitUntil: 'domcontentloaded' });
        await expect.poll(() => respuestas.length).toBeGreaterThan(0);
        return new URL(respuestas[0].url()).origin;
    } finally {
        page.off('response', escuchar);
    }
}

/** Petición a la API con el token de la sesión de la página. */
export async function peticionApi(page, api, { metodo, ruta, cuerpo = null }) {
    return clienteDePagina(page, api)(metodo, ruta, cuerpo);
}

/** GET de un listado y comprobación de que responde 200 con un array. */
export async function listadoApi(page, api, ruta) {
    const { status, datos, texto } = await peticionApi(page, api, { metodo: 'GET', ruta });

    if (status !== 200 || !Array.isArray(datos)) {
        throw new Error(`GET ${ruta} respondió ${status}: ${texto}`);
    }

    return datos;
}

/**
 * Reenvía una petición interceptada a la API local y devuelve su respuesta. `ruta.fetch()` sale del contenedor, no del
 * navegador, y desde ahí la dirección que ve el navegador puede llevar a otro servicio (O-53).
 */
export function reenviarALocal(ruta) {
    const { pathname, search } = new URL(ruta.request().url());

    return ruta.fetch({ url: `${apiLocal()}${pathname}${search}` });
}

/** Cliente HTTP directo a partir de un `storageState` de Playwright. */
export function clienteDeEstado(storageState, { api = apiLocal() } = {}) {
    const token = (storageState?.origins ?? []).flatMap((o) => o.localStorage ?? []).find((item) => item.name === 'token')?.value;

    if (!token) throw new Error('El storageState no contiene token de sesión');

    return clienteConToken(token, { api });
}

/** Id del usuario de la sesión guardada. */
export async function idDeSesion(page) {
    return page.evaluate(() => {
        const guardado = localStorage.getItem('user') || sessionStorage.getItem('user');
        return guardado ? (JSON.parse(guardado)?.id ?? null) : null;
    });
}
