/**
 * Recibos y Calendario: lo pagado se ve aunque el cargo esté inactivo (U-40, DC-99), y lo que deja de verse
 * deja de estar seleccionado (U-42). Un recibo solo se activa o se desactiva con el interruptor (U-44, F-97, DC-118).
 * Un cargo pagado solo se cambia durante su mes, salvo con el interruptor de DC-21 (F-91, DC-100).
 * El interruptor vale para todos los cargos nuevos (U-37), el número de cada tarjeta cuenta recibos (U-43) y
 * «Mostrar inactivos» se deshabilita si no hay nada oculto (U-45).
 * =========================================================================================================
 *
 * Deducciones:
 * - `src/views/pages/visibilidadRecibos.js`: regla única de `ListBills.vue` y `Calendar.vue`.
 * - `ListBills.vue`: «Mostrar inactivos» añade los inactivos sin pagar; la etiqueta «Inactivo» va en el
 *   recibo y en cada uno de sus cargos.
 * - `Calendar.vue`: un evento por cargo no mensual y una tabla de totales por mes con su pie.
 *
 * De un año anterior solo cambian los cargos sin pagar, el activo y la privacidad, y no se crean (F-92, DC-119).
 *
 * Crea recibos `e2e_…` por API y los borra en `afterEach`. Los del año anterior se pasan a ese año en la base de
 * pruebas (`helpers/ejercicioCerrado.mjs`); sin `E2E_DB_CONFIG`, esos casos se omiten. No toca ningún otro dato.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';
import { SIN_CONEXION, pasarAlAnioAnterior } from './helpers/ejercicioCerrado.mjs';
import { urlDe } from './helpers/timon.mjs';
import { abrirRecibos, dialogoConfirmar, filas, permitirPagados, recargarRecibos, tarjeta } from './helpers/ui.mjs';

const ANIO = new Date().getFullYear();
const ANTES = ANIO - 1;
const registro = crearRegistro();
let api;

test.beforeEach(async ({ paginaSesion: page }) => {
    ({ api } = await abrirRecibos(page));
});

test.afterEach(async ({ paginaSesion: page }, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await adjuntarDiagnostico(testInfo, page, 'fallo con recibos inactivos (U-40, U-42, U-44)');
    await registro.limpiar(clienteDePagina(page, api));
});

/**
 * Crea un recibo de 10 € con sus cargos `[fecha, estado, activo]` y devuelve su concepto. Manda el `activo` del primero (DC-118).
 * Uno del año anterior se crea en este y se pasa al suyo en la base de pruebas (DC-119).
 */
async function crear(page, periodicidad, cargos) {
    const cerrado = cargos[0][0].startsWith(String(ANTES));
    test.skip(cerrado && !process.env.E2E_DB_CONFIG, SIN_CONEXION);
    const concepto = await nombre(`e2e_${periodicidad}`, LIMITES.recibos);
    registro.recibo(concepto);
    const categoria = (await listadoApi(page, api, '/api/categorias'))[0].nombre;
    const cuenta_id = (await listadoApi(page, api, '/api/cuentas'))[0].id;
    const cargo = cargos.map(([fecha, estado, activo = 0]) => ({ fecha: cerrado ? ANIO + fecha.slice(4) : fecha, estado, comentario: '', activo }));
    const alta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo: { concepto, periodicidad, importe: 10, categoria, cuenta_id, modoFechas: 'manual', cargo } });
    expect(alta.status, alta.texto).toBe(201);
    if (cerrado) await pasarAlAnioAnterior((await listadoApi(page, api, '/api/recibos')).find((r) => r.concepto === concepto).id);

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

/** Fecha, estado y activo de todos los cargos del recibo en la base, también los que no se ven. */
const enBase = async (page, concepto) =>
    (await listadoApi(page, api, '/api/recibos'))
        .filter((r) => r.concepto === concepto)
        .map((r) => [r.fecha, r.estado, r.activo])
        .sort();
const dialogoRecibo = (page) => page.getByRole('dialog', { name: 'Detalle del recibo' });
const guardar = async (page) => {
    await dialogoRecibo(page).getByRole('button', { name: 'Guardar' }).click();
    await expect(dialogoRecibo(page)).toBeHidden();
};
const lapiz = (fila) => fila.locator('button:has(.pi-pencil)').first().click();

test('Editar un recibo no lo activa ni lo desactiva, salvo con el interruptor (U-44)', async ({ paginaSesion: page }) => {
    const cargos = [
        [`${ANIO}-03-10`, 'cargado', 1],
        [`${ANIO}-06-10`, 'pendiente', 1],
        [`${ANIO}-09-10`, 'pendiente', 1]
    ];
    const concepto = await crear(page, 'trimestral', cargos);
    await recargarRecibos(page);
    const fila = enTarjeta(page, 'Trimestrales', concepto);

    // Desde el recibo
    await lapiz(fila);
    await expect(dialogoRecibo(page).getByText('Recibo activo', { exact: true })).toBeVisible();
    await dialogoRecibo(page).locator('#importe').fill('25');
    await guardar(page);
    expect(await enBase(page, concepto)).toEqual(cargos);

    // Desde un cargo
    await fila.locator('button[aria-expanded]').click();
    await expect(cargosAbiertos(page)).toHaveCount(3);
    await lapiz(cargosAbiertos(page).filter({ hasText: '10/09/' }));
    await dialogoRecibo(page).locator('#comentario').fill('revisado');
    await guardar(page);
    expect(await enBase(page, concepto)).toEqual(cargos);

    // Al añadir una fecha
    await fila.locator('button:has(.pi-plus)').click();
    await dialogoRecibo(page).locator('#fecha input').fill(`10/12/${ANIO}`);
    await page.keyboard.press('Tab');
    await guardar(page);
    expect(await enBase(page, concepto)).toEqual([...cargos, [`${ANIO}-12-10`, 'pendiente', 1]]);

    // El interruptor sí
    await recargarRecibos(page);
    await lapiz(fila);
    await dialogoRecibo(page).getByRole('switch').first().click();
    await guardar(page);
    expect((await enBase(page, concepto)).map((c) => c[2])).toEqual([0, 0, 0, 0]);
});

test('Un diálogo abierto antes de que otro desactive el recibo guarda lo demás y no lo reactiva (F-97)', async ({ paginaSesion: page }) => {
    const cargos = [
        [`${ANIO}-06-10`, 'pendiente', 1],
        [`${ANIO}-09-10`, 'pendiente', 1]
    ];
    const inactivos = cargos.map(([fecha, estado]) => [fecha, estado, 0]);
    const concepto = await crear(page, 'trimestral', cargos);
    const [{ id, categoria, cuenta_id }] = (await listadoApi(page, api, '/api/recibos')).filter((r) => r.concepto === concepto);
    /** Lo que haría otra persona desde su sesión: usar el interruptor. */
    const otro = async (activo) => {
        const cuerpo = { id, concepto, periodicidad: 'trimestral', importe: 10, categoria, cuenta_id, modoFechas: 'manual', cargo: [{ id: null, fecha: null, activo }] };
        expect((await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo })).status).toBe(201);
    };
    await recargarRecibos(page);
    const fila = enTarjeta(page, 'Trimestrales', concepto);

    // Desde el recibo
    await lapiz(fila);
    await expect(dialogoRecibo(page).getByText('Recibo activo', { exact: true })).toBeVisible();
    await otro(0);
    await dialogoRecibo(page).locator('#importe').fill('25');
    await guardar(page);
    expect(await enBase(page, concepto)).toEqual(inactivos);
    await expect(enTarjeta(page, 'Inactivos', concepto)).toContainText('25,00');

    // Desde un cargo
    await otro(1);
    await recargarRecibos(page);
    await fila.locator('button[aria-expanded]').click();
    await lapiz(cargosAbiertos(page).filter({ hasText: '10/09/' }));
    await otro(0);
    await dialogoRecibo(page).locator('#comentario').fill('revisado');
    await guardar(page);
    expect(await enBase(page, concepto)).toEqual(inactivos);
});

/** Alta por pantalla de un trimestral: `modo` es 'auto', 'manual' o 'sin primera' (la primera fecha vacía). */
async function altaTrimestral(page, modo, activo) {
    const concepto = await nombre('e2e_trimestral', LIMITES.recibos);
    registro.recibo(concepto);
    await page.getByRole('button', { name: 'Nuevo' }).click();
    const dialogo = dialogoRecibo(page);
    await dialogo.locator('#periodicidad').click();
    await page.getByRole('option', { name: 'Trimestral' }).click();
    await dialogo.locator('#cuenta').click();
    await page.getByRole('option').first().click();
    await dialogo.locator('#categoria').click();
    await page.getByRole('option').first().click();
    await dialogo.locator('#importe').fill('10');
    if (modo === 'auto') await dialogo.locator('#modo-auto').click();
    const manuales = [
        ['#fecha', '06'],
        ['#fecha2', '07'],
        ['#fecha3', '08']
    ];
    const fechas = modo === 'auto' ? [['#fecha_inicial', '06']] : manuales.slice(modo === 'manual' ? 0 : 1);
    for (const [campo, mes] of fechas) {
        await dialogo.locator(`${campo} input`).fill(`10/${mes}/${ANIO}`);
        await page.keyboard.press('Tab');
    }
    if (!activo) await dialogo.getByRole('switch').first().click();
    // El concepto, al final: recibe el foco al abrir el diálogo
    await dialogo.locator('#concepto').fill(concepto);
    await expect(dialogo.getByText(activo ? 'Recibo activo' : 'Recibo inactivo', { exact: true })).toBeVisible();
    await guardar(page);

    const meses = modo === 'auto' ? ['06', '09', '12'] : fechas.map(([, mes]) => mes);
    expect(await enBase(page, concepto), modo).toEqual(meses.map((mes) => [`${ANIO}-${mes}-10`, 'pendiente', activo]));
}

test('Un alta sin tocar el interruptor crea todos los cargos activos, a mano y en automático (U-44)', async ({ paginaSesion: page }) => {
    for (const modo of ['manual', 'auto']) await altaTrimestral(page, modo, 1);
});

for (const modo of ['manual', 'sin primera', 'auto']) {
    test(`Un alta con «Recibo inactivo» crea todos los cargos inactivos: ${modo} (U-37)`, async ({ paginaSesion: page }) => altaTrimestral(page, modo, 0));
}

test('Una fecha añadida al pasar un anual inactivo a trimestral nace inactiva (U-37)', async ({ paginaSesion: page }) => {
    const anual = await crear(page, 'anual', [[`${ANIO}-02-10`, 'pendiente']]);
    await recargarRecibos(page);
    await lapiz(enTarjeta(page, 'Inactivos', anual));
    await dialogoRecibo(page).locator('#periodicidad').click();
    await page.getByRole('option', { name: 'Trimestral' }).click();
    await dialogoRecibo(page).locator('#fecha2 input').fill(`10/05/${ANIO}`);
    await page.keyboard.press('Tab');
    await guardar(page);
    expect(await enBase(page, anual)).toEqual(['02', '05'].map((mes) => [`${ANIO}-${mes}-10`, 'pendiente', 0]));
});

const conInactivosAjenos = async (page) => (await listadoApi(page, api, '/api/recibos')).some((r) => r.activo === 0);
const AJENOS = 'la base ya tiene recibos inactivos: cambiarían el número y el botón';
/** Número de cada tarjeta: Anuales, Trimestrales, Bimestrales y Mensuales; 0 si no aparece. */
async function numeros(page) {
    const lista = [];

    for (const titulo of ['Anuales', 'Trimestrales', 'Bimestrales', 'Mensuales']) {
        const insignia = tarjeta(page, titulo).locator('.p-badge').first();
        lista.push((await insignia.count()) ? Number(await insignia.innerText()) : 0);
    }

    return lista;
}

test('El número de cada tarjeta cuenta recibos inactivos, no cargos (U-43)', async ({ paginaSesion: page }) => {
    test.skip(await conInactivosAjenos(page), AJENOS);
    const [mar, jun] = [`${ANIO}-03-10`, `${ANIO}-06-10`];
    for (const [periodicidad, cargos] of [
        ['anual', [[mar], [jun]]],
        ['trimestral', [[mar], [jun]]],
        ['trimestral', [[mar], [jun]]],
        ['trimestral', [[mar, 1]]],
        ['bimestral', [[`${ANTES}-02-10`]]],
        ['mensual', [[mar], [jun]]]
    ]) {
        await crear(
            page,
            periodicidad,
            cargos.map(([fecha, activo]) => [fecha, 'pendiente', activo])
        );
    }
    await recargarRecibos(page);
    await expect.poll(() => numeros(page)).toEqual([1, 2, 1, 1]);
    await tarjeta(page, 'Trimestrales').locator('.p-badge').first().hover();
    await expect(page.getByRole('tooltip')).toHaveText('Recibos con cargos inactivos');
});

test('«Mostrar inactivos» solo se habilita si hay algo oculto en el año elegido (U-45)', async ({ paginaSesion: page }) => {
    test.skip(await conInactivosAjenos(page), AJENOS);
    const boton = page.getByRole('button', { name: 'Mostrar inactivos' });
    await expect(boton).toBeDisabled();

    // El pagado cuenta en el número, pero ya se ve; el del año siguiente no lo carga ninguna tarjeta
    await crear(page, 'anual', [[`${ANIO}-02-10`, 'cargado']]);
    await crear(page, 'anual', [[`${ANIO + 1}-02-10`, 'pendiente']]);
    await recargarRecibos(page);
    await expect.poll(() => numeros(page)).toEqual([1, 0, 0, 0]);
    await expect(boton).toBeDisabled();

    await page.locator('button:has(.pi-caret-right)').first().click();
    await expect(boton).toBeEnabled();
    await page.locator('button:has(.pi-caret-left)').first().click();
    await expect(boton).toBeDisabled();
});

test('Editar un recibo inactivo con pagados conserva los cargos que no se ven, y al reactivarlo vuelven todos (U-40)', async ({ paginaSesion: page }) => {
    const cargos = [
        [`${ANIO}-03-10`, 'cargado', 0],
        [`${ANIO}-06-10`, 'rechazado', 0],
        [`${ANIO}-09-10`, 'pendiente', 0]
    ];
    const inactivo = await crear(page, 'trimestral', cargos);
    await recargarRecibos(page);
    const fila = enTarjeta(page, 'Trimestrales', inactivo);

    await lapiz(fila);
    await expect(dialogoRecibo(page).getByText('Recibo inactivo', { exact: true })).toBeVisible();
    await dialogoRecibo(page).locator('#importe').fill('25');
    await guardar(page);
    expect(await enBase(page, inactivo)).toEqual(cargos);

    await expect(fila).toContainText('25,00');
    await lapiz(fila);
    await dialogoRecibo(page).getByRole('switch').first().click();
    await guardar(page);
    expect(await enBase(page, inactivo)).toEqual(cargos.map(([fecha, estado]) => [fecha, estado, 1]));
    await fila.locator('button[aria-expanded]').click();
    await expect(cargosAbiertos(page)).toHaveCount(3);
});

const NOTA_PAGADO = 'Cargo pagado: su fecha, su estado y su comentario solo se pueden cambiar durante el mes en que vence.';
/** Los tres campos del cargo en el diálogo de un anual. */
const camposCargo = (page) => {
    const dialogo = dialogoRecibo(page);

    return [dialogo.locator('#fecha input'), dialogo.locator('#comentario'), dialogo.getByRole('combobox', { name: 'Estado del cargo 1' })];
};

const NOTA_CERRADO = 'El ejercicio está cerrado: solo se pueden cambiar los cargos sin pagar y activar o desactivar el recibo.';
/** Datos del recibo, iguales en los dos diálogos completos. */
const camposRecibo = (page) => {
    const dialogo = dialogoRecibo(page);

    const listas = ['#cuenta', '#categoria', '#periodicidad'].map((campo) => dialogo.locator(campo).getByRole('combobox'));

    return [dialogo.locator('#concepto'), dialogo.locator('#importe'), dialogo.getByRole('radio', { name: 'Generar fechas automáticamente' }), ...listas];
};

test('Inactivos: de un anual pagado de otro año no se editan ni los datos ni el pago, pero se reactiva (F-91, F-92)', async ({ paginaSesion: page }) => {
    const cerrado = await crear(page, 'anual', [[`${ANTES}-12-10`, 'cargado']]);
    const sinPagar = await crear(page, 'anual', [[`${ANTES}-12-10`, 'pendiente']]);
    await recargarRecibos(page);

    await lapiz(enTarjeta(page, 'Inactivos', sinPagar));
    for (const campo of camposCargo(page)) await expect(campo).toBeEnabled();
    await expect(dialogoRecibo(page).getByText(NOTA_PAGADO)).toHaveCount(0);
    for (const campo of camposRecibo(page)) await expect(campo).toBeDisabled();
    await dialogoRecibo(page).getByRole('button', { name: 'Cancelar' }).click();

    const fila = enTarjeta(page, 'Inactivos', cerrado);
    await lapiz(fila);
    await expect(dialogoRecibo(page).getByText(NOTA_PAGADO)).toBeVisible();
    for (const campo of camposCargo(page)) await expect(campo).toBeDisabled();
    for (const campo of camposRecibo(page)) await expect(campo).toBeDisabled();
    await expect(dialogoRecibo(page).getByText(NOTA_CERRADO)).toBeVisible();
    await dialogoRecibo(page).getByRole('button', { name: 'Cancelar' }).click();
    const pago = async () => (await listadoApi(page, api, '/api/recibos')).filter((r) => r.concepto === cerrado).map((r) => [r.fecha, r.estado, Number(r.importe_cargo), r.activo]);
    expect(await pago()).toEqual([[`${ANTES}-12-10`, 'cargado', 10, 0]]);

    await lapiz(fila);
    await dialogoRecibo(page).getByRole('switch').first().click();
    await guardar(page);
    expect(await pago()).toEqual([[`${ANTES}-12-10`, 'cargado', 10, 1]]);
    await expect(fila).toHaveCount(0);

    // El alta siguiente no hereda el bloqueo
    await page.getByRole('button', { name: 'Nuevo' }).click();
    for (const campo of [dialogoRecibo(page).locator('#comentario'), ...camposRecibo(page)]) await expect(campo).toBeEnabled();
    await dialogoRecibo(page).getByRole('button', { name: 'Cancelar' }).click();
});

test('Inactivos: con el interruptor de DC-21, un administrador cambia un pagado cerrado (F-91)', async ({ paginaSesion: page }) => {
    const cerrado = await crear(page, 'anual', [[`${ANTES}-12-10`, 'cargado']]);
    await permitirPagados(page);
    await lapiz(enTarjeta(page, 'Inactivos', cerrado));
    await expect(dialogoRecibo(page).getByText(NOTA_PAGADO)).toHaveCount(0);
    for (const campo of camposCargo(page)) await expect(campo).toBeEnabled();
    await camposCargo(page)[2].click();
    await page.getByRole('option', { name: 'Rechazado' }).click();
    await guardar(page);
    expect(await enBase(page, cerrado)).toEqual([[`${ANTES}-12-10`, 'rechazado', 0]]);
});

test('Si otro paga un atrasado con el diálogo abierto, guardar avisa y no deshace el pago (F-91)', async ({ paginaSesion: page }) => {
    const concepto = await crear(page, 'anual', [[`${ANTES}-12-10`, 'pendiente', 1]]);
    await recargarRecibos(page);
    await lapiz(enTarjeta(page, 'Anuales', concepto));
    await dialogoRecibo(page).locator('#comentario').fill('revisado');

    const r = (await listadoApi(page, api, '/api/recibos')).find((x) => x.concepto === concepto);
    const cuerpo = { id: r.id, concepto, periodicidad: 'anual', importe: 10, categoria: r.categoria, cuenta_id: r.cuenta_id, modoFechas: 'manual', cargo: [{ id: r.fc_id, fecha: r.fecha, estado: 'cargado', comentario: '', activo: 1 }] };
    expect((await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo })).status).toBe(201);

    await dialogoRecibo(page).getByRole('button', { name: 'Guardar' }).click();
    await expect(page.getByText('Error al guardar el recibo: Un cargo pagado solo se puede cambiar durante el mes en que vence. Para hacerlo ahora, activa «Permitir editar/borrar recibos pagados» en Ajustes › Administrar recibos.')).toBeVisible();
    expect(await enBase(page, concepto)).toEqual([[`${ANTES}-12-10`, 'cargado', 1]]);
});

test('Un anual atrasado se paga con otro importe sin tocar el del recibo, y desde ahí se desactiva (F-92)', async ({ paginaSesion: page }) => {
    const concepto = await crear(page, 'anual', [[`${ANTES}-12-10`, 'pendiente', 1]]);
    const segundo = await crear(page, 'anual', [[`${ANTES}-12-10`, 'pendiente', 1]]);
    const como = async (c) => (await listadoApi(page, api, '/api/recibos')).filter((r) => r.concepto === c).map((r) => [r.fecha, r.estado, Number(r.importe), Number(r.importe_cargo), r.activo, r.es_privado]);
    await recargarRecibos(page);

    await lapiz(enTarjeta(page, 'Anuales', concepto));
    await expect(dialogoRecibo(page).locator('#concepto')).toHaveCount(0);
    await dialogoRecibo(page).locator('#importe_cargo').fill('12');
    await dialogoRecibo(page).getByRole('combobox', { name: 'Estado del cargo' }).click();
    await page.getByRole('option', { name: 'Cargado' }).click();
    await guardar(page);
    await expect(enTarjeta(page, 'Anuales', concepto)).toHaveCount(0);
    expect(await como(concepto)).toEqual([[`${ANTES}-12-10`, 'cargado', 10, 12, 1, 0]]);

    await lapiz(enTarjeta(page, 'Anuales', segundo));
    const interruptores = dialogoRecibo(page).getByRole('switch');
    await expect(interruptores).toHaveCount(2);
    await interruptores.nth(0).click();
    await interruptores.nth(1).click();
    await guardar(page);
    expect((await como(segundo)).map((r) => r.slice(4))).toEqual([[0, 1]]);
});

test('Un agrupado atrasado enseña sus datos sin dejar cambiarlos, y sus cargos se pagan (F-92)', async ({ paginaSesion: page }) => {
    const concepto = await crear(page, 'trimestral', [
        [`${ANTES}-09-10`, 'pendiente', 1],
        [`${ANTES}-12-10`, 'pendiente', 1]
    ]);
    await recargarRecibos(page);
    const fila = enTarjeta(page, 'Trimestrales', concepto);

    await lapiz(fila);
    for (const campo of camposRecibo(page)) await expect(campo).toBeDisabled();
    await expect(dialogoRecibo(page).getByText(NOTA_CERRADO)).toBeVisible();
    await dialogoRecibo(page).getByRole('button', { name: 'Cancelar' }).click();

    await fila.locator('button[aria-expanded]').click();
    await cargosAbiertos(page).first().locator('button:has(.pi-pencil)').click();
    await expect(dialogoRecibo(page).getByRole('switch')).toHaveCount(0);
    await dialogoRecibo(page).getByRole('combobox', { name: 'Estado del cargo' }).click();
    await page.getByRole('option', { name: 'Cargado' }).click();
    await guardar(page);
    expect((await enBase(page, concepto)).map((c) => c[1])).toEqual(['cargado', 'pendiente']);
});

test('No se crea un recibo de un año anterior: la pantalla avisa y no envía nada (F-92)', async ({ paginaSesion: page }) => {
    const enviados = [];
    page.on('request', (peticion) => peticion.method() === 'POST' && peticion.url().endsWith('/api/recibos') && enviados.push(peticion.url()));
    await page.getByRole('button', { name: 'Nuevo' }).click();
    const dialogo = dialogoRecibo(page);
    for (const [campo, opcion] of [
        ['#periodicidad', page.getByRole('option', { name: 'Anual' })],
        ['#cuenta', page.getByRole('option').first()],
        ['#categoria', page.getByRole('option').first()]
    ]) {
        await dialogo.locator(campo).click();
        await opcion.click();
    }
    await dialogo.locator('#importe').fill('10');
    await dialogo.locator('#fecha input').fill(`10/12/${ANTES}`);
    await page.keyboard.press('Tab');
    await dialogo.locator('#concepto').fill('e2e_no_se_crea');
    await dialogo.getByRole('button', { name: 'Guardar' }).click();
    await expect(page.getByText(`No se puede crear un recibo de ${ANTES}: ese ejercicio está cerrado.`)).toBeVisible();
    expect(enviados).toEqual([]);
});
