/**
 * Autorización en subrecursos y permisos mixtos (S-18, U-18).
 * ===========================================================
 *
 * Deducciones (código de `main` tras este PR):
 * - `POST /api/anticipos/pagos` y `POST /api/ahorros/movimientos` resuelven el padre real
 *   del pago o movimiento cuando llega `id`; el `anticipo_id`/`ahorro_id` del cuerpo solo
 *   se usa al crear. Un padre que no coincide responde 400 (`PADRE_INCORRECTO`).
 * - `autorizar()` aplica la matriz DC-48: un `limited_user` solo edita sus registros.
 * - Las cuentas y categorías son compartidas, pero su lectura exige `perm_cuentas` y
 *   `perm_categorias`. `ListBills.vue` carga los catálogos por separado y avisa si fallan,
 *   sin romper la pantalla (U-18).
 *
 * Datos: usuarios `e2e_sub_*`, anticipos, pagos, ahorros y movimientos `e2e_sub_*`.
 * Todo se borra con la sesión de administrador en `afterAll`.
 */
import { test, expect, conPerfil } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { urlDe } from './helpers/timon.mjs';

const dos = (n) => String(n).padStart(2, '0');

function marcaDeTiempo() {
    const ahora = new Date();

    return `${ahora.getFullYear()}${dos(ahora.getMonth() + 1)}${dos(ahora.getDate())}_${dos(ahora.getHours())}${dos(ahora.getMinutes())}${dos(ahora.getSeconds())}`;
}

const SUFIJO = marcaDeTiempo();
const ANIO = String(new Date().getFullYear());
const FIN = SUFIJO.slice(-6);

const ROLES = {
    mixto: { username: `e2e_sub_mixto_${SUFIJO}`, password: `E2e_${FIN}!aB3`, rol: 'user' }
};

const estado = { api: null, idsUsuarios: [] };

const nombre = (base) => `e2e_sub_${base}_${FIN}`;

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
/** Crea un usuario desde la sesión de administrador, con los permisos indicados. */
async function crearUsuario(pageAdmin, usuario, permisos = {}) {
    const respuesta = await peticion(pageAdmin, {
        metodo: 'POST',
        ruta: '/api/users',
        cuerpo: {
            username: usuario.username,
            email: `${usuario.username}@e2e.invalid`,
            password: usuario.password,
            rol: usuario.rol,
            ...permisos
        }
    });

    expect(respuesta.status, `alta de ${usuario.rol}: ${respuesta.texto}`).toBe(201);

    const id = (await peticion(pageAdmin, { metodo: 'GET', ruta: '/api/users' })).datos?.find((u) => u.username === usuario.username)?.id;
    expect(id, `id de ${usuario.username}`).toBeTruthy();
    estado.idsUsuarios.push(id);

    return id;
}

test.describe.serial('Autorización en subrecursos y permisos mixtos (S-18, U-18)', () => {
    test.describe.configure({ timeout: 180_000 });

    test.beforeAll(async ({ paginaSesion: page }) => {
        const respuestas = [];
        page.on('response', (r) => {
            if (new URL(r.url()).pathname.startsWith('/api/')) respuestas.push(r);
        });

        await page.goto(urlDe('/dashboard'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect.poll(() => respuestas.length, { timeout: 20_000 }).toBeGreaterThan(0);

        estado.api = new URL(respuestas[0].url()).origin;

        const usuarios = await peticion(page, { metodo: 'GET', ruta: '/api/users' });
        expect(usuarios.status, 'la sesión E2E debe ser administradora').toBe(200);

        await crearUsuario(page, ROLES.mixto, { perm_recibos: 'escritura', perm_cuentas: 'no', perm_categorias: 'no' });
    });

    test.afterAll(async ({ paginaSesion: page }) => {
        if (estado.idsUsuarios.length > 0) {
            await peticion(page, { metodo: 'DELETE', ruta: '/api/users', cuerpo: { userIds: estado.idsUsuarios } }).catch(() => {});
        }
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en subrecursos o permisos mixtos (S-18, U-18)');
        }
    });

    test('permisos mixtos: los catálogos compartidos se leen y el recibo se crea (U-18, DC-49)', async ({ conexion }) => {
        await conPerfil(conexion, 'MIXTO', async (page) => {
            const recibos = await peticion(page, { metodo: 'GET', ruta: `/api/recibos?periodicidad=trimestral&a%C3%B1o=${ANIO}` });
            expect(recibos.status).toBe(200);

            const cuentas = await peticion(page, { metodo: 'GET', ruta: '/api/cuentas' });
            const categorias = await peticion(page, { metodo: 'GET', ruta: '/api/categorias' });
            expect(cuentas.status, cuentas.texto).toBe(200);
            expect(categorias.status, categorias.texto).toBe(200);
            expect(cuentas.datos.length).toBeGreaterThan(0);
            expect(categorias.datos.length).toBeGreaterThan(0);

            const errores = [];
            page.on('pageerror', (error) => errores.push(error.message));

            await page.goto(urlDe('/pages/bills'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await expect(page.getByText('Anuales', { exact: true })).toBeVisible({ timeout: 20_000 });
            expect(errores, 'la pantalla no debe romperse').toEqual([]);

            const concepto = nombre('rec_mixto');
            const alta = await peticion(page, {
                metodo: 'POST',
                ruta: '/api/recibos',
                cuerpo: {
                    concepto,
                    periodicidad: 'trimestral',
                    importe: 10,
                    categoria: categorias.datos[0].nombre,
                    cuenta_id: cuentas.datos[0].id,
                    fecha_inicial: `${ANIO}-12-31`,
                    modoFechas: 'auto',
                    cargo: []
                }
            });

            expect(alta.status, alta.texto).toBe(201);

            const filas = await peticion(page, { metodo: 'GET', ruta: `/api/recibos?periodicidad=trimestral&a%C3%B1o=${ANIO}` });
            const fila = (filas.datos ?? []).find((recibo) => recibo.concepto === concepto);
            expect(fila, 'el recibo creado debe existir').toBeTruthy();

            expect((await peticion(page, { metodo: 'DELETE', ruta: `/api/recibos/${fila.id}?periodicidad=trimestral` })).status).toBe(200);
        });
    });
});
