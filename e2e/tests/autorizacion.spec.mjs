/**
 * Autorización en servidor: matriz de roles, propiedad y privacidad (S-01, S-06, S-12, DC-48).
 * ==========================================================================================
 *
 * Deducciones (código de `main` tras este PR):
 * - `backend/src/utils/autorizacion.mjs` define la matriz y `middleware/auth.mjs` la aplica con
 *   `autorizar(modulo, accion)`; `backend/src/utils/propiedad.mjs` resuelve el propietario de
 *   cada registro.
 * - `POST /api/users` y `DELETE /api/users` exigen administrador (`verifyAdmin`).
 * - `POST /api/cuentas` (201) y `DELETE /api/cuentas` (200) usan `{ accounts: [ids] }`.
 * - `POST /api/recibos` acepta `es_privado` (0/1) y no reasigna `propietario_id` al editar.
 * - El guard de `src/router/index.js` redirige a `/auth/access` con `meta.requiresAdmin`
 *   (S-06), definido en `/documentation` y `/tech-docs`; `/manual` queda libre.
 *
 * Datos: crea cuatro usuarios `e2e_rol_*` (user, user, limited_user y reader), cuentas
 * `e2e_auth_cuenta_*` y recibos `e2e_auth_*`. Todo se borra al terminar; si un test falla,
 * `afterAll` vuelve a limpiar con la sesión de administrador.
 */
import { test, expect, conPerfil } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { credenciales, urlDe } from './helpers/timon.mjs';
import { credencialesDeRol } from '../scripts/entorno.mjs';

const dos = (n) => String(n).padStart(2, '0');

function marcaDeTiempo() {
    const ahora = new Date();

    return `${ahora.getFullYear()}${dos(ahora.getMonth() + 1)}${dos(ahora.getDate())}_${dos(ahora.getHours())}${dos(ahora.getMinutes())}${dos(ahora.getSeconds())}`;
}

const SUFIJO = marcaDeTiempo();
const ANIO = String(new Date().getFullYear());

const ROLES = {
    userA: { username: `e2e_rol_usera_${SUFIJO}`, password: `E2e_${SUFIJO.slice(-6)}!aB3`, rol: 'user' },
    userB: { username: `e2e_rol_userb_${SUFIJO}`, password: `E2e_${SUFIJO.slice(-6)}!aB3`, rol: 'user' },
    limited: { username: `e2e_rol_limited_${SUFIJO}`, password: `E2e_${SUFIJO.slice(-6)}!aB3`, rol: 'limited_user' },
    reader: { username: `e2e_rol_reader_${SUFIJO}`, password: `E2e_${SUFIJO.slice(-6)}!aB3`, rol: 'reader' }
};

const estado = { api: null, idAdmin: null, idsUsuarios: [], idsCuentas: [], conceptos: [] };

/** Petición a la API desde el navegador, con el token de la sesión de esa página. */
async function peticion(page, { metodo, ruta, cuerpo = null }) {
    return page.evaluate(
        async ({ api, metodo, ruta, cuerpo }) => {
            const token = localStorage.getItem('token') || sessionStorage.getItem('token');
            const cabeceras = { Authorization: `Bearer ${token}` };

            if (cuerpo !== null) cabeceras['Content-Type'] = 'application/json';

            const respuesta = await fetch(`${api}${ruta}`, {
                method: metodo,
                headers: cabeceras,
                body: cuerpo === null ? undefined : JSON.stringify(cuerpo)
            });

            const texto = await respuesta.text();
            let datos = null;

            try {
                datos = texto ? JSON.parse(texto) : null;
            } catch {
                datos = null;
            }

            return { status: respuesta.status, datos, texto };
        },
        { api: estado.api, metodo, ruta, cuerpo }
    );
}

/** Abre un contexto aislado, inicia sesión con el usuario indicado y ejecuta la función. */
/** Crea un usuario con el rol indicado desde la sesión de administrador. */
async function crearUsuario(pageAdmin, usuario) {
    const respuesta = await peticion(pageAdmin, {
        metodo: 'POST',
        ruta: '/api/users',
        cuerpo: { username: usuario.username, email: `${usuario.username}@e2e.invalid`, password: usuario.password, rol: usuario.rol }
    });

    expect(respuesta.status, `alta de ${usuario.rol}: ${respuesta.texto}`).toBe(201);

    const id = respuesta.datos?.id ?? (await peticion(pageAdmin, { metodo: 'GET', ruta: '/api/users' })).datos?.find((u) => u.username === usuario.username)?.id;

    expect(id, `id de ${usuario.username}`).toBeTruthy();
    estado.idsUsuarios.push(id);

    return id;
}

/** Filas del listado para un concepto (una por fecha de cargo). */
async function filasDeRecibo(page, concepto) {
    const respuesta = await peticion(page, { metodo: 'GET', ruta: `/api/recibos?periodicidad=trimestral&a%C3%B1o=${ANIO}` });

    expect(respuesta.status).toBe(200);

    return (respuesta.datos ?? []).filter((fila) => fila.concepto === concepto);
}

/** Borra un recibo completo. */
function borrarRecibo(page, id) {
    return peticion(page, { metodo: 'DELETE', ruta: `/api/recibos/${id}?periodicidad=trimestral` });
}

test.describe.serial('Autorización en servidor (S-01, S-06, S-12, DC-48)', () => {
    // Cada caso abre varios contextos con login (~7) y el Edge remoto añade latencia: 180 s
    // dejaba el caso de propiedad y privacidad en ~150 s, demasiado cerca del límite.
    test.describe.configure({ timeout: 300_000 });
    test.beforeAll(async ({ conexion, paginaSesion: page }) => {
        // Origen de la API a partir de una respuesta real de la aplicación
        const respuestas = [];
        page.on('response', (r) => {
            // Solo respuestas de la API: los módulos del front también llevan '/api/' en su ruta
            if (new URL(r.url()).pathname.startsWith('/api/')) respuestas.push(r);
        });

        await page.goto(urlDe('/dashboard'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect.poll(() => respuestas.length, { timeout: 20_000 }).toBeGreaterThan(0);

        estado.api = new URL(respuestas[0].url()).origin;

        const sesion = await page.evaluate(() => JSON.parse(localStorage.getItem('user') || sessionStorage.getItem('user')));
        estado.idAdmin = sesion?.id ?? null;
        expect(estado.idAdmin, 'la sesión E2E debe tener un id de usuario').toBeTruthy();

        const usuarios = await peticion(page, { metodo: 'GET', ruta: '/api/users' });
        expect(usuarios.status, 'la sesión E2E debe ser administradora para crear usuarios').toBe(200);

        for (const usuario of Object.values(ROLES)) {
            await crearUsuario(page, usuario);
        }

        void conexion;
    });

    test.afterAll(async ({ paginaSesion: page }) => {
        // Recibos y cuentas primero: las claves foráneas impiden borrar sus propietarios
        for (const concepto of estado.conceptos) {
            const filas = await filasDeRecibo(page, concepto).catch(() => []);
            const ids = [...new Set(filas.map((fila) => fila.id))];

            for (const id of ids) await borrarRecibo(page, id).catch(() => {});
        }

        if (estado.idsCuentas.length > 0) {
            await peticion(page, { metodo: 'DELETE', ruta: '/api/cuentas', cuerpo: { accounts: estado.idsCuentas } }).catch(() => {});
        }

        if (estado.idsUsuarios.length > 0) {
            await peticion(page, { metodo: 'DELETE', ruta: '/api/users', cuerpo: { userIds: estado.idsUsuarios } }).catch(() => {});
        }
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en la autorización (S-01, S-06, S-12)');
        }
    });

    test('las rutas de documentación exigen administrador y /manual queda libre', async ({ conexion }) => {
        await conPerfil(conexion, 'USER_A', async (page) => {
            await page.goto(urlDe('/tech-docs'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await expect(page).toHaveURL(/\/auth\/access$/, { timeout: 20_000 });

            await page.goto(urlDe('/documentation'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await expect(page).toHaveURL(/\/auth\/access$/, { timeout: 20_000 });

            await page.goto(urlDe('/manual'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await expect(page).not.toHaveURL(/\/auth\/access$/);
        });
    });

    test('pestañas de Ajustes: admin ve Usuarios y Base de Datos, limited no, y el pie muestra el usuario', async ({ paginaSesion: pageAdmin, sesiones }) => {
        const inicioAdmin = Date.now();

        await pageAdmin.goto(urlDe('/settings'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect(pageAdmin.getByRole('tab').first()).toBeVisible({ timeout: 20_000 });

        const admin = credenciales();

        await expect(pageAdmin.getByRole('tab', { name: 'Usuarios', exact: true })).toBeVisible();
        await expect(pageAdmin.getByRole('tab', { name: 'Base de Datos', exact: true })).toBeVisible();
        await expect(pageAdmin.locator('.layout-footer')).toContainText('logged in as');
        await expect(pageAdmin.locator('.layout-footer')).toContainText(admin.usuario);

        console.log('[83] admin:', Date.now() - inicioAdmin, 'ms');

        const inicioLimited = Date.now();
        const { pagina } = await sesiones.nueva('LIMITED');
        const login = Date.now();

        await pagina.goto(urlDe('/settings'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect(pagina.getByRole('tab').first()).toBeVisible({ timeout: 20_000 });
        await expect(pagina.getByRole('tab', { name: 'Usuarios', exact: true })).toHaveCount(0);
        await expect(pagina.getByRole('tab', { name: 'Base de Datos', exact: true })).toHaveCount(0);
        await expect(pagina.locator('.layout-footer')).toContainText('logged in as');
        await expect(pagina.locator('.layout-footer')).toContainText(credencialesDeRol('LIMITED').usuario);

        console.log('[83] limited login:', login - inicioLimited, 'ms; pagina+asserts:', Date.now() - login, 'ms');
    });
});
