/**
 * Anticipos: la pantalla muestra cómo queda el plan al editar o cancelar un pago (F-82, U-36, DC-98).
 * ===================================================================================================
 *
 * Deducciones:
 * - `backend/src/routes/anticipos.mjs`: `POST /api/anticipos/pagos` con `id` devuelve `plan` (null si no
 *   ha hecho falta conciliar) y responde 400 si el importe no cabe o el plan se sale de los límites.
 * - `src/views/pages/resumenPlanPago.js`: compone el texto; `Advances.vue` lo muestra como informativo o,
 *   si queda importe sin planificar o sobra, como advertencia que no caduca.
 *
 * Las respuestas son las reales del servidor, salvo en «sin plan», que quita el campo de la respuesta.
 * Las fechas son fijas (2027 y 9999): no dependen de hoy.
 *
 * Datos: anticipos `e2e_f82_ant_AAAAMMDD_HHMMSS`, uno por prueba; se borran por API en `afterEach`.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, peticionApi, reenviarALocal } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';
import { abrirAnticipos, abrirFila, aviso, cerrarDialogos, fila } from './helpers/ui.mjs';

const RUTA_PAGOS = /\/api\/anticipos\/pagos$/;
const AVISO_CANCELAR = '¡Atención! Cancelar este pago lo aplaza, no perdona deuda: su importe pasará a otras cuotas o a una nueva.';
const AVISO_RECUPERAR = '¡Atención! Al recuperar este pago, su importe vuelve a contar en el plan: pueden bajar o eliminarse otras cuotas pendientes.';

let estado = {};
const registro = crearRegistro();

async function enviar(page, ruta, cuerpo) {
    const respuesta = await peticionApi(page, estado.api, { metodo: 'POST', ruta, cuerpo });

    expect(respuesta.status, respuesta.texto).toBe(201);
}

/** Crea o edita (con `id`) el anticipo de la prueba. Por defecto, cinco cuotas de 100 € de enero a mayo de 2027. */
async function guardarAnticipo(page, cambios = {}) {
    await enviar(page, '/api/anticipos', {
        concepto: estado.concepto,
        importe_original: 500,
        pago_sugerido: 100,
        fecha_inicio: '2027-01-15',
        fecha_fin_prevista: '2027-01-15',
        descripcion: '',
        estado: 'activo',
        cuenta_origen_id: estado.cuentaId,
        periodicidad: 'mensual',
        ...cambios
    });

    const anticipos = await listadoApi(page, estado.api, '/api/anticipos');

    estado.anticipoId = anticipos.find((a) => a.concepto === estado.concepto).id;
}

async function crearPago(page, fecha, importe) {
    await enviar(page, '/api/anticipos/pagos', { anticipo_id: estado.anticipoId, importe, fecha, tipo: 'regular', descripcion: '', estado: 'pendiente', cuenta_destino_id: estado.cuentaId });
}

/** `fecha importe estado` de cada pago guardado. */
async function pagosGuardados(page) {
    const pagos = await listadoApi(page, estado.api, `/api/anticipos/${estado.anticipoId}/pagos`);

    return pagos.map((p) => `${p.fecha} ${Number(p.importe)} ${p.estado}`).sort();
}

const filaAnticipo = (page) => fila(page, estado.concepto);
const expansion = (page) => page.locator('tr.p-datatable-row-expansion').filter({ hasText: estado.concepto }).first();

async function expandir(page) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(filaAnticipo(page)).toBeVisible();
    await filaAnticipo(page).locator('button[aria-expanded]').click();
    await expect(expansion(page)).toBeVisible();
}

/** Abre el pago cuya fila muestra `mes` («mayo de 2027»). */
const abrirPago = (page, mes) => abrirFila(expansion(page).locator('table tbody tr').filter({ hasText: mes }), { page, titulo: 'Detalle del pago' });

async function escribirImporte(dialogo, importe) {
    await dialogo.locator('#pago_importe').fill(importe);
    await dialogo.locator('#pago_importe').blur();
}

async function elegirEstado(page, dialogo, opcion) {
    await dialogo.locator('#pago_estado').click();
    await page.getByRole('option', { name: opcion, exact: true }).click();
}

/** Guarda, espera la respuesta real y devuelve su estado y su `plan`. */
async function guardar(page, dialogo) {
    const respuesta = page.waitForResponse((r) => r.request().method() === 'POST' && RUTA_PAGOS.test(r.url()));

    await dialogo.getByRole('button', { name: 'Guardar' }).click();

    const recibida = await respuesta;

    return { status: recibida.status(), cuerpo: await recibida.json() };
}

async function guardarBien(page, dialogo) {
    const { status, cuerpo } = await guardar(page, dialogo);

    expect(status).toBe(201);
    await expect(aviso(page, 'Pago actualizado').last()).toBeVisible();
    await expect(dialogo).toBeHidden();

    return cuerpo;
}

/** Avisos del plan del anticipo de la prueba: empiezan por su concepto. */
const avisosPlan = (page) => aviso(page, `Anticipo «${estado.concepto}»:`);

/** Cuenta en el acto: `toHaveCount(0)` reintenta 20 s y daría por bueno un aviso que caduca antes. */
async function sinAviso(avisos) {
    expect(await avisos.count()).toBe(0);
}

test.describe('Anticipos: resumen del plan al editar o cancelar un pago (F-82, U-36)', () => {
    // Dos ediciones con recarga, y en un caso 12 s de espera, no caben en los 60 s por defecto
    test.describe.configure({ timeout: 120_000 });

    test.beforeEach(async ({ paginaSesion: page }) => {
        const concepto = await nombre('e2e_f82_ant', LIMITES.anticipos);

        registro.anticipo(concepto);
        estado = { api: null, concepto };
        estado.api = await abrirAnticipos(page);

        const cuentas = await listadoApi(page, estado.api, '/api/cuentas');

        if (cuentas.length === 0) throw new Error('La base no tiene cuentas con las que crear el anticipo de prueba.');
        estado.cuentaId = cuentas[0].id;
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en el resumen del plan de pagos (F-82)');
        }

        await cerrarDialogos(page);
        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('Cuotas ajustadas y eliminadas: el resumen cuenta las cuotas y su rango', async ({ paginaSesion: page }) => {
        await guardarAnticipo(page);
        await expandir(page);

        let dialogo = await abrirPago(page, 'enero de 2027');

        await escribirImporte(dialogo, '60');
        await expect(dialogo.getByText('¡Atención! Al modificar el importe del pago, el plan se ajustará. Pueden cambiar, crearse o eliminarse pagos pendientes.')).toBeVisible();
        await guardarBien(page, dialogo);
        await expect(avisosPlan(page)).toContainText('Se han ajustado 4 cuotas (de feb-27 a may-27).');
        // La fecha fin no cambia: no se menciona
        await expect(avisosPlan(page)).not.toContainText('fecha fin');
        await expect(expansion(page).locator('table tbody tr').filter({ hasText: 'febrero de 2027' })).toContainText('110,00');

        await expandir(page);
        dialogo = await abrirPago(page, 'enero de 2027');
        await escribirImporte(dialogo, '500');
        await guardarBien(page, dialogo);
        await expect(avisosPlan(page)).toContainText('Se han eliminado 4 cuotas (de feb-27 a may-27). Nueva fecha fin prevista: 15/01/27.');
        await expect(expansion(page).locator('table tbody tr')).toHaveCount(1);
        expect(await pagosGuardados(page)).toEqual(['2027-01-15 500 pendiente']);
    });

    test('Cuota creada en un pago pagado: la fila refleja la nueva fecha fin y el pendiente', async ({ paginaSesion: page }) => {
        await guardarAnticipo(page);
        await expandir(page);
        await expect(filaAnticipo(page)).toContainText('15/05/27');
        await expect(filaAnticipo(page)).toContainText(/500,00.*500,00/);

        const dialogo = await abrirPago(page, 'mayo de 2027');

        await escribirImporte(dialogo, '60');
        await elegirEstado(page, dialogo, 'Pagado');
        await expect(dialogo.getByText('¡Atención! Este pago está pagado: al cambiar su importe cambia el saldo pendiente del anticipo y el plan se ajustará. Pueden')).toBeVisible();
        await guardarBien(page, dialogo);
        await expect(avisosPlan(page)).toContainText('Se ha creado 1 cuota de 40,00 € (jun-27). Nueva fecha fin prevista: 15/06/27.');

        // Sin recargar la página: basta la recarga de savePago
        await expect(filaAnticipo(page)).toContainText('15/06/27');
        await expect(filaAnticipo(page)).toContainText('440,00');
        await expect(expansion(page).locator('table tbody tr').filter({ hasText: 'junio de 2027' })).toContainText('40,00');
    });

    test('Cancelar y recuperar un pago: avisan antes de guardar y resumen el plan después', async ({ paginaSesion: page }) => {
        await guardarAnticipo(page);
        await expandir(page);

        let dialogo = await abrirPago(page, 'mayo de 2027');

        await expect(dialogo.getByText('¡Atención!')).toHaveCount(0);
        await elegirEstado(page, dialogo, 'Cancelado');
        await expect(dialogo.getByText(AVISO_CANCELAR)).toBeVisible();
        await elegirEstado(page, dialogo, 'Pendiente');
        await expect(dialogo.getByText('¡Atención!')).toHaveCount(0);
        await elegirEstado(page, dialogo, 'Cancelado');
        await guardarBien(page, dialogo);
        await expect(avisosPlan(page)).toContainText('Se ha creado 1 cuota de 100,00 € (jun-27). Nueva fecha fin prevista: 15/06/27.');

        await expandir(page);
        dialogo = await abrirPago(page, 'mayo de 2027');
        // Sigue cancelado: el servidor no concilia, así que no se avisa aunque cambie el importe
        await escribirImporte(dialogo, '90');
        await expect(dialogo.getByText('¡Atención!')).toHaveCount(0);
        await escribirImporte(dialogo, '100');
        await elegirEstado(page, dialogo, 'Pendiente');
        await expect(dialogo.getByText(AVISO_RECUPERAR)).toBeVisible();
        await guardarBien(page, dialogo);
        await expect(avisosPlan(page)).toContainText('Se ha eliminado 1 cuota de 100,00 € (jun-27). Nueva fecha fin prevista: 15/05/27.');
    });

    test('Importe sin planificar: la advertencia no caduca y se retira sola con la siguiente edición', async ({ paginaSesion: page }) => {
        // Sin pago sugerido el servidor no crea cuotas (DC-98, punto 6)
        await guardarAnticipo(page, { importe_original: 100, pago_sugerido: 0 });
        await crearPago(page, '2027-01-15', 100);
        await expandir(page);

        let dialogo = await abrirPago(page, 'enero de 2027');

        await escribirImporte(dialogo, '40');
        await guardarBien(page, dialogo);

        const advertencia = avisosPlan(page).filter({ hasText: 'Quedan 60,00 € sin planificar.' });

        await expect(advertencia).toBeVisible();
        // El informativo dura 10 s: la advertencia debe seguir pasado ese plazo
        await page.waitForTimeout(12_000);
        await expect(advertencia).toBeVisible();

        // Al corregir el importe se retira la advertencia y no se cierra el «Pago actualizado» de esta edición
        dialogo = await abrirPago(page, 'enero de 2027');
        await escribirImporte(dialogo, '100');
        const guardado = guardarBien(page, dialogo);

        await expect(aviso(page, 'Pago actualizado')).toBeVisible();
        await expect(avisosPlan(page)).toHaveCount(0);
        await guardado;
    });

    test('Sobrante al cancelar: advierte de que los pagos superan el importe del anticipo', async ({ paginaSesion: page }) => {
        await guardarAnticipo(page, { importe_original: 200, pago_sugerido: 0 });
        await crearPago(page, '2027-01-15', 100);
        await crearPago(page, '2027-02-15', 60);
        await crearPago(page, '2027-03-15', 40);
        // Bajar el principal no concilia (fuera de F-82): deja 160 € en pagos para 100 €
        await guardarAnticipo(page, { id: estado.anticipoId, importe_original: 100, pago_sugerido: 0 });
        await expandir(page);

        const dialogo = await abrirPago(page, 'marzo de 2027');

        await elegirEstado(page, dialogo, 'Cancelado');
        await guardarBien(page, dialogo);
        await expect(avisosPlan(page)).toContainText('Los pagos superan el importe del anticipo en 60,00 €.');
    });

    /** Un 400 muestra el mensaje del servidor, deja abierto el diálogo y no cambia ningún pago. */
    async function comprobarRechazo(page, mes, importe, mensaje) {
        const antes = await pagosGuardados(page);

        await expandir(page);

        const dialogo = await abrirPago(page, mes);

        await escribirImporte(dialogo, importe);
        expect((await guardar(page, dialogo)).status).toBe(400);
        await expect(aviso(page, mensaje)).toBeVisible();
        await sinAviso(aviso(page, 'Pago actualizado'));
        await sinAviso(avisosPlan(page));
        await expect(dialogo).toBeVisible();
        await expect(dialogo.locator('#pago_importe')).toHaveValue(new RegExp(`^${importe}`));
        expect(await pagosGuardados(page)).toEqual(antes);
    }

    test('400: el importe supera lo que queda y se muestra el máximo', async ({ paginaSesion: page }) => {
        await guardarAnticipo(page);
        await comprobarRechazo(page, 'mayo de 2027', '150', 'El importe supera lo que queda por pagar. El máximo es 100,00 €.');
    });

    test('400: lo pagado no puede superar el importe del anticipo, al bajarlo ni al marcar un pago como pagado (F-101)', async ({ paginaSesion: page }) => {
        await guardarAnticipo(page);
        await expandir(page);
        let dialogo = await abrirPago(page, 'enero de 2027');
        await elegirEstado(page, dialogo, 'Pagado');
        await guardarBien(page, dialogo);

        dialogo = await abrirFila(filaAnticipo(page), { page, titulo: 'Detalle del anticipo' });
        await dialogo.locator('#importe_original').fill('50');
        await dialogo.locator('#importe_original').blur();
        const rechazo = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/anticipos$/.test(r.url()));
        await dialogo.getByRole('button', { name: 'Guardar' }).click();
        expect((await rechazo).status()).toBe(400);
        await expect(aviso(page, 'Los pagos ya pagados sumarían 100,00 €, más que el importe del anticipo (50,00 €). Sube antes el importe del anticipo o revisa los pagos.')).toBeVisible();
        await expect(dialogo).toBeVisible();
        await expect(dialogo.locator('#importe_original')).toHaveValue(/^50/);
        expect(Number((await listadoApi(page, estado.api, '/api/anticipos')).find((a) => a.id === estado.anticipoId).importe_original)).toBe(500);

        // Con el importe en 150 € y 100 € ya pagados, otro pago de 100 € no cabe
        await guardarAnticipo(page, { id: estado.anticipoId, importe_original: 150 });
        const antes = await pagosGuardados(page);
        await expandir(page);
        dialogo = await abrirPago(page, 'febrero de 2027');
        await elegirEstado(page, dialogo, 'Pagado');
        expect((await guardar(page, dialogo)).status).toBe(400);
        await expect(aviso(page, 'Los pagos ya pagados sumarían 200,00 €, más que el importe del anticipo (150,00 €).')).toBeVisible();
        await expect(dialogo).toBeVisible();
        expect(await pagosGuardados(page)).toEqual(antes);
    });

    test('400: el plan pasaría de 1200 pagos', async ({ paginaSesion: page }) => {
        await guardarAnticipo(page, { importe_original: 20, pago_sugerido: 0 });
        await crearPago(page, '2027-01-15', 20);
        await guardarAnticipo(page, { id: estado.anticipoId, importe_original: 20, pago_sugerido: 0.01 });
        await comprobarRechazo(page, 'enero de 2027', '1', 'El anticipo tendría más de 1200 pagos. Ajusta el importe o el pago sugerido.');
    });

    test('400: el plan pasaría del año 9999', async ({ paginaSesion: page }) => {
        await guardarAnticipo(page, { importe_original: 100, fecha_inicio: '9999-12-15', fecha_fin_prevista: '9999-12-15' });
        await comprobarRechazo(page, 'diciembre de 9999', '40', 'El plan tendría pagos posteriores al año 9999.');
    });

    test('Sin conciliación (`plan` null) o sin `plan` en la respuesta: el guardado termina como siempre', async ({ paginaSesion: page }) => {
        await guardarAnticipo(page);
        await expandir(page);

        let dialogo = await abrirPago(page, 'mayo de 2027');

        await dialogo.locator('#pago_descripcion').fill('sin conciliar');
        expect((await guardarBien(page, dialogo)).plan).toBeNull();
        await sinAviso(avisosPlan(page));

        const sinPlan = async (ruta) => {
            const respuesta = await reenviarALocal(ruta);
            const { plan, ...resto } = await respuesta.json();

            expect(plan.creados).toHaveLength(1);
            await ruta.fulfill({ response: respuesta, json: resto });
        };

        await expandir(page);
        await page.route(RUTA_PAGOS, sinPlan);

        try {
            dialogo = await abrirPago(page, 'mayo de 2027');
            await escribirImporte(dialogo, '60');
            expect(await guardarBien(page, dialogo)).not.toHaveProperty('plan');
            await sinAviso(avisosPlan(page));
            await sinAviso(aviso(page, 'Error'));
        } finally {
            await page.unroute(RUTA_PAGOS, sinPlan);
        }
    });
});
