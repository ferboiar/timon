/**
 * Guardar sin cambios y normalización a minúsculas (U-21, F-45, F-44, DC-30, DC-31).
 * =================================================================================
 *
 * Deducciones:
 * - `ListBills.vue`: `guardarRecibo` compara `bill.value` con `billOriginal` y, desde F-45, solo da
 *   el guardado por «sin cambios» si `modoFechas` sigue en manual; `editBill` abre siempre en manual
 *   (F-04). El diálogo es `header="Detalle del recibo"`, con `#concepto` y los radios `#modo-manual`
 *   y `#modo-auto` («Generar fechas automáticamente»).
 * - `Savings.vue`: `saveSaving` compara `snapshotSaving(saving)` con `savingOriginal` y, sin cambios,
 *   avisa con «No se ha cambiado nada.» sin llamar al servicio (DC-30). El diálogo es
 *   `header="Detalle del ahorro"`, con `#concepto` y `#ahorrado`.
 * - `Advances.vue`: `editAdvance` copia el anticipo sin normalizar `descripcion` y la plantilla
 *   tolera `descripcion` `null` con `advance.descripcion?.length > 255` (F-79). `saveAdvance`
 *   conserva DC-30 («No se ha cambiado nada.») y `COALESCE(?, descripcion)` conserva `NULL` en BD
 *   cuando se edita otro campo (`#estado`). El diálogo es `header="Detalle del anticipo"`.
 * - `backend/src/db/db_utils.mjs` y `db_utilsSav.mjs`: `pushRecibo` y `pushSaving` guardan concepto
 *   con `trim().toLowerCase()` (F-44, DC-31). En Ahorros la pantalla capitaliza la inicial al mostrar
 *   (DC-31); Recibos la pinta tal cual llega.
 *
 * El spec crea sus datos `e2e_`: un recibo por API para F-45 y F-44 (se edita su concepto a
 * mayúsculas desde la pantalla) y un ahorro por la interfaz para DC-30 y F-44. La API debe devolver
 * el texto en minúsculas; la comparación con la pantalla no distingue mayúsculas, para no fijar el
 * comportamiento de capitalización que revisa U-29. Limpieza por API en `afterEach`.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';
import { abrirAhorros, abrirAnticipos, abrirFila, abrirRecibos, esperarListado, fila, filas, filtrar, recargarAhorros, recargarRecibos, tarjeta } from './helpers/ui.mjs';

/** Estado del test en curso, para la limpieza segura de `afterEach`. */
let estado = {};
const registro = crearRegistro();

/** Crea un recibo de prueba en modo automático (un solo cargo el 31 de diciembre). */
async function crearRecibo(page, { api, anio, concepto }) {
    const categorias = await listadoApi(page, api, '/api/categorias');
    const cuentas = await listadoApi(page, api, '/api/cuentas');

    if (categorias.length === 0) throw new Error('La base no tiene categorías con las que crear el recibo de prueba.');
    if (cuentas.length === 0) throw new Error('La base no tiene cuentas con las que crear el recibo de prueba.');

    const cuerpo = {
        concepto,
        periodicidad: 'anual',
        importe: 10,
        categoria: categorias[0].nombre,
        cuenta_id: cuentas[0].id,
        fecha_inicial: `${anio}-12-31`,
        modoFechas: 'auto',
        cargo: []
    };

    const respuesta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo });

    if (respuesta.status !== 201) {
        throw new Error(`POST /api/recibos respondió ${respuesta.status}: ${respuesta.texto}`);
    }
}

test.describe('Recibos: guardar sin cambios y normalización (U-21)', () => {
    test.beforeEach(async ({ paginaSesion: page }) => {
        estado = { api: null, anio: null, recibo: null, ahorro: null };

        const ubicacion = await abrirRecibos(page);

        estado.api = ubicacion.api;
        estado.anio = ubicacion.anio;
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en el guardado sin cambios o la normalización de Recibos (U-21)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('guardar sin tocar nada no envía la petición y pasar a automático sí lo hace (F-45)', async ({ paginaSesion: page }) => {
        estado.recibo = await nombre('e2e_f45_rec', LIMITES.recibos);
        registro.recibo(estado.recibo);
        expect(estado.recibo).toMatch(/^e2e_f45_rec_\d{8}_\d{6}$/);

        await crearRecibo(page, { ...estado, concepto: estado.recibo });
        await recargarRecibos(page);

        await filtrar(tarjeta(page, 'Anuales'), estado.recibo);

        const filaRecibo = filas(tarjeta(page, 'Anuales'), { conBorrado: true }).filter({ hasText: estado.recibo }).first();

        await expect(filaRecibo).toBeVisible();

        const peticiones = [];
        const observarGuardado = async (ruta) => {
            const peticion = ruta.request();

            if (peticion.method() === 'POST') peticiones.push(peticion.postDataJSON());

            await ruta.continue();
        };

        await page.route(/\/api\/recibos$/, observarGuardado);

        try {
            // DC-30: abrir y guardar sin tocar nada no envía nada
            const dialogo = await abrirFila(filaRecibo, { page, titulo: 'Detalle del recibo' });
            await dialogo.getByRole('button', { name: 'Guardar' }).click();
            await expect(page.getByText('No se ha cambiado nada.')).toBeVisible();
            await expect(dialogo).toBeHidden();

            expect(peticiones, 'guardar sin cambios no debe enviar la petición').toHaveLength(0);

            // F-45: pasar solo el modo de fechas a automático cuenta como cambio y sí se envía
            const dialogoAuto = await abrirFila(filaRecibo, { page, titulo: 'Detalle del recibo' });
            await dialogoAuto.getByLabel('Generar fechas automáticamente').click();

            const guardado = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/recibos$/.test(r.url()));

            await dialogoAuto.getByRole('button', { name: 'Guardar' }).click();

            expect((await guardado).status()).toBe(201);
            expect(peticiones, 'pasar a automático debe enviar una petición').toHaveLength(1);
            expect(peticiones[0].modoFechas).toBe('auto');
        } finally {
            await page.unroute(/\/api\/recibos$/, observarGuardado);
        }
    });

    test('un concepto en mayúsculas se guarda en minúsculas (F-44)', async ({ paginaSesion: page }) => {
        estado.recibo = await nombre('e2e_f44_rec', LIMITES.recibos);
        registro.recibo(estado.recibo);
        expect(estado.recibo).toMatch(/^e2e_f44_rec_\d{8}_\d{6}$/);

        await crearRecibo(page, { ...estado, concepto: estado.recibo });
        await recargarRecibos(page);

        const tarjetaAnual = tarjeta(page, 'Anuales');

        await filtrar(tarjetaAnual, estado.recibo);

        const filaRecibo = filas(tarjetaAnual, { conBorrado: true }).filter({ hasText: estado.recibo }).first();

        await expect(filaRecibo).toBeVisible();

        // Se edita el concepto en mayúsculas desde la pantalla
        const dialogo = await abrirFila(filaRecibo, { page, titulo: 'Detalle del recibo' });

        const conceptoEnMayusculas = estado.recibo.toUpperCase();

        await dialogo.locator('#concepto').fill(conceptoEnMayusculas);

        const guardado = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/recibos$/.test(r.url()));

        await dialogo.getByRole('button', { name: 'Guardar' }).click();

        expect((await guardado).status()).toBe(201);
        await expect(dialogo).toBeHidden();

        // La API devuelve el texto exactamente en minúsculas
        const consulta = new URLSearchParams({ periodicidad: 'anual', año: String(estado.anio) });
        const filasApi = await listadoApi(page, estado.api, `/api/recibos?${consulta}`);
        const guardada = filasApi.find((filaApi) => String(filaApi.concepto).toLowerCase() === estado.recibo);

        expect(guardada, 'el recibo normalizado debe aparecer en la API').toBeTruthy();
        expect(guardada.concepto).toBe(estado.recibo);

        // La pantalla puede capitalizar (U-29 pendiente): se compara sin distinguir mayúsculas
        await recargarRecibos(page);
        await filtrar(tarjeta(page, 'Anuales'), estado.recibo);

        const filaGuardada = filas(tarjeta(page, 'Anuales'), { conBorrado: true })
            .filter({ hasText: new RegExp(estado.recibo, 'i') })
            .first();

        await expect(filaGuardada).toBeVisible();

        const textoPantalla = (await filaGuardada.locator('td').first().innerText()).trim().toLowerCase();

        expect(textoPantalla).toContain(estado.recibo);
    });
});

test.describe('Ahorros: guardar sin cambios y normalización (U-21)', () => {
    test.beforeEach(async ({ paginaSesion: page }) => {
        estado = { api: null, anio: null, recibo: null, ahorro: null };
        estado.api = await abrirAhorros(page);
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en el guardado sin cambios o la normalización de Ahorros (U-21)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('guardar sin tocar nada no envía la petición (DC-30)', async ({ paginaSesion: page }) => {
        estado.ahorro = await nombre('e2e_dc30_aho', LIMITES.ahorros);
        registro.ahorro(estado.ahorro);
        expect(estado.ahorro).toMatch(/^e2e_dc30_aho_\d{8}_\d{6}$/);

        const alta = await peticionApi(page, estado.api, { metodo: 'POST', ruta: '/api/ahorros', cuerpo: { concepto: estado.ahorro, descripcion: '', ahorrado: 10, activo: 1 } });

        expect(alta.status).toBe(201);

        await recargarAhorros(page);

        const filaAhorro = fila(page, estado.ahorro);

        await expect(filaAhorro).toBeVisible();

        const peticiones = [];
        const observarGuardado = async (ruta) => {
            const peticion = ruta.request();

            if (peticion.method() === 'POST') peticiones.push(peticion.postDataJSON());

            await ruta.continue();
        };

        await page.route(/\/api\/ahorros$/, observarGuardado);

        try {
            const dialogo = await abrirFila(filaAhorro, { page, titulo: 'Detalle del ahorro' });
            await dialogo.getByRole('button', { name: 'Guardar' }).click();
            await expect(page.getByText('No se ha cambiado nada.')).toBeVisible();
            await expect(dialogo).toBeHidden();

            expect(peticiones, 'guardar sin cambios no debe enviar la petición').toHaveLength(0);
        } finally {
            await page.unroute(/\/api\/ahorros$/, observarGuardado);
        }
    });

    test('un concepto en mayúsculas se guarda en minúsculas (F-44)', async ({ paginaSesion: page }) => {
        estado.ahorro = await nombre('e2e_f44_aho', LIMITES.ahorros);
        registro.ahorro(estado.ahorro);
        expect(estado.ahorro).toMatch(/^e2e_f44_aho_\d{8}_\d{6}$/);

        await page.getByRole('button', { name: 'Nuevo' }).click();

        const dialogo = page.getByRole('dialog', { name: 'Detalle del ahorro' });

        await expect(dialogo).toBeVisible();

        const conceptoEnMayusculas = estado.ahorro.toUpperCase();

        await dialogo.locator('#concepto').fill(conceptoEnMayusculas);

        const guardado = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/ahorros$/.test(r.url()));

        await dialogo.getByRole('button', { name: 'Guardar' }).click();

        expect((await guardado).status()).toBe(201);
        await expect(dialogo).toBeHidden();

        // La API devuelve el concepto exactamente en minúsculas
        const ahorros = await listadoApi(page, estado.api, '/api/ahorros');
        const guardadoApi = ahorros.find((ahorro) => String(ahorro.concepto).toLowerCase() === estado.ahorro);

        expect(guardadoApi, 'el ahorro normalizado debe aparecer en la API').toBeTruthy();
        expect(guardadoApi.concepto).toBe(estado.ahorro);

        // La pantalla capitaliza la inicial (DC-31, U-29): se compara sin distinguir mayúsculas
        await recargarAhorros(page);

        const filaAhorro = fila(page, estado.ahorro);

        await expect(filaAhorro).toBeVisible();

        const textoPantalla = (await filaAhorro.innerText()).trim().toLowerCase();

        expect(textoPantalla).toContain(estado.ahorro);
    });

    test('editar un ahorro con descripcion NULL abre el diálogo sin error y conserva NULL tras guardar (F-67)', async ({ paginaSesion: page }) => {
        estado.ahorro = await nombre('e2e_dc30_aho', LIMITES.ahorros);
        registro.ahorro(estado.ahorro);
        expect(estado.ahorro).toMatch(/^e2e_dc30_aho_\d{8}_\d{6}$/);

        const alta = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/ahorros',
            cuerpo: { concepto: estado.ahorro, ahorrado: 10, activo: 1 }
        });

        expect(alta.status).toBe(201);

        const iniciales = await listadoApi(page, estado.api, '/api/ahorros');
        const creado = iniciales.find((a) => String(a.concepto).toLowerCase() === estado.ahorro);

        expect(creado).toBeTruthy();
        expect(creado.descripcion).toBeNull();

        await recargarAhorros(page);

        const filaAhorro = fila(page, estado.ahorro);

        await expect(filaAhorro).toBeVisible();

        const erroresPagina = [];
        const enError = (err) => erroresPagina.push(err.message);

        page.on('pageerror', enError);

        try {
            const dialogo = await abrirFila(filaAhorro, { page, titulo: 'Detalle del ahorro' });

            expect(erroresPagina, 'no debe haber TypeError al abrir el diálogo').toEqual([]);
            await expect(dialogo).toBeVisible();
            await expect(dialogo.locator('#descripcion')).toHaveValue('');

            // DC-30: guardar sin cambios no envía petición
            await dialogo.getByRole('button', { name: 'Guardar' }).click();
            await expect(page.getByText('No se ha cambiado nada.')).toBeVisible();
            await expect(dialogo).toBeHidden();

            // Editar otro campo (activo) debe guardar 201 y conservar descripcion NULL en BD
            const dialogoEditar = await abrirFila(filaAhorro, { page, titulo: 'Detalle del ahorro' });

            await dialogoEditar.locator('#activo').click();

            const guardado = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/ahorros$/.test(r.url()));

            await dialogoEditar.getByRole('button', { name: 'Guardar' }).click();
            expect((await guardado).status()).toBe(201);
            await expect(dialogoEditar).toBeHidden();
            expect(erroresPagina).toEqual([]);

            const actualizados = await listadoApi(page, estado.api, '/api/ahorros');
            const actualizado = actualizados.find((a) => a.id === creado.id);

            expect(actualizado).toBeTruthy();
            expect(actualizado.descripcion).toBeNull();
            expect(actualizado.activo).toBe(0);
        } finally {
            page.off('pageerror', enError);
        }
    });

    test('un concepto de más de 30 caracteres no se recorta: se avisa y no se puede guardar (U-30, U-31)', async ({ paginaSesion: page }) => {
        await page.getByRole('button', { name: 'Nuevo' }).click();

        const dialogo = page.getByRole('dialog', { name: 'Detalle del ahorro' });

        await expect(dialogo).toBeVisible();

        const concepto = dialogo.locator('#concepto');

        await concepto.click();
        await concepto.pressSequentially('a'.repeat(31));
        await expect(concepto).toHaveValue('a'.repeat(31));
        await expect(dialogo.getByText('El concepto no puede superar los 30 caracteres.')).toBeVisible();
        await expect(dialogo.getByRole('button', { name: 'Guardar' })).toBeDisabled();

        await dialogo.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dialogo).toBeHidden();
    });

    test('el campo ahorro sugerido exige mínimo 0 y no envía valores negativos (U-30, D-U30)', async ({ paginaSesion: page }) => {
        estado.ahorro = await nombre('e2e_dc30_aho', LIMITES.ahorros);
        registro.ahorro(estado.ahorro);
        expect(estado.ahorro).toMatch(/^e2e_dc30_aho_\d{8}_\d{6}$/);

        await page.getByRole('button', { name: 'Nuevo' }).click();

        const dialogo = page.getByRole('dialog', { name: 'Detalle del ahorro' });

        await expect(dialogo).toBeVisible();

        const importe = dialogo.locator('#importe_periodico');
        const guardar = dialogo.getByRole('button', { name: 'Guardar' });

        await dialogo.locator('#concepto').fill(estado.ahorro);
        await importe.click();
        await importe.press('Control+A');
        await importe.press('Backspace');
        await importe.pressSequentially('-25');
        await importe.press('Tab');

        // D-U30: error visible al confirmar y Guardar deshabilitado sin descartar el signo menos en silencio
        await expect(importe).toHaveValue('-25');
        await expect(importe).toHaveAttribute('aria-invalid', 'true');
        await expect(dialogo.getByRole('alert')).toContainText('negativo');
        await expect(guardar).toBeDisabled();

        // Al corregir a un valor no negativo, el error desaparece en el acto y se puede guardar
        await importe.click();
        await importe.press('Control+A');
        await importe.press('Backspace');
        await importe.pressSequentially('25');

        await expect(dialogo.getByRole('alert')).toHaveCount(0);
        await expect(importe).not.toHaveAttribute('aria-invalid', 'true');
        await expect(guardar).toBeEnabled();

        const peticiones = [];
        const observarGuardado = async (ruta) => {
            const peticion = ruta.request();

            if (peticion.method() === 'POST') peticiones.push(peticion.postDataJSON());

            await ruta.continue();
        };

        await page.route(/\/api\/ahorros$/, observarGuardado);

        try {
            const guardado = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/ahorros$/.test(r.url()));

            await guardar.click();

            expect((await guardado).status()).toBe(201);
            await expect(dialogo).toBeHidden();
            expect(peticiones).toHaveLength(1);
            expect(peticiones[0].importe_periodico).toBeGreaterThanOrEqual(0);
        } finally {
            await page.unroute(/\/api\/ahorros$/, observarGuardado);
        }

        const ahorros = await listadoApi(page, estado.api, '/api/ahorros');
        const guardadoApi = ahorros.find((a) => String(a.concepto).toLowerCase() === estado.ahorro);

        expect(guardadoApi).toBeTruthy();
        expect(Number(guardadoApi.importe_periodico)).toBeGreaterThanOrEqual(0);
    });

    test('teclear un importe negativo en ahorro sugerido muestra error visible y conserva el texto (D-U30)', async ({ paginaSesion: page }) => {
        await page.getByRole('button', { name: 'Nuevo' }).click();

        const dialogo = page.getByRole('dialog', { name: 'Detalle del ahorro' });

        await expect(dialogo).toBeVisible();

        const importe = dialogo.locator('#importe_periodico');

        await importe.click();
        await importe.press('Control+A');
        await importe.press('Backspace');
        await importe.pressSequentially('-25');
        await importe.press('Tab');

        await expect(importe).toHaveValue('-25');
        await expect(dialogo.getByRole('alert')).toContainText('negativo');

        await dialogo.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dialogo).toBeHidden();
    });

    /** Siembra un ahorro, abre su diálogo de movimiento nuevo y lo rellena con 5 €. */
    async function abrirMovimientoNuevo(page) {
        estado.ahorro = await nombre('e2e_dc30_aho', LIMITES.ahorros);
        registro.ahorro(estado.ahorro);
        expect((await peticionApi(page, estado.api, { metodo: 'POST', ruta: '/api/ahorros', cuerpo: { concepto: estado.ahorro, ahorrado: 10 } })).status).toBe(201);
        const { id } = (await listadoApi(page, estado.api, '/api/ahorros')).find((ahorro) => ahorro.concepto === estado.ahorro);
        await recargarAhorros(page);
        await fila(page, estado.ahorro).locator('button:has(.pi-plus)').click();

        const dialogo = page.getByRole('dialog', { name: 'Detalle del movimiento' });

        await dialogo.locator('#importe').fill('5');
        await dialogo.locator('#fecha input').fill('15/06/2026');
        await dialogo.locator('#fecha input').press('Tab');

        const guardar = dialogo.getByRole('button', { name: 'Guardar' });

        await expect(guardar).toBeEnabled();
        return { id, dialogo, guardar };
    }

    /** Intercepta el guardado de movimientos: cuenta las peticiones y deja que `responder` decida cada una. */
    async function contarMovimientos(page, responder) {
        const peticiones = [];

        await page.route(/\/api\/ahorros\/movimientos$/, async (route) => {
            if (route.request().method() !== 'POST') return route.continue();
            peticiones.push(route.request().postDataJSON());
            return responder(route, peticiones.length);
        });
        return peticiones;
    }

    const lento = async (route) => {
        await new Promise((resolver) => setTimeout(resolver, 600));
        await route.continue();
    };

    async function quedaUnMovimiento(page, id) {
        const movimientos = await listadoApi(page, estado.api, `/api/ahorros/${id}/movimientos`);

        expect(movimientos.map((m) => Number(m.importe))).toEqual([5]);
        expect(Number((await listadoApi(page, estado.api, '/api/ahorros')).find((ahorro) => ahorro.id === id).ahorrado)).toBe(15);
    }

    test('un doble clic en Guardar da de alta un solo movimiento (F-104)', async ({ paginaSesion: page }) => {
        const { id, dialogo, guardar } = await abrirMovimientoNuevo(page);
        const peticiones = await contarMovimientos(page, lento);

        await guardar.dblclick();
        await expect(guardar, 'mientras guarda no admite otro envío').toBeDisabled();
        await expect(dialogo).toBeHidden();
        expect(peticiones).toHaveLength(1);
        await quedaUnMovimiento(page, id);
    });

    test('mantener pulsado Enter en Guardar da de alta un solo movimiento, y en el importe no envía nada (F-104)', async ({ paginaSesion: page }) => {
        const { id, dialogo, guardar } = await abrirMovimientoNuevo(page);
        const peticiones = await contarMovimientos(page, (route) => route.continue());

        await dialogo.locator('#importe').press('Enter');
        expect(peticiones).toHaveLength(0);

        await guardar.focus();
        // Cada «down» sin «up» repite la tecla. Al cerrarse, el foco vuelve a «+» y puede reabrir el diálogo, vacío
        for (let i = 0; i < 40; i += 1) {
            await page.keyboard.down('Enter');
            await page.waitForTimeout(20);
        }
        await page.keyboard.up('Enter');
        await expect(page.getByText('Movimiento guardado!').first()).toBeVisible();
        expect(peticiones).toHaveLength(1);
        await quedaUnMovimiento(page, id);
    });

    test('si el guardado del movimiento falla, Guardar se reactiva y el reintento lo da de alta (F-104)', async ({ paginaSesion: page }) => {
        const { id, dialogo, guardar } = await abrirMovimientoNuevo(page);
        const peticiones = await contarMovimientos(page, (route, numero) => (numero === 1 ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Fallo simulado.' }) }) : route.continue()));

        await guardar.click();
        await expect(page.getByText('Fallo simulado.')).toBeVisible();
        await expect(dialogo).toBeVisible();
        await expect(guardar).toBeEnabled();
        await guardar.click();
        await expect(dialogo).toBeHidden();
        expect(peticiones).toHaveLength(2);
        await quedaUnMovimiento(page, id);
    });
});

test.describe('Anticipos: edición con descripcion NULL (F-79)', () => {
    test.beforeEach(async ({ paginaSesion: page }) => {
        estado = { api: null, anio: null, recibo: null, ahorro: null, anticipo: null };
        estado.api = await abrirAnticipos(page);
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en la edición de Anticipos con descripcion NULL (F-79)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('editar un anticipo con descripcion NULL abre el diálogo sin error, respeta DC-30 y conserva NULL tras guardar (F-79)', async ({ paginaSesion: page }) => {
        estado.anticipo = await nombre('e2e_f16_ant', LIMITES.anticipos);
        registro.anticipo(estado.anticipo);
        expect(estado.anticipo).toMatch(/^e2e_f16_ant_\d{8}_\d{6}$/);

        const cuentas = await listadoApi(page, estado.api, '/api/cuentas');

        if (cuentas.length === 0) throw new Error('La base no tiene cuentas con las que crear el anticipo de prueba.');

        const alta = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/anticipos',
            cuerpo: {
                concepto: estado.anticipo,
                importe_original: 100,
                pago_sugerido: 0,
                fecha_inicio: '2027-01-31',
                fecha_fin_prevista: null,
                estado: 'activo',
                cuenta_origen_id: cuentas[0].id,
                periodicidad: null
            }
        });

        expect(alta.status).toBe(201);

        const iniciales = await listadoApi(page, estado.api, '/api/anticipos');
        const creado = iniciales.find((a) => String(a.concepto).toLowerCase() === estado.anticipo);

        expect(creado).toBeTruthy();
        expect(creado.descripcion).toBeNull();

        await esperarListado(page, { recargar: true, patron: /\/api\/anticipos$/ });

        const filaAnticipo = fila(page, estado.anticipo);

        await expect(filaAnticipo).toBeVisible();

        const erroresPagina = [];
        const enError = (err) => erroresPagina.push(err.message);
        const peticiones = [];
        const observarGuardado = async (ruta) => {
            const peticion = ruta.request();

            if (peticion.method() === 'POST') peticiones.push(peticion.postDataJSON());

            await ruta.continue();
        };

        page.on('pageerror', enError);
        await page.route(/\/api\/anticipos$/, observarGuardado);

        try {
            const dialogo = await abrirFila(filaAnticipo, { page, titulo: 'Detalle del anticipo' });

            expect(erroresPagina, 'no debe haber TypeError al abrir el diálogo').toEqual([]);
            await expect(dialogo).toBeVisible();
            await expect(dialogo.locator('#descripcion')).toHaveValue('');

            // DC-30: guardar sin cambios no envía petición
            await dialogo.getByRole('button', { name: 'Guardar' }).click();
            await expect(page.getByText('No se ha cambiado nada.')).toBeVisible();
            await expect(dialogo).toBeHidden();
            expect(peticiones, 'guardar sin cambios no debe enviar petición').toHaveLength(0);

            // Editar otro campo (#estado) debe guardar 201 y conservar descripcion NULL en BD
            const dialogoEditar = await abrirFila(filaAnticipo, { page, titulo: 'Detalle del anticipo' });

            await dialogoEditar.locator('#estado').click();
            await page.getByRole('option', { name: 'Pausado' }).click();

            const guardado = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/anticipos$/.test(r.url()));

            await dialogoEditar.getByRole('button', { name: 'Guardar' }).click();
            expect((await guardado).status()).toBe(201);
            await expect(dialogoEditar).toBeHidden();
            expect(erroresPagina).toEqual([]);
            expect(peticiones).toHaveLength(1);
            expect(peticiones[0].descripcion).toBeNull();

            const actualizados = await listadoApi(page, estado.api, '/api/anticipos');
            const actualizado = actualizados.find((a) => a.id === creado.id);

            expect(actualizado).toBeTruthy();
            expect(actualizado.descripcion).toBeNull();
            expect(actualizado.estado).toBe('pausado');
        } finally {
            await page.unroute(/\/api\/anticipos$/, observarGuardado);
            page.off('pageerror', enError);
        }
    });
});
