/**
 * Utilidades de interfaz comunes para los specs E2E de Timón.
 * ============================================================
 *
 * Agrupa selectores y esperas repetidas en dos o más specs sin introducir page objects
 * ni cambiar los atributos del DOM.
 */
import { expect } from '@playwright/test';

import { urlDe } from '../../scripts/entorno.mjs';

function escaparRegex(texto) {
    return String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Tarjeta de PrimeVue cuyo título exacto es `titulo`. */
export function tarjeta(page, titulo) {
    return page.locator('.card').filter({ has: page.getByText(titulo, { exact: true }) });
}

/** Filas de la tabla del contenedor (`conBorrado: true` filtra las que tienen papelera). */
export function filas(contenedor, { conBorrado = false } = {}) {
    return contenedor.locator(conBorrado ? 'table tbody tr:has(button .pi-trash)' : 'table tbody tr');
}

/** Primera fila de la tabla que contiene `texto` (sin distinguir mayúsculas). */
export function fila(contenedor, texto, { conBorrado = false } = {}) {
    return filas(contenedor, { conBorrado })
        .filter({ hasText: new RegExp(escaparRegex(texto), 'i') })
        .first();
}

/** Pulsa el lápiz de `filaObjetivo`, espera el diálogo y lo devuelve. */
export async function abrirFila(filaObjetivo, { page = filaObjetivo.page(), titulo = null } = {}) {
    await filaObjetivo.locator('button:has(.pi-pencil)').first().click();

    const dialogo = titulo ? page.getByRole('dialog', { name: titulo }).first() : page.getByRole('dialog').first();
    await expect(dialogo).toBeVisible();

    return dialogo;
}

/** Diálogo de confirmación (`header="Confirmar"`), filtrado por texto opcional. */
export function dialogoConfirmar(page, texto = null) {
    const dialogo = page.getByRole('dialog', { name: 'Confirmar' });

    return texto ? dialogo.filter({ hasText: texto }) : dialogo;
}

/** Espera el diálogo «Confirmar» y pulsa el botón indicado (`Sí` por defecto). */
export async function confirmar(page, { texto = null, boton = 'Sí' } = {}) {
    const dialogo = dialogoConfirmar(page, texto);
    await expect(dialogo).toBeVisible();
    await dialogo.getByRole('button', { name: boton }).click();

    return dialogo;
}

/** Cierra los diálogos visibles pulsando `boton`, «No» o Escape hasta que queden ocultos. */
export async function cerrarDialogos(page, { dialogo = null, boton = 'Cancelar' } = {}) {
    const objetivo = dialogo ?? page.locator('.p-dialog:visible');

    while (await objetivo.first().isVisible()) {
        const actual = objetivo.first();
        const cancelar = actual.getByRole('button', { name: boton });
        const no = actual.getByRole('button', { name: 'No' });

        if ((await cancelar.count()) > 0 && (await cancelar.first().isVisible())) {
            await cancelar.first().click();
        } else if ((await no.count()) > 0 && (await no.first().isVisible())) {
            await no.first().click();
        } else {
            await page.keyboard.press('Escape');
        }

        await expect(actual).toBeHidden();
    }
}

/** Filtra una tabla o tarjeta usando su buscador global (`Buscar...`). */
export async function filtrar(contenedor, texto) {
    const buscador = contenedor.locator('input[placeholder="Buscar..."]').first();
    await expect(buscador).toBeVisible();
    await buscador.fill(texto);
}

/** Aviso toast (`role="alert"`) filtrado por texto. */
export function aviso(page, texto) {
    return page.getByRole('alert').filter({ hasText: texto });
}

/**
 * Navega o recarga la pantalla con el colector de respuestas GET activo antes de disparar
 * la carga y devuelve la primera respuesta que cumple `patron`.
 */
export async function esperarListado(page, { ruta = null, recargar = false, patron, boton = 'Nuevo' }) {
    const respuestas = [];
    const coincide = typeof patron === 'function' ? patron : (respuesta) => patron.test(respuesta.url());
    const manejador = (respuesta) => {
        if (respuesta.request().method() === 'GET' && coincide(respuesta)) respuestas.push(respuesta);
    };

    page.on('response', manejador);

    try {
        if (recargar) {
            await page.reload({ waitUntil: 'domcontentloaded' });
        } else {
            await page.goto(urlDe(ruta), { waitUntil: 'domcontentloaded' });
        }

        if (boton) await expect(page.getByRole('button', { name: boton })).toBeVisible();
        await expect.poll(() => respuestas.length).toBeGreaterThan(0);

        return respuestas[0];
    } finally {
        page.off('response', manejador);
    }
}

function esListadoRecibos(respuesta, periodicidad = null) {
    if (!respuesta.url().includes('/api/recibos')) return false;

    const url = new URL(respuesta.url());

    return url.searchParams.has('año') && (!periodicidad || url.searchParams.get('periodicidad') === periodicidad);
}

/** Abre `/pages/bills` esperando el listado y devuelve `{ respuesta, api, anio }`. */
export async function abrirRecibos(page, { periodicidad = null } = {}) {
    const respuesta = await esperarListado(page, {
        ruta: '/pages/bills',
        patron: (r) => esListadoRecibos(r, periodicidad)
    });
    const url = new URL(respuesta.url());

    return { respuesta, api: url.origin, anio: url.searchParams.get('año') ?? String(new Date().getFullYear()) };
}

/** Recarga `/pages/bills` esperando de nuevo el listado. */
export async function recargarRecibos(page, { periodicidad = null } = {}) {
    return esperarListado(page, {
        recargar: true,
        patron: (r) => esListadoRecibos(r, periodicidad)
    });
}

/** Abre `/pages/advances` esperando el listado y devuelve el origen de la API. */
export async function abrirAnticipos(page) {
    const respuesta = await esperarListado(page, { ruta: '/pages/advances', patron: /\/api\/anticipos$/ });

    return new URL(respuesta.url()).origin;
}

/** Abre `/pages/savings` esperando el listado y devuelve el origen de la API. */
export async function abrirAhorros(page) {
    const respuesta = await esperarListado(page, { ruta: '/pages/savings', patron: /\/api\/ahorros$/ });

    return new URL(respuesta.url()).origin;
}

/** Recarga `/pages/savings` esperando de nuevo el listado. */
export async function recargarAhorros(page) {
    return esperarListado(page, { recargar: true, patron: /\/api\/ahorros$/ });
}

/** Activa el interruptor de DC-21 sin recargar la página, porque solo dura la sesión. */
export async function permitirPagados(page) {
    await page.locator('.layout-topbar button:has(.pi-user)').click();
    await page.getByRole('menuitem', { name: 'Ajustes' }).click();
    await page.getByRole('tab', { name: 'Administrar recibos' }).click();
    // La pestaña es otra tarjeta que contiene a esta: la última es la de la opción
    const opcion = tarjeta(page, 'Permitir editar/borrar recibos pagados').last();
    await opcion.getByRole('switch').click();
    await expect(opcion.getByText('Activada', { exact: true })).toBeVisible();
    await page.locator('a[href$="/pages/bills"]').first().click();
    await expect(page.getByRole('button', { name: 'Nuevo' })).toBeVisible();
}
