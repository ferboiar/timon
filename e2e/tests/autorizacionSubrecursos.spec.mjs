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
 * - La interfaz no oculta los botones de editar un pago (`Advances.vue`) ni un movimiento
 *   (`Savings.vue`) ajenos: el intento de guardar llega al servidor (403) y la pantalla
 *   muestra el toast de error sin cambiar el importe ni el saldo (F5, DC-83).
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

const estado = { api: null, idsUsuarios: [], anticipos: [], ahorros: [] };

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

/** Primera cuenta compartida, necesaria para crear pagos. */
async function cuentaParaPago(page) {
    const cuentas = await peticion(page, { metodo: 'GET', ruta: '/api/cuentas' });
    expect(cuentas.status).toBe(200);
    expect(Array.isArray(cuentas.datos) && cuentas.datos.length > 0, 'la base necesita cuentas').toBe(true);

    return cuentas.datos[0].id;
}

/** Crea un anticipo sin plan automático y devuelve su id. */
async function crearAnticipo(page, concepto) {
    const cuentaId = await cuentaParaPago(page);
    const alta = await peticion(page, {
        metodo: 'POST',
        ruta: '/api/anticipos',
        cuerpo: { concepto, importe_original: 100, fecha_inicio: `${ANIO}-01-01`, cuenta_origen_id: cuentaId, estado: 'activo' }
    });

    expect(alta.status, `alta de ${concepto}: ${alta.texto}`).toBe(201);

    const lista = await peticion(page, { metodo: 'GET', ruta: '/api/anticipos' });
    expect(lista.status).toBe(200);

    const fila = (lista.datos ?? []).find((anticipo) => anticipo.concepto === concepto);
    expect(fila, `el anticipo ${concepto} debe existir`).toBeTruthy();
    estado.anticipos.push(fila.id);

    return fila.id;
}

/** Crea un pago pendiente y devuelve su fila. */
async function crearPago(page, anticipoId, importe) {
    const cuentaId = await cuentaParaPago(page);
    const alta = await peticion(page, {
        metodo: 'POST',
        ruta: '/api/anticipos/pagos',
        cuerpo: { anticipo_id: anticipoId, importe, fecha: `${ANIO}-06-30`, tipo: 'regular', estado: 'pendiente', cuenta_destino_id: cuentaId }
    });

    expect(alta.status, `alta del pago: ${alta.texto}`).toBe(201);

    const pagos = await peticion(page, { metodo: 'GET', ruta: `/api/anticipos/${anticipoId}/pagos` });
    expect(pagos.status).toBe(200);
    expect(pagos.datos.length, 'el pago debe existir').toBe(1);

    return pagos.datos[0];
}

/** Crea un ahorro y devuelve su id. */
async function crearAhorro(page, concepto) {
    const alta = await peticion(page, {
        metodo: 'POST',
        ruta: '/api/ahorros',
        cuerpo: {
            concepto,
            descripcion: null,
            ahorrado: 0,
            fecha_objetivo: null,
            periodicidad: null,
            importe_periodico: null,
            activo: 1
        }
    });

    expect(alta.status, `alta de ${concepto}: ${alta.texto}`).toBe(201);

    const lista = await peticion(page, { metodo: 'GET', ruta: '/api/ahorros' });
    expect(lista.status).toBe(200);

    const fila = (lista.datos ?? []).find((ahorro) => ahorro.concepto === concepto);
    expect(fila, `el ahorro ${concepto} debe existir`).toBeTruthy();
    estado.ahorros.push(fila.id);

    return fila.id;
}

/** Crea un movimiento y devuelve su fila. */
async function crearMovimiento(page, ahorroId, importe) {
    const alta = await peticion(page, {
        metodo: 'POST',
        ruta: '/api/ahorros/movimientos',
        cuerpo: { ahorro_id: ahorroId, importe, fecha: `${ANIO}-06-30`, tipo: 'regular', descripcion: 'e2e' }
    });

    expect(alta.status, `alta del movimiento: ${alta.texto}`).toBe(201);

    const movimientos = await peticion(page, { metodo: 'GET', ruta: `/api/ahorros/${ahorroId}/movimientos` });
    expect(movimientos.status).toBe(200);
    expect(movimientos.datos.length, 'el movimiento debe existir').toBe(1);

    return movimientos.datos[0];
}

/** Fila de la tabla principal que contiene el texto indicado. */
function filaPorTexto(page, texto) {
    return page.locator('table tbody tr').filter({ hasText: texto }).first();
}

/** Fila de expansión con la tabla de pagos o de movimientos del registro indicado. */
function expansionDe(page, texto) {
    return page.locator('tr.p-datatable-row-expansion').filter({ hasText: texto }).first();
}

/** Respuestas de la API a los POST de la ruta indicada que dispara la pantalla. */
function observarPost(page, ruta) {
    const respuestas = [];
    page.on('response', (respuesta) => {
        if (respuesta.request().method() === 'POST' && new URL(respuesta.url()).pathname === ruta) respuestas.push(respuesta);
    });

    return respuestas;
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
        if (estado.anticipos.length > 0) {
            await peticion(page, { metodo: 'DELETE', ruta: '/api/anticipos', cuerpo: { advances: estado.anticipos } }).catch(() => {});
        }

        if (estado.ahorros.length > 0) {
            await peticion(page, { metodo: 'DELETE', ruta: '/api/ahorros', cuerpo: { savings: estado.ahorros } }).catch(() => {});
        }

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

    test('un limited_user no guarda el pago ajeno: aviso y el importe no cambia (S-18)', async ({ paginaSesion: pageAdmin, sesiones }) => {
        const concepto = nombre('ant_ajeno');
        const anticipo = await crearAnticipo(pageAdmin, concepto);
        const pago = await crearPago(pageAdmin, anticipo, 10);

        const { pagina } = await sesiones.nueva('LIMITED');
        const respuestas = observarPost(pagina, '/api/anticipos/pagos');

        await pagina.goto(urlDe('/pages/advances'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect(pagina.getByRole('button', { name: 'Nuevo' })).toBeVisible({ timeout: 20_000 });

        const fila = filaPorTexto(pagina, concepto);
        await expect(fila).toBeVisible({ timeout: 20_000 });
        await fila.locator('button[aria-expanded]').click();

        const filaPago = expansionDe(pagina, concepto).locator('table tbody tr').first();
        await expect(filaPago).toContainText('10,00', { timeout: 20_000 });
        await filaPago.locator('button:has(.pi-pencil)').click();

        const dialogo = pagina.getByRole('dialog', { name: 'Detalle del pago' });
        await expect(dialogo).toBeVisible();
        await dialogo.getByRole('spinbutton').fill('999');
        // El InputNumber emite el modelo al perder el foco; con eso aparece además el aviso sobre
        // los botones, que desplaza Guardar: se espera a que el pie esté estable antes de pulsarlo.
        await dialogo.getByRole('spinbutton').blur();
        await expect(dialogo.getByText('¡Atención! Al modificar el importe del pago')).toBeVisible();
        await dialogo.getByRole('button', { name: 'Guardar' }).click();

        await expect.poll(() => respuestas.length, { timeout: 20_000 }).toBeGreaterThan(0);
        expect(respuestas[0].status(), 'la API debe rechazar la edición del pago ajeno').toBe(403);

        const aviso = pagina.locator('.p-toast-message').filter({ hasText: 'Error al guardar el pago' });
        await expect(aviso).toBeVisible({ timeout: 20_000 });

        await dialogo.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dialogo).toBeHidden();

        // En pantalla, tras recargar: el pago sigue con su importe
        await pagina.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect(pagina.getByRole('button', { name: 'Nuevo' })).toBeVisible({ timeout: 20_000 });
        const filaTras = filaPorTexto(pagina, concepto);
        await expect(filaTras).toBeVisible({ timeout: 20_000 });
        await filaTras.locator('button[aria-expanded]').click();
        await expect(expansionDe(pagina, concepto).locator('table tbody tr').first()).toContainText('10,00', { timeout: 20_000 });

        const pagos = await peticion(pageAdmin, { metodo: 'GET', ruta: `/api/anticipos/${anticipo}/pagos` });
        expect(pagos.status, pagos.texto).toBe(200);
        expect(Number(pagos.datos[0].importe), 'el pago ajeno no cambia').toBe(Number(pago.importe));
    });

    test('un limited_user no guarda un movimiento ajeno: aviso y el saldo no cambia (S-18)', async ({ paginaSesion: pageAdmin, sesiones }) => {
        const concepto = nombre('aho_ajeno');
        const ahorro = await crearAhorro(pageAdmin, concepto);
        const movimiento = await crearMovimiento(pageAdmin, ahorro, 10);

        const { pagina } = await sesiones.nueva('LIMITED');
        const respuestas = observarPost(pagina, '/api/ahorros/movimientos');

        await pagina.goto(urlDe('/pages/savings'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect(pagina.getByRole('button', { name: 'Nuevo' })).toBeVisible({ timeout: 20_000 });

        const fila = filaPorTexto(pagina, concepto);
        await expect(fila).toBeVisible({ timeout: 20_000 });
        await expect(fila, 'la columna Ahorrado muestra el saldo').toContainText('10,00');
        await fila.locator('button[aria-expanded]').click();

        const filaMovimiento = expansionDe(pagina, concepto).locator('table tbody tr').first();
        await expect(filaMovimiento).toContainText('10,00', { timeout: 20_000 });
        await filaMovimiento.locator('button:has(.pi-pencil)').click();

        const dialogo = pagina.getByRole('dialog', { name: 'Detalle del movimiento' });
        await expect(dialogo).toBeVisible();
        await dialogo.getByRole('spinbutton').fill('999');
        // El InputNumber emite el modelo al perder el foco.
        await dialogo.getByRole('spinbutton').blur();
        await dialogo.getByRole('button', { name: 'Guardar' }).click();

        await expect.poll(() => respuestas.length, { timeout: 20_000 }).toBeGreaterThan(0);
        expect(respuestas[0].status(), 'la API debe rechazar la edición del movimiento ajeno').toBe(403);

        // El resumen del toast es solo «Error»: se filtra por el detalle, que nombra el guardado
        const aviso = pagina.locator('.p-toast-message').filter({ hasText: 'Error al guardar el movimiento' });
        await expect(aviso).toBeVisible({ timeout: 20_000 });

        await dialogo.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dialogo).toBeHidden();

        await pagina.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect(pagina.getByRole('button', { name: 'Nuevo' })).toBeVisible({ timeout: 20_000 });
        const filaTras = filaPorTexto(pagina, concepto);
        await expect(filaTras).toBeVisible({ timeout: 20_000 });
        await expect(filaTras, 'el saldo no cambia en pantalla').toContainText('10,00');
        await filaTras.locator('button[aria-expanded]').click();
        await expect(expansionDe(pagina, concepto).locator('table tbody tr').first()).toContainText('10,00', { timeout: 20_000 });

        const lista = await peticion(pageAdmin, { metodo: 'GET', ruta: '/api/ahorros' });
        expect(lista.status, lista.texto).toBe(200);
        const filaAhorro = (lista.datos ?? []).find((filaApi) => filaApi.id === ahorro);
        expect(Number(filaAhorro?.ahorrado), 'el saldo no cambia').toBe(10);

        const movimientos = await peticion(pageAdmin, { metodo: 'GET', ruta: `/api/ahorros/${ahorro}/movimientos` });
        expect(movimientos.status, movimientos.texto).toBe(200);
        expect(Number(movimientos.datos[0].importe), 'el movimiento ajeno no cambia').toBe(Number(movimiento.importe));
    });
});
