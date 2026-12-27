/**
 * Recibos y Calendario: lo pagado se ve aunque el cargo esté inactivo (U-40, DC-99), y lo que deja de verse
 * deja de estar seleccionado (U-42).
 * =========================================================================================================
 *
 * Deducciones:
 * - `src/views/pages/visibilidadRecibos.js`: regla única de `ListBills.vue` y `Calendar.vue`.
 * - `ListBills.vue`: «Mostrar inactivos» añade los inactivos sin pagar; la etiqueta «Inactivo» va en cada cargo
 *   y en el recibo si lo están todos.
 * - `Calendar.vue`: un evento por cargo no mensual y una tabla de totales por mes con su pie.
 *
 * Crea recibos `e2e_…` por API y los borra en `afterEach`. No toca ningún otro dato.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';
import { urlDe } from './helpers/timon.mjs';
import { abrirRecibos, dialogoConfirmar, filas, recargarRecibos, tarjeta } from './helpers/ui.mjs';

const ANIO = new Date().getFullYear();
const ANTES = ANIO - 1;
const registro = crearRegistro();
let api;

test.beforeEach(async ({ paginaSesion: page }) => {
    ({ api } = await abrirRecibos(page));
});

test.afterEach(async ({ paginaSesion: page }, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await adjuntarDiagnostico(testInfo, page, 'fallo con recibos inactivos (U-40, U-42)');
    await registro.limpiar(clienteDePagina(page, api));
});

/** Crea un recibo de 10 € con sus cargos `[fecha, estado, activo]` y devuelve su concepto. */
async function crear(page, periodicidad, cargos) {
    const concepto = await nombre(`e2e_${periodicidad}`, LIMITES.recibos);
    registro.recibo(concepto);
    const categoria = (await listadoApi(page, api, '/api/categorias'))[0].nombre;
    const cuenta_id = (await listadoApi(page, api, '/api/cuentas'))[0].id;
    const cargo = cargos.map(([fecha, estado, activo = 0]) => ({ fecha, estado, comentario: '', activo }));
    const alta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo: { concepto, periodicidad, importe: 10, categoria, cuenta_id, modoFechas: 'manual', cargo } });
    expect(alta.status, alta.texto).toBe(201);

    return concepto;
}

const enTarjeta = (page, titulo, concepto) => filas(tarjeta(page, titulo)).filter({ hasText: new RegExp(concepto, 'i') });
const cargosAbiertos = (page) => page.locator('tr.p-datatable-row-expansion table tbody tr:has(.pi-trash)');
const etiqueta = (fila) => fila.getByText('Inactivo', { exact: true });
const alternarInactivos = (page, accion) => page.getByRole('button', { name: `${accion} inactivos` }).click();

/** Activa «Multiselección» y marca la fila. */
async function marcar(page, titulo, fila) {
    await tarjeta(page, titulo).locator('button:has(.pi-ellipsis-v)').first().click();
    await page.getByRole('menuitem', { name: 'Multiselección' }).click();
    await fila.locator('td').first().click();
    await expect(fila).toHaveAttribute('data-p-selected', 'true');
}

test('Recibos agrupados: se ven los cargos pagados y se ocultan los demás inactivos (U-40)', async ({ paginaSesion: page }) => {
    const pagado = await crear(page, 'trimestral', [
        [`${ANIO}-03-10`, 'cargado'],
        [`${ANIO}-06-10`, 'rechazado'],
        [`${ANIO}-09-10`, 'pendiente'],
        [`${ANIO}-12-10`, 'pendiente']
    ]);
    const sinPagar = await crear(page, 'bimestral', [[`${ANIO}-02-10`, 'rechazado']]);
    const mixto = await crear(page, 'mensual', [
        [`${ANIO}-10-10`, 'pendiente'],
        [`${ANIO}-11-10`, 'pendiente', 1]
    ]);
    await recargarRecibos(page);

    const fila = enTarjeta(page, 'Trimestrales', pagado);
    await expect(fila).toHaveCount(1);
    await expect(etiqueta(fila)).toBeVisible();
    await fila.locator('button[aria-expanded]').click();
    await expect(cargosAbiertos(page)).toHaveCount(1);
    await expect(cargosAbiertos(page)).toContainText(`10/03/${String(ANIO).slice(-2)}`);
    await expect(etiqueta(cargosAbiertos(page))).toBeVisible();
    // Tiene sus cuatro fechas: «+» y «Generar nuevas fechas» también cuentan las que no se ven
    for (const icono of ['.pi-plus', '.pi-calendar']) await expect(fila.locator(`button:has(${icono})`)).toBeDisabled();

    await alternarInactivos(page, 'Mostrar');
    await expect(cargosAbiertos(page)).toHaveCount(4);
    await expect(etiqueta(cargosAbiertos(page))).toHaveCount(4);
    await expect(enTarjeta(page, 'Bimestrales', sinPagar)).toHaveCount(1);
    await alternarInactivos(page, 'Ocultar');
    await expect(cargosAbiertos(page)).toHaveCount(1);
    await expect(enTarjeta(page, 'Bimestrales', sinPagar)).toHaveCount(0);
    await expect(enTarjeta(page, 'Inactivos', sinPagar)).toHaveCount(1);
    await fila.locator('button[aria-expanded]').click();

    // Con cargos activos e inactivos se ven los activos, aunque el primero sea inactivo, y el recibo no se marca
    const filaMixta = enTarjeta(page, 'Mensuales', mixto);
    await expect(filaMixta).toHaveCount(1);
    await expect(etiqueta(filaMixta)).toHaveCount(0);
    await filaMixta.locator('button[aria-expanded]').click();
    await expect(cargosAbiertos(page)).toHaveCount(1);
    await expect(cargosAbiertos(page)).toContainText('10/11/');
});

test('Anuales: el pagado inactivo se ve en su año y el pendiente inactivo no, tampoco como atrasado (U-40)', async ({ paginaSesion: page }) => {
    const actual = await crear(page, 'anual', [
        [`${ANIO}-03-10`, 'cargado'],
        [`${ANIO}-04-10`, 'pendiente']
    ]);
    const anterior = await crear(page, 'anual', [
        [`${ANTES}-03-10`, 'cargado'],
        [`${ANTES}-04-10`, 'pendiente']
    ]);
    await recargarRecibos(page);

    await expect(enTarjeta(page, 'Anuales', actual)).toHaveCount(1);
    await expect(enTarjeta(page, 'Anuales', actual)).toContainText('10/03/');
    await expect(etiqueta(enTarjeta(page, 'Anuales', actual))).toBeVisible();
    await expect(enTarjeta(page, 'Anuales', anterior)).toHaveCount(0);

    await page.locator('button:has(.pi-caret-left)').first().click();
    await expect(enTarjeta(page, 'Anuales', anterior)).toHaveCount(1);
    await expect(enTarjeta(page, 'Anuales', anterior)).toContainText('10/03/');
    await expect(enTarjeta(page, 'Anuales', actual)).toHaveCount(0);
});

test('Calendario: pinta y suma los pagados inactivos, y ningún otro inactivo (U-40)', async ({ paginaSesion: page }) => {
    /** Días con evento e importes del pie: mensual, bimestral, trimestral, anual y total. */
    const leer = async () => {
        const cargado = page.waitForResponse((r) => /\/api\/recibos/.test(r.url()) && r.request().method() === 'GET');
        await page.goto(urlDe('/pages/calendar'), { waitUntil: 'domcontentloaded' });
        await cargado;
        const pie = page.locator('.p-datatable-tfoot td');
        await expect(pie.nth(5)).toContainText('€');
        await expect(page.locator('.vuecal__cell--has-events').first()).toBeVisible();
        const importes = await pie.allInnerTexts();

        return { dias: await page.locator('.vuecal__cell--has-events:not(.vuecal__cell--out-of-scope)').count(), importes: importes.slice(1).map((t) => Number(t.replace(/[^\d,-]/g, '').replace(',', '.'))) };
    };
    // Un cargo activo de referencia, para que el calendario nunca esté vacío
    await crear(page, 'anual', [[`${ANIO}-05-16`, 'pendiente', 1]]);
    const antes = await leer();

    await crear(page, 'anual', [
        [`${ANIO}-05-17`, 'cargado'],
        [`${ANIO}-05-18`, 'pendiente'],
        [`${ANIO}-05-19`, 'rechazado']
    ]);
    await crear(page, 'mensual', [[`${ANIO}-05-20`, 'cargado']]);
    const despues = await leer();

    // Los mensuales suman, pero no se pintan (U-07)
    expect(despues.dias - antes.dias).toBe(1);
    expect(despues.importes.map((v, i) => Number((v - antes.importes[i]).toFixed(2)))).toEqual([10, 0, 0, 10, 20]);
});

test('Selección: al ocultar los inactivos deja de estar marcado lo que ya no se ve (U-42)', async ({ paginaSesion: page }) => {
    const trimestral = await crear(page, 'trimestral', [[`${ANIO}-12-10`, 'pendiente']]);
    const anual = await crear(page, 'anual', [[`${ANIO}-12-10`, 'pendiente']]);
    const visible = await crear(page, 'bimestral', [[`${ANIO}-12-10`, 'pendiente', 1]]);
    await recargarRecibos(page);
    await alternarInactivos(page, 'Mostrar');
    await marcar(page, 'Trimestrales', enTarjeta(page, 'Trimestrales', trimestral));
    await marcar(page, 'Anuales', enTarjeta(page, 'Anuales', anual));
    await marcar(page, 'Bimestrales', enTarjeta(page, 'Bimestrales', visible));

    await alternarInactivos(page, 'Ocultar');
    await expect(enTarjeta(page, 'Trimestrales', trimestral)).toHaveCount(0);
    await expect(enTarjeta(page, 'Bimestrales', visible)).toHaveAttribute('data-p-selected', 'true');

    const borrados = [];
    page.on('response', (r) => r.request().method() === 'DELETE' && r.url().includes('/api/recibos/') && borrados.push(r.status()));
    await page.getByRole('button', { name: 'Borrar', exact: true }).click();
    await dialogoConfirmar(page, 'recibos seleccionados').getByRole('button', { name: 'Sí' }).click();
    await expect(page.getByText('Recibos eliminados')).toBeVisible();
    expect(borrados, 'solo se borra el que se ve').toEqual([200]);
    const quedan = (await listadoApi(page, api, '/api/recibos')).map((r) => r.concepto);
    expect([trimestral, anual, visible].map((c) => quedan.includes(c))).toEqual([true, true, false]);
});

test('Selección: al cambiar de año no queda marcado nada del anterior (U-42)', async ({ paginaSesion: page }) => {
    const mensual = await crear(page, 'mensual', [[`${ANIO}-12-10`, 'pendiente', 1]]);
    await recargarRecibos(page);
    await marcar(page, 'Mensuales', enTarjeta(page, 'Mensuales', mensual));
    await page.locator('button:has(.pi-caret-right)').first().click();
    await expect(enTarjeta(page, 'Mensuales', mensual)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Borrar', exact: true })).toBeDisabled();
});
