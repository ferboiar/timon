/**
 * Recibos: selección de trimestrales y diálogo de borrado (U-15, F-30 y F-31).
 * ======================================================================
 *
 * Deducciones (código de `main` en `bd343a3`):
 * - `src/router/index.js`: `/pages/bills` carga `src/views/pages/ListBills.vue`.
 * - `ListBills.vue`: cuatro tarjetas (Anuales, Trimestrales, Bimestrales, Mensuales). El botón
 *   `pi-ellipsis-v` de cada tarjeta abre el menú con «Multiselección» (`toggleCardMenu` +
 *   `showSelector`); la columna de selección solo se pinta cuando `showSelectionColumn[...]`
 *   es true y ese estado no se conserva al recargar.
 * - La tabla de trimestrales enlaza `v-model:selection="selectedQuarterlyBills"` y la de
 *   bimestrales `v-model:selection="selectedBimonthlyBills"` (F-30). Marcar filas en las dos a
 *   la vez es lo que distingue la corrección del estado compartido anterior.
 * - El diálogo de borrado de una fila es `header="Confirmar"` con «¿Seguro que quieres borrar el
 *   recibo <b>{{ bill.concepto }}</b>?» y botones «No» y «Sí» (F-31).
 * - `src/service/BillService.js`: `deleteBill(id, fecha, periodicidad)` llama a
 *   `DELETE /api/recibos/:id`; la fila agrupada de trimestrales no lleva `fecha`, así que se
 *   borra el recibo completo.
 * - `backend/src/routes/recibos.mjs` y `db/db_utils.mjs`: el POST exige cuenta, categoría,
 *   importe, periodicidad y, en modo automático, `fecha_inicial`; el concepto admite 30
 *   caracteres y se guarda en minúsculas (DC-31).
 *
 * Datos: el spec crea un recibo `e2e_trimestral_AAAAMMDD_HHMMSS` (30 caracteres) y siempre un
 * `e2e_bimestral_AAAAMMDD_HHMMSS` (29 caracteres) de apoyo, para que la independencia de las
 * selecciones (F-30) se demuestre sin depender de que el año tenga bimestrales reales. Los dos se
 * crean desde la propia página con el token de la sesión y la red del navegador (la misma que usa
 * la aplicación), se borran por la interfaz en el flujo normal y, como red de seguridad, por API en
 * `afterEach`. No se toca ningún otro dato.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';
import { abrirFila, abrirRecibos, dialogoConfirmar, filas, filtrar, recargarRecibos, tarjeta } from './helpers/ui.mjs';

/** Formatos exactos de los datos que crea este spec. */
const PATRON_TRIMESTRAL = /^e2e_trimestral_\d{8}_\d{6}$/;
const PATRON_BIMESTRAL = /^e2e_bimestral_\d{8}_\d{6}$/;
const PATRON_RECHAZADO = /^e2e_rechazado_\d{8}_\d{6}$/;

/** Estado del test en curso, para la limpieza segura de `afterEach`. */
let estado = {};
const registro = crearRegistro();

/**
 * Fila del recibo en la tarjeta «Anuales», filtrando antes por el concepto.
 *
 * La tarjeta pagina de 8 en 8 y ordena por fecha, así que un recibo con fecha de diciembre puede
 * caer en la segunda página y no estar en el DOM. Se filtra siempre, porque cada recarga de la
 * página vuelve a dejar el buscador vacío.
 */
async function filaAnual(page, concepto) {
    await filtrar(tarjeta(page, 'Anuales'), concepto);

    return filas(tarjeta(page, 'Anuales'), { conBorrado: true }).filter({ hasText: concepto }).first();
}

/** Activa la columna de selección desde el menú de la tarjeta. */
async function activarMultiseleccion(page, titulo) {
    await tarjeta(page, titulo).locator('button:has(.pi-ellipsis-v)').first().click();

    const opcion = page.getByRole('menuitem', { name: 'Multiselección' });
    await expect(opcion).toBeVisible();
    await opcion.click();
}

/** Ids del recibo con ese concepto (el listado devuelve una fila por fecha de cargo). */
async function idsDelConcepto(page, { api, anio, concepto, periodicidad }) {
    const consulta = new URLSearchParams({ periodicidad, año: String(anio) });
    const { status, datos, texto } = await peticionApi(page, api, { metodo: 'GET', ruta: `/api/recibos?${consulta}` });

    if (status !== 200 || !Array.isArray(datos)) {
        throw new Error(`GET /api/recibos respondió ${status}: ${texto}`);
    }

    return [...new Set(datos.filter((fila) => fila.concepto === concepto).map((fila) => fila.id))];
}

/** Estados de los cargos del recibo con ese concepto (el listado devuelve una fila por fecha de cargo). */
async function estadosDelConcepto(page, { api, anio, concepto, periodicidad }) {
    const consulta = new URLSearchParams({ periodicidad, año: String(anio) });
    const { status, datos, texto } = await peticionApi(page, api, { metodo: 'GET', ruta: `/api/recibos?${consulta}` });

    if (status !== 200 || !Array.isArray(datos)) {
        throw new Error(`GET /api/recibos respondió ${status}: ${texto}`);
    }

    return datos.filter((fila) => fila.concepto === concepto).map((fila) => fila.estado);
}

/** Comprueba el icono de estado de una fila y su tooltip (DC-01). */
async function comprobarIconoEstado(page, fila, clase, texto) {
    const icono = fila.locator(`i.${clase}`);

    await expect(icono).toBeVisible({ timeout: 20_000 });

    await icono.hover();
    await expect(page.getByRole('tooltip').filter({ hasText: texto }).first()).toBeVisible({ timeout: 10_000 });
}

/** Crea un recibo de prueba con la periodicidad indicada y los primeros datos reales. */
async function crearRecibo(page, { api, anio, concepto, periodicidad }) {
    const categorias = await peticionApi(page, api, { metodo: 'GET', ruta: '/api/categorias' });
    const cuentas = await peticionApi(page, api, { metodo: 'GET', ruta: '/api/cuentas' });

    if (!Array.isArray(categorias.datos) || categorias.datos.length === 0) {
        throw new Error('La base no tiene categorías con las que crear el recibo de prueba.');
    }

    if (!Array.isArray(cuentas.datos) || cuentas.datos.length === 0) {
        throw new Error('La base no tiene cuentas con las que crear el recibo de prueba.');
    }

    const cuerpo = {
        concepto,
        periodicidad,
        importe: 10,
        categoria: categorias.datos[0].nombre,
        cuenta_id: cuentas.datos[0].id,
        // Un solo cargo futuro dentro del año en curso: no crea pendientes en meses pasados.
        fecha_inicial: `${anio}-12-31`,
        modoFechas: 'auto',
        cargo: []
    };

    const respuesta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo });

    if (respuesta.status !== 201) {
        throw new Error(`POST /api/recibos (${periodicidad}) respondió ${respuesta.status}: ${respuesta.texto}`);
    }

    const ids = await idsDelConcepto(page, { api, anio, concepto, periodicidad });

    if (ids.length === 0) {
        throw new Error(`El recibo «${concepto}» no aparece en el listado tras el alta`);
    }

    return ids[0];
}

test.describe('Recibos: selección de trimestrales y borrado (U-15)', () => {
    test.beforeEach(async ({ paginaSesion: page }) => {
        const trimestral = await nombre('e2e_trimestral', LIMITES.recibos);
        const rechazado = await nombre('e2e_rechazado', LIMITES.recibos);
        registro.recibo(trimestral);
        registro.recibo(rechazado);
        estado = {
            api: null,
            anio: null,
            trimestral,
            bimestral: null,
            rechazado
        };

        expect(estado.trimestral).toMatch(PATRON_TRIMESTRAL);
        expect(estado.rechazado).toMatch(PATRON_RECHAZADO);

        // El año y el origen de la API salen del propio listado de la pantalla.
        const { api, anio } = await abrirRecibos(page, { periodicidad: 'trimestral' });

        estado.api = api;
        estado.anio = anio;
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en la prueba de trimestrales (U-15)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('la selección de trimestrales es propia y el diálogo muestra y borra el concepto', async ({ paginaSesion: page }) => {
        // Alta del recibo trimestral objeto de la prueba
        await crearRecibo(page, { ...estado, concepto: estado.trimestral, periodicidad: 'trimestral' });
        await recargarRecibos(page, { periodicidad: 'trimestral' });

        const tablaTrimestral = tarjeta(page, 'Trimestrales');

        // La tarjeta pagina de 8 en 8: con el año lleno, el recibo nuevo cae en la segunda página.
        // Se filtra por su concepto antes de localizar la fila, como en el caso bimestral.
        await filtrar(tablaTrimestral, estado.trimestral);

        let filaTrimestral = filas(tablaTrimestral, { conBorrado: true }).filter({ hasText: estado.trimestral }).first();

        await expect(filaTrimestral).toBeVisible({ timeout: 20_000 });

        // F-30 se demuestra siempre con un recibo bimestral propio: no depende de que el año tenga
        // bimestrales reales. Se filtra por su concepto para que la paginación de la tarjeta no influya.
        estado.bimestral = await nombre('e2e_bimestral', LIMITES.recibos);
        registro.recibo(estado.bimestral);
        expect(estado.bimestral).toMatch(PATRON_BIMESTRAL);

        await crearRecibo(page, { ...estado, concepto: estado.bimestral, periodicidad: 'bimestral' });
        await recargarRecibos(page, { periodicidad: 'trimestral' });

        await filtrar(tablaTrimestral, estado.trimestral);
        filaTrimestral = filas(tablaTrimestral, { conBorrado: true }).filter({ hasText: estado.trimestral }).first();
        await expect(filaTrimestral).toBeVisible({ timeout: 20_000 });

        await activarMultiseleccion(page, 'Bimestrales');
        await filtrar(tarjeta(page, 'Bimestrales'), estado.bimestral);
        const filaBimestral = filas(tarjeta(page, 'Bimestrales'), { conBorrado: true }).filter({ hasText: estado.bimestral }).first();
        await expect(filaBimestral, 'el recibo bimestral de apoyo no aparece en su tarjeta').toBeVisible({ timeout: 20_000 });

        // F-30: la columna de selección se activa desde el menú de la tarjeta
        await activarMultiseleccion(page, 'Trimestrales');

        // U-15: espera por condición en vez de los 5 s por defecto. Primero se confirma por API
        // que el recibo está en el listado; después, que la fila se ha pintado.
        await expect.poll(async () => (await idsDelConcepto(page, { ...estado, concepto: estado.trimestral, periodicidad: 'trimestral' })).length, { timeout: 20_000, message: 'el recibo trimestral no aparece en /api/recibos' }).toBeGreaterThan(0);

        await expect(filaTrimestral.locator('td').first()).toBeVisible({ timeout: 20_000 });

        await filaTrimestral.locator('td').first().click();
        await expect(filaTrimestral).toHaveAttribute('data-p-selected', 'true');
        await expect(page.getByRole('button', { name: 'Borrar' })).toBeEnabled();

        // F-30: marcar en bimestrales no puede borrar la selección de trimestrales
        await filaBimestral.locator('td').first().click();
        await expect(filaBimestral).toHaveAttribute('data-p-selected', 'true');
        await expect(filaTrimestral).toHaveAttribute('data-p-selected', 'true');

        // Y desmarcarla tampoco puede afectar a la de trimestrales
        await filaBimestral.locator('td').first().click();
        await expect(filaBimestral).not.toHaveAttribute('data-p-selected', 'true');
        await expect(filaTrimestral).toHaveAttribute('data-p-selected', 'true');

        // F-31: el diálogo muestra el concepto real del recibo trimestral
        await filaTrimestral.locator('button:has(.pi-trash)').click();

        const dialogo = dialogoConfirmar(page, estado.trimestral);
        await expect(dialogo).toBeVisible();

        const texto = (await dialogo.innerText()).replace(/\s+/g, ' ').trim();

        expect(texto).toMatch(/borrar el recibo/i);
        expect(texto).toContain(estado.trimestral);
        expect(texto.toLowerCase()).not.toContain('undefined');
        expect(texto.toLowerCase()).not.toContain('null');

        // Borrado por la interfaz: la fila agrupada no lleva fecha, así que se borra el recibo
        const borradoTrimestral = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().includes('/api/recibos/'), { timeout: 30_000 });

        await dialogo.getByRole('button', { name: 'Sí' }).click();

        expect((await borradoTrimestral).status()).toBe(200);

        await expect(filaTrimestral).toHaveCount(0, { timeout: 20_000 });
        await expect.poll(() => idsDelConcepto(page, { ...estado, concepto: estado.trimestral, periodicidad: 'trimestral' }), { timeout: 20_000 }).toEqual([]);

        // El recibo bimestral de apoyo se borra también en el flujo normal
        if (estado.bimestral) {
            await filtrar(tarjeta(page, 'Bimestrales'), estado.bimestral);
            const filaBimestralPropia = filas(tarjeta(page, 'Bimestrales'), { conBorrado: true }).filter({ hasText: estado.bimestral }).first();

            await expect(filaBimestralPropia).toBeVisible({ timeout: 20_000 });
            await filaBimestralPropia.locator('button:has(.pi-trash)').click();

            const dialogoBimestral = dialogoConfirmar(page, estado.bimestral);
            await expect(dialogoBimestral).toBeVisible();
            expect(await dialogoBimestral.innerText()).toContain(estado.bimestral);

            const borradoBimestral = page.waitForResponse((r) => r.request().method() === 'DELETE' && r.url().includes('/api/recibos/'), { timeout: 30_000 });

            await dialogoBimestral.getByRole('button', { name: 'Sí' }).click();

            expect((await borradoBimestral).status()).toBe(200);
            await expect(filaBimestralPropia).toHaveCount(0, { timeout: 20_000 });
            await expect.poll(() => idsDelConcepto(page, { ...estado, concepto: estado.bimestral, periodicidad: 'bimestral' }), { timeout: 20_000 }).toEqual([]);
        }
    });

    test('un cargo se marca como rechazado y vuelve a pendiente (DC-01)', async ({ paginaSesion: page }) => {
        // Un recibo anual: su diálogo de edición contiene los cargos y su estado.
        await crearRecibo(page, { ...estado, concepto: estado.rechazado, periodicidad: 'anual' });
        await recargarRecibos(page, { periodicidad: 'trimestral' });

        // La tarjeta «Anuales» pagina de 8 en 8 y ordena por fecha: el recibo recién creado puede
        // caer en la segunda página, así que se filtra por el concepto antes de localizar la fila.
        const fila = await filaAnual(page, estado.rechazado);

        await expect(fila).toBeVisible({ timeout: 20_000 });

        // DC-30: abrir y guardar sin tocar nada no envía nada al servidor
        const dialogo = await abrirFila(fila, { page, titulo: 'Detalle del recibo' });

        let peticiones = 0;
        const contarPeticiones = (peticion) => {
            if (peticion.method() === 'POST' && peticion.url().includes('/api/recibos')) peticiones += 1;
        };

        page.on('request', contarPeticiones);

        await dialogo.getByRole('button', { name: 'Guardar' }).click();
        await expect(page.getByText('Sin cambios')).toBeVisible({ timeout: 10_000 });
        await expect(dialogo).toBeHidden();

        page.off('request', contarPeticiones);
        expect(peticiones, 'guardar sin cambios no debe enviar la petición').toBe(0);

        // Cambiar solo el estado del primer cargo: ahora sí se envía y se persiste
        const dialogoEstado = await abrirFila(fila, { page, titulo: 'Detalle del recibo' });

        await dialogoEstado.locator('[aria-label="Estado del cargo 1"]').first().click();
        await page.getByRole('option', { name: 'Rechazado' }).click();

        const guardado = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/api/recibos'), { timeout: 30_000 });

        await dialogoEstado.getByRole('button', { name: 'Guardar' }).click();

        expect((await guardado).status()).toBe(201);
        await expect.poll(() => estadosDelConcepto(page, { ...estado, concepto: estado.rechazado, periodicidad: 'anual' }), { timeout: 20_000 }).toContain('rechazado');

        // La tabla lo refleja: aspa roja y tooltip «Rechazado» (DC-01)
        await recargarRecibos(page, { periodicidad: 'trimestral' });

        const filaRechazada = await filaAnual(page, estado.rechazado);
        await expect(filaRechazada).toBeVisible({ timeout: 20_000 });
        await comprobarIconoEstado(page, filaRechazada, 'pi-times-circle', 'Rechazado');

        // Volver a pendiente desde la pantalla
        const dialogoVuelta = await abrirFila(filaRechazada, { page, titulo: 'Detalle del recibo' });

        await dialogoVuelta.locator('[aria-label="Estado del cargo 1"]').first().click();
        await page.getByRole('option', { name: 'Pendiente' }).click();

        const guardadoVuelta = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/api/recibos'), { timeout: 30_000 });

        await dialogoVuelta.getByRole('button', { name: 'Guardar' }).click();

        expect((await guardadoVuelta).status()).toBe(201);
        await expect.poll(() => estadosDelConcepto(page, { ...estado, concepto: estado.rechazado, periodicidad: 'anual' }), { timeout: 20_000 }).toEqual(['pendiente']);

        // Y la tabla vuelve al reloj con tooltip «Pendiente»
        await recargarRecibos(page, { periodicidad: 'trimestral' });

        const filaPendiente = await filaAnual(page, estado.rechazado);
        await expect(filaPendiente).toBeVisible({ timeout: 20_000 });
        await comprobarIconoEstado(page, filaPendiente, 'pi-clock', 'Pendiente');
    });
});
