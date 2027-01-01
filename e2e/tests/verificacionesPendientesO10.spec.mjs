/**
 * O-10: verificaciones pendientes en pantalla (F-16, U-13 y borrado con cargos pagados).
 * ======================================================================================
 *
 * Deducciones:
 * - `Savings.vue` y `Advances.vue`: desde F-16 `saveSaving` y `saveAdvance` preparan un payload
 *   nuevo con `fechaIsoDeCalendario` sin mutar el formulario, de modo que un rechazo del servidor
 *   deja el diálogo con sus fechas y el reintento vuelve a enviar el mismo valor.
 * - `ListBills.vue` y `backend/src/db/db_utils.mjs`: borrar un recibo con cargos pagados responde
 *   409 con «No se puede borrar un recibo con cargos pagados.» (DC-18, DC-21); la opción de sesión
 *   `permitirPagados` solo la acepta el servidor de un administrador.
 * - `ProfileSettings.vue` (Ajustes › Administrar recibos): «Vista previa de hoy» habilita «Generar
 *   ahora», que pide confirmación y ejecuta `POST /api/ajustes/recibos/generar-anio` con
 *   `simular: false` (U-13, DC-36).
 *
 * El caso de U-13 escribe recibos del año siguiente en la base del servidor: antes de escribir nada
 * exige que la base en uso termine en `_test` (`exigirBaseDePrueba`, S-27/S-29), leída de
 * `GET /api/db-config` y de `#db-database`; sobre otra base se omite con el motivo a la vista y, si
 * la API no devuelve la base, falla. Su recibo de un año anterior se prepara en la base de pruebas
 * (`helpers/ejercicioCerrado.mjs`, DC-119): sin `E2E_DB_CONFIG` se omite. El resto no modifica
 * datos ajenos y limpia sus datos `e2e_` en `afterEach`.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';
import { SIN_CONEXION, pasarAlAnioAnterior } from './helpers/ejercicioCerrado.mjs';
import { abrirAjustes, exigirBaseDePrueba, urlDe } from './helpers/timon.mjs';
import { abrirAhorros, abrirAnticipos, abrirFila, abrirRecibos, dialogoConfirmar, fila, filas, filtrar, tarjeta } from './helpers/ui.mjs';

/** Estado del test en curso, para la limpieza segura de `afterEach`. */
let estado = {};
const registro = crearRegistro();

/** Datos mínimos para crear un recibo: primera categoría y primera cuenta. */
async function catalogos(page, api) {
    const categorias = await listadoApi(page, api, '/api/categorias');
    const cuentas = await listadoApi(page, api, '/api/cuentas');

    if (categorias.length === 0) throw new Error('La base no tiene categorías con las que crear el recibo de prueba.');
    if (cuentas.length === 0) throw new Error('La base no tiene cuentas con las que crear el recibo de prueba.');

    return { categoria: categorias[0].nombre, cuenta_id: cuentas[0].id };
}

/** Ids de un recibo por concepto y año. */
async function idsDelRecibo(page, { api, anio, concepto, periodicidad = 'anual' }) {
    const consulta = new URLSearchParams({ periodicidad, año: String(anio) });
    const filasApi = await listadoApi(page, api, `/api/recibos?${consulta}`);

    return [...new Set(filasApi.filter((filaApi) => filaApi.concepto === concepto).map((filaApi) => filaApi.id))];
}

/** Crea un recibo mensual con un cargo pagado de enero y otro pendiente de febrero. */
async function crearReciboMensualConPagado(page, { api, anio, concepto }) {
    const { categoria, cuenta_id } = await catalogos(page, api);
    const cuerpo = {
        concepto,
        periodicidad: 'mensual',
        importe: 10,
        categoria,
        cuenta_id,
        fecha_inicial: `${anio}-01-15`,
        modoFechas: 'manual',
        cargo: [
            { fecha: `${anio}-01-15`, estado: 'cargado', comentario: '', activo: 1, importe: 10 },
            { fecha: `${anio}-02-15`, estado: 'pendiente', comentario: '', activo: 1 }
        ]
    };

    const respuesta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo });

    if (respuesta.status !== 201) {
        throw new Error(`POST /api/recibos (mensual) respondió ${respuesta.status}: ${respuesta.texto}`);
    }
}

/** Crea un recibo anual con un cargo en el estado indicado (manual). */
async function crearReciboAnual(page, { api, anio, concepto, estadoCargo = 'pendiente' }) {
    const { categoria, cuenta_id } = await catalogos(page, api);
    const fecha = `${anio}-12-31`;
    const cuerpo = {
        concepto,
        periodicidad: 'anual',
        importe: 10,
        categoria,
        cuenta_id,
        fecha_inicial: fecha,
        modoFechas: 'manual',
        cargo: [{ fecha, estado: estadoCargo, comentario: '', activo: 1, importe: 10 }]
    };

    const respuesta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo });

    if (respuesta.status !== 201) {
        throw new Error(`POST /api/recibos respondió ${respuesta.status}: ${respuesta.texto}`);
    }
}

/** Crea un ahorro con fecha objetivo, para probar el reintento sin mutar el formulario. */
async function crearAhorro(page, { api, concepto }) {
    const respuesta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/ahorros', cuerpo: { concepto, descripcion: '', ahorrado: 10, fecha_objetivo: '2027-01-31', activo: 1 } });

    if (respuesta.status !== 201) {
        throw new Error(`POST /api/ahorros respondió ${respuesta.status}: ${respuesta.texto}`);
    }
}

/** Crea un anticipo con fechas, sin plan de pagos, para probar el reintento sin mutar el formulario. */
async function crearAnticipo(page, { api, concepto }) {
    const cuentas = await listadoApi(page, api, '/api/cuentas');

    if (cuentas.length === 0) throw new Error('La base no tiene cuentas con las que crear el anticipo de prueba.');

    const cuerpo = {
        concepto,
        importe_original: 100,
        pago_sugerido: 0,
        fecha_inicio: '2027-01-31',
        fecha_fin_prevista: '2027-12-31',
        descripcion: '',
        estado: 'activo',
        cuenta_origen_id: cuentas[0].id,
        periodicidad: null
    };

    const respuesta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/anticipos', cuerpo });

    if (respuesta.status !== 201) {
        throw new Error(`POST /api/anticipos respondió ${respuesta.status}: ${respuesta.texto}`);
    }
}

test.describe('O-10 / F-16: el reintento tras un rechazo conserva el formulario', () => {
    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en el reintento tras un rechazo del servidor (O-10)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('Ahorros: el 500 no muta la fecha objetivo y el segundo guardado la envía igual', async ({ paginaSesion: page }) => {
        estado = { api: null, anio: null, recibo: null, ahorro: null, anticipo: null };
        estado.api = await abrirAhorros(page);
        estado.ahorro = await nombre('e2e_f16_aho', LIMITES.ahorros);
        registro.ahorro(estado.ahorro);

        await crearAhorro(page, { api: estado.api, concepto: estado.ahorro });

        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('button', { name: 'Nuevo' })).toBeVisible();

        const filaAhorro = fila(page, estado.ahorro);

        await expect(filaAhorro).toBeVisible();
        const dialogo = await abrirFila(filaAhorro, { page, titulo: 'Detalle del ahorro' });
        await dialogo.locator('#descripcion').fill('reintento O-10');

        let intentos = 0;
        const cuerpos = [];
        const observarGuardado = async (ruta) => {
            const peticion = ruta.request();

            if (peticion.method() !== 'POST') return ruta.continue();

            intentos += 1;
            cuerpos.push(peticion.postDataJSON());

            if (intentos === 1) {
                return ruta.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Fallo simulado del servidor' }) });
            }

            return ruta.continue();
        };

        await page.route(/\/api\/ahorros$/, observarGuardado);

        try {
            const rechazo = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/ahorros$/.test(r.url()));

            await dialogo.getByRole('button', { name: 'Guardar' }).click();

            expect((await rechazo).status()).toBe(500);
            await expect(page.getByText(/Fallo simulado del servidor/)).toBeVisible();
            await expect(dialogo).toBeVisible();

            // F-16: el formulario no se mutó; la fecha sigue en el control
            await expect(dialogo.locator('#fecha_objetivo input')).toHaveValue('31/01/2027');

            const exito = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/ahorros$/.test(r.url()));

            await dialogo.getByRole('button', { name: 'Guardar' }).click();

            expect((await exito).status()).toBe(201);
            await expect(dialogo).toBeHidden();

            expect(cuerpos).toHaveLength(2);
            expect(cuerpos[1].fecha_objetivo).toBe('2027-01-31');
            expect(cuerpos[1].descripcion).toBe('reintento O-10');
        } finally {
            await page.unroute(/\/api\/ahorros$/, observarGuardado);
        }
    });

    test('Anticipos: el 500 no muta la fecha de inicio y el segundo guardado la envía igual', async ({ paginaSesion: page }) => {
        estado = { api: null, anio: null, recibo: null, ahorro: null, anticipo: null };
        estado.api = await abrirAnticipos(page);
        estado.anticipo = await nombre('e2e_f16_ant', LIMITES.anticipos);
        registro.anticipo(estado.anticipo);

        await crearAnticipo(page, { api: estado.api, concepto: estado.anticipo });

        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('button', { name: 'Nuevo' })).toBeVisible();

        const filaAnticipo = fila(page, estado.anticipo);

        await expect(filaAnticipo).toBeVisible();
        const dialogo = await abrirFila(filaAnticipo, { page, titulo: 'Detalle del anticipo' });
        await dialogo.locator('#descripcion').fill('reintento O-10');

        let intentos = 0;
        const cuerpos = [];
        const observarGuardado = async (ruta) => {
            const peticion = ruta.request();

            if (peticion.method() !== 'POST') return ruta.continue();

            intentos += 1;
            cuerpos.push(peticion.postDataJSON());

            if (intentos === 1) {
                return ruta.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Fallo simulado del servidor' }) });
            }

            return ruta.continue();
        };

        await page.route(/\/api\/anticipos$/, observarGuardado);

        try {
            const rechazo = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/anticipos$/.test(r.url()));

            await dialogo.getByRole('button', { name: 'Guardar' }).click();

            expect((await rechazo).status()).toBe(500);
            await expect(page.getByText(/Fallo simulado del servidor/)).toBeVisible();
            await expect(dialogo).toBeVisible();

            // F-16: el formulario no se mutó; las fechas siguen en sus controles
            await expect(dialogo.locator('#fecha_inicio input')).toHaveValue('31/01/2027');

            const exito = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/anticipos$/.test(r.url()));

            await dialogo.getByRole('button', { name: 'Guardar' }).click();

            expect((await exito).status()).toBe(201);
            await expect(dialogo).toBeHidden();

            expect(cuerpos).toHaveLength(2);
            expect(cuerpos[1].fecha_inicio).toBe('2027-01-31');
            expect(cuerpos[1].descripcion).toBe('reintento O-10');
        } finally {
            await page.unroute(/\/api\/anticipos$/, observarGuardado);
        }
    });
});

test.describe('O-10: borrado de un recibo con cargos pagados en pantalla', () => {
    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en el borrado de un recibo con cargos pagados (O-10)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('el 409 del servidor se muestra y el recibo no se borra', async ({ paginaSesion: page }) => {
        const ubicacion = await abrirRecibos(page);
        const concepto = await nombre('e2e_pag_rec', LIMITES.recibos);

        registro.recibo(concepto);
        estado = { api: ubicacion.api, anio: ubicacion.anio, recibo: concepto, ahorro: null, anticipo: null, periodicidad: 'mensual' };

        // Recibo mensual agrupado: su fila no lleva fecha, así que el borrado comprueba el recibo completo
        await crearReciboMensualConPagado(page, { ...estado, concepto: estado.recibo });

        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('button', { name: 'Nuevo' })).toBeVisible();

        const tarjetaMensual = tarjeta(page, 'Mensuales');

        await filtrar(tarjetaMensual, estado.recibo);

        const filaRecibo = filas(tarjetaMensual, { conBorrado: true }).filter({ hasText: estado.recibo }).first();

        await expect(filaRecibo).toBeVisible();
        await filaRecibo.locator('button:has(.pi-trash)').first().click();

        const dialogo = dialogoConfirmar(page, estado.recibo);

        await expect(dialogo).toBeVisible();

        const borrado = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().includes('/api/recibos/'));

        await dialogo.getByRole('button', { name: 'Sí' }).click();

        expect((await borrado).status()).toBe(409);
        await expect(page.getByText(/Error al eliminar el recibo: No se puede borrar un recibo con cargos pagados\./)).toBeVisible();
        // Ante el error la pantalla no cierra el diálogo: se comprueba y se cancela
        await expect(dialogo).toBeVisible();
        await dialogo.getByRole('button', { name: 'No' }).click();
        await expect(dialogo).toBeHidden();
        await expect(filaRecibo).toBeVisible();

        expect(await idsDelRecibo(page, { ...estado, concepto: estado.recibo })).toHaveLength(1);
    });
});

test.describe('O-10 / U-13: ejecución real desde Ajustes', () => {
    test('la vista previa de hoy habilita Generar ahora y la ejecución responde 200', async ({ paginaSesion: page }) => {
        test.skip(!process.env.E2E_DB_CONFIG, SIN_CONEXION);
        const ubicacion = await abrirRecibos(page);
        const concepto = await nombre('e2e_gen_rec', LIMITES.recibos);

        registro.recibo(concepto);
        estado = { api: ubicacion.api, anio: ubicacion.anio, recibo: concepto, ahorro: null, anticipo: null };

        // S-29: la guarda va antes de escribir nada y lee la base de la API y de #db-database
        await abrirAjustes(page, 'Base de Datos');
        await exigirBaseDePrueba(page);

        // Un recibo del año anterior, sin el de este, garantiza un candidato para la vista previa de hoy
        await crearReciboAnual(page, { ...estado, concepto: estado.recibo });
        const [id] = await idsDelRecibo(page, { ...estado, concepto: estado.recibo });
        await pasarAlAnioAnterior(id);

        try {
            await page.goto(urlDe('/settings'), { waitUntil: 'domcontentloaded' });
            await page.getByRole('tab', { name: 'Administrar recibos' }).click();
            await page.getByRole('button', { name: 'Vista previa de hoy' }).click();

            const generar = page.getByRole('button', { name: 'Generar ahora' });

            await expect(generar).toBeEnabled();
            await generar.click();

            const dialogo = dialogoConfirmar(page, 'vista previa');

            await expect(dialogo).toBeVisible();

            const ejecucion = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/ajustes\/recibos\/generar-anio$/.test(r.url()), { timeout: 60_000 });

            await dialogo.getByRole('button', { name: 'Sí' }).click();

            const respuesta = await ejecucion;

            expect(respuesta.status()).toBe(200);
            await expect(page.getByText(/Recibos generados|Sin altas/)).toBeVisible();

            // O-58: se copian todos los pendientes, no solo el de esta prueba. Se retiran las copias de otros recibos e2e_
            for (const { nuevo_id, concepto: copiado } of (await respuesta.json()).filas) {
                if (copiado.startsWith('e2e_')) registro.recibo(nuevo_id);
            }
        } finally {
            await registro.limpiar(clienteDePagina(page, estado.api));
        }
    });
});
