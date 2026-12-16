/**
 * Anticipos: borrado múltiple desde la barra (F-39).
 * =================================================
 *
 * Deducciones:
 * - `src/views/pages/Advances.vue`: el `DataTable` usa `selectionMode="multiple"` con
 *   `metaKeySelection` en falso (valor por defecto de PrimeVue), así que el clic en una celda de la
 *   fila acumula la selección y marca `data-p-selected="true"`; el botón «Borrar» de la barra
 *   depende de `selectedAdvances.length` y abre `deleteSelectedAdvancesDialog` (`header="Confirmar"`,
 *   «No»/«Sí»).
 * - `deleteSelectedAdvances` llama a `AdvService.deleteAdvances(ids)`, que envía
 *   `DELETE /api/anticipos` con `{ advances: ids }` (`backend/src/routes/anticipos.mjs`), limpia la
 *   selección, recarga anticipos y pagos, cierra el diálogo y avisa con el resumen «Éxito» (DC-72).
 *   Si el servidor falla, avisa con «Error» y `getApiErrorMessage`, conserva las filas y deja el
 *   diálogo abierto para reintentar.
 * - Uno de los dos anticipos lleva un pago: el borrado en lote se lleva también sus pagos.
 *
 * Datos: dos anticipos `e2e_f39_ant_AAAAMMDD_HHMMSS` (`anticipos.concepto` es `varchar(30)`); se
 * borran por API en `afterEach`, que avisa y anota en el test si quedan restos (no lo hace fallar).
 * No se toca ningún otro dato.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';
import { abrirAnticipos, aviso, dialogoConfirmar, fila } from './helpers/ui.mjs';

/** Prefijo de los datos del caso: con `_AAAAMMDD_HHMMSS` queda en 27 caracteres. */
const PREFIJO = 'e2e_f39_ant';

/** Estado del test en curso, para la limpieza segura de `afterEach`. */
let estado = {};
const registro = crearRegistro();

/** Anticipos del listado cuyo concepto coincide exactamente. */
async function anticiposPorConcepto(page, { api, concepto }) {
    return (await listadoApi(page, api, '/api/anticipos')).filter((anticipo) => anticipo.concepto === concepto);
}

/** IDs del anticipo por concepto. */
async function idsDeConcepto(page, { api, concepto }) {
    return (await anticiposPorConcepto(page, { api, concepto })).map((anticipo) => anticipo.id);
}

/** IDs ordenados de los anticipos cuyo concepto no es uno de los del test en curso. */
async function idsAjenos(page) {
    const conceptos = new Set(estado.conceptos ?? []);

    return (await listadoApi(page, estado.api, '/api/anticipos'))
        .filter((anticipo) => !conceptos.has(anticipo.concepto))
        .map((anticipo) => anticipo.id)
        .sort((a, b) => a - b);
}

/** Crea un anticipo activo por API; con `conPago`, le añade un pago pendiente. */
async function crearAnticipo(page, { api, concepto, cuentaId, conPago = false }) {
    const cuerpo = {
        concepto,
        importe_original: 100,
        pago_sugerido: 0,
        fecha_inicio: '2027-01-31',
        fecha_fin_prevista: '2027-12-31',
        descripcion: '',
        estado: 'activo',
        cuenta_origen_id: cuentaId,
        periodicidad: null
    };

    const respuesta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/anticipos', cuerpo });

    if (respuesta.status !== 201) {
        throw new Error(`POST /api/anticipos respondió ${respuesta.status}: ${respuesta.texto}`);
    }

    const [anticipo] = await anticiposPorConcepto(page, { api, concepto });

    if (!anticipo) {
        throw new Error(`El anticipo ${concepto} no aparece en el listado tras crearlo`);
    }

    if (conPago) {
        const pago = {
            anticipo_id: anticipo.id,
            importe: 10,
            fecha: '2027-02-28',
            tipo: 'regular',
            descripcion: '',
            estado: 'pendiente',
            cuenta_destino_id: cuentaId
        };
        const creado = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/anticipos/pagos', cuerpo: pago });

        if (creado.status !== 201) {
            throw new Error(`POST /api/anticipos/pagos respondió ${creado.status}: ${creado.texto}`);
        }

        const pagos = await listadoApi(page, api, `/api/anticipos/${anticipo.id}/pagos`);

        if (pagos.length !== 1) {
            throw new Error(`El anticipo ${concepto} debería tener un pago y tiene ${pagos.length}`);
        }
    }

    return anticipo.id;
}

/** Recarga la pantalla y espera a la barra y a las dos filas de prueba. */
async function recargarYEsperarFilas(page, conceptos) {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 });
    await expect(page.getByRole('button', { name: 'Nuevo' })).toBeVisible({ timeout: 20_000 });

    const filasObjetivo = conceptos.map((concepto) => fila(page, concepto));

    for (const filaObjetivo of filasObjetivo) {
        await expect(filaObjetivo).toBeVisible({ timeout: 20_000 });
    }

    return filasObjetivo;
}

test.describe('Anticipos: borrado múltiple desde la barra (F-39)', () => {
    test.beforeEach(async ({ paginaSesion: page }) => {
        const conceptos = [await nombre(PREFIJO, LIMITES.anticipos), await nombre(PREFIJO, LIMITES.anticipos)];
        for (const c of conceptos) registro.anticipo(c);
        estado = { api: null, cuentaId: null, conceptos };
        estado.api = await abrirAnticipos(page);

        const cuentas = await listadoApi(page, estado.api, '/api/cuentas');

        if (cuentas.length === 0) throw new Error('La base no tiene cuentas con las que crear los anticipos de prueba.');

        estado.cuentaId = cuentas[0].id;
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en el borrado múltiple de anticipos (F-39)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('cancelar conserva las filas y confirmar borra los dos anticipos', async ({ paginaSesion: page }) => {
        const [conPago, sinPago] = estado.conceptos;

        const idConPago = await crearAnticipo(page, { api: estado.api, concepto: conPago, cuentaId: estado.cuentaId, conPago: true });
        const idSinPago = await crearAnticipo(page, { api: estado.api, concepto: sinPago, cuentaId: estado.cuentaId });

        const [filaConPago, filaSinPago] = await recargarYEsperarFilas(page, estado.conceptos);
        const borrar = page.getByRole('button', { name: 'Borrar', exact: true });

        await expect(borrar).toBeDisabled();

        // La selección es acumulativa con clic simple (metaKeySelection en falso)
        await filaConPago.locator('td').nth(1).click();
        await expect(filaConPago).toHaveAttribute('data-p-selected', 'true');
        await filaSinPago.locator('td').nth(1).click();
        await expect(filaSinPago).toHaveAttribute('data-p-selected', 'true');
        await expect(borrar).toBeEnabled();

        // «No» cierra el diálogo, no envía ninguna petición y conserva la selección
        let borrados = 0;
        const cuerpos = [];
        const contarBorrados = (peticion) => {
            if (peticion.method() !== 'DELETE' || !/\/api\/anticipos$/.test(peticion.url())) return;

            borrados += 1;

            const cuerpo = peticion.postDataJSON();

            if (cuerpo) cuerpos.push(cuerpo);
        };

        page.on('request', contarBorrados);

        await borrar.click();

        const dialogo = dialogoConfirmar(page, 'anticipos seleccionados');

        await expect(dialogo).toBeVisible();
        await dialogo.getByRole('button', { name: 'No' }).click();
        await expect(dialogo).toBeHidden();

        expect(borrados, 'cancelar el borrado múltiple no debe enviar ninguna petición').toBe(0);
        await expect(filaConPago).toBeVisible();
        await expect(filaSinPago).toBeVisible();
        await expect(filaConPago).toHaveAttribute('data-p-selected', 'true');
        await expect(filaSinPago).toHaveAttribute('data-p-selected', 'true');

        // Antes de confirmar se guardan los anticipos ajenos: el lote no debe tocarlos
        const ajenosAntes = await idsAjenos(page);

        // «Sí» envía un único DELETE con los dos IDs y recarga la lista
        const respuestas = [];
        const recoger = (respuesta) => {
            if (respuesta.request().method() === 'DELETE' && /\/api\/anticipos$/.test(respuesta.url())) respuestas.push(respuesta.status());
        };

        page.on('response', recoger);

        await borrar.click();
        await expect(dialogo).toBeVisible();
        await dialogo.getByRole('button', { name: 'Sí' }).click();

        await expect.poll(() => respuestas.length, { timeout: 30_000 }).toBe(1);
        await expect.poll(() => borrados, { timeout: 30_000 }).toBe(1);
        page.off('response', recoger);
        page.off('request', contarBorrados);
        expect(respuestas).toEqual([200]);

        // El cuerpo lleva exactamente los dos IDs seleccionados, en cualquier orden
        expect(cuerpos, 'debe registrarse un único DELETE').toHaveLength(1);
        expect(
            [...cuerpos[0].advances].sort((a, b) => a - b),
            'el DELETE debe llevar exactamente los dos IDs seleccionados'
        ).toEqual([idConPago, idSinPago].sort((a, b) => a - b));

        const toast = aviso(page, 'Anticipos eliminados');

        await expect(toast).toBeVisible({ timeout: 20_000 });
        await expect(toast).toContainText('Éxito');

        await expect(filaConPago).toHaveCount(0, { timeout: 20_000 });
        await expect(filaSinPago).toHaveCount(0, { timeout: 20_000 });
        await expect(borrar).toBeDisabled();

        expect(await idsDeConcepto(page, { api: estado.api, concepto: conPago })).toEqual([]);
        expect(await idsDeConcepto(page, { api: estado.api, concepto: sinPago })).toEqual([]);
        expect(await idsAjenos(page), 'el borrado en lote no debe tocar los anticipos ajenos').toEqual(ajenosAntes);
    });

    test('un 500 del servidor muestra Error y conserva las filas y el diálogo', async ({ paginaSesion: page }) => {
        for (const concepto of estado.conceptos) {
            await crearAnticipo(page, { api: estado.api, concepto, cuentaId: estado.cuentaId });
        }

        const [filaA, filaB] = await recargarYEsperarFilas(page, estado.conceptos);
        const borrar = page.getByRole('button', { name: 'Borrar', exact: true });

        await filaA.locator('td').nth(1).click();
        await filaB.locator('td').nth(1).click();
        await expect(borrar).toBeEnabled();

        const mensaje = 'Fallo simulado en el borrado de anticipos.';
        let interceptado = false;
        const fallar = async (route) => {
            // Solo el primer DELETE del flujo: la limpieza de afterEach pasa de largo
            if (route.request().method() !== 'DELETE' || interceptado) return route.fallback();

            interceptado = true;
            await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: mensaje }) });
        };

        await page.route(/\/api\/anticipos$/, fallar);

        try {
            await borrar.click();

            const dialogo = dialogoConfirmar(page, 'anticipos seleccionados');

            await expect(dialogo).toBeVisible();
            await dialogo.getByRole('button', { name: 'Sí' }).click();

            const toast = aviso(page, mensaje);

            await expect(toast).toBeVisible({ timeout: 20_000 });
            await expect(toast).toContainText('Error');

            // El diálogo sigue abierto para reintentar y las dos filas se conservan
            await expect(dialogo).toBeVisible();
            await expect(filaA).toBeVisible();
            await expect(filaB).toBeVisible();
            expect(await idsDeConcepto(page, { api: estado.api, concepto: estado.conceptos[0] })).toHaveLength(1);
            expect(await idsDeConcepto(page, { api: estado.api, concepto: estado.conceptos[1] })).toHaveLength(1);
        } finally {
            await page.unroute(/\/api\/anticipos$/, fallar);
        }
    });
});
