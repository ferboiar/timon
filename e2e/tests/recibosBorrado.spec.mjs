/**
 * Recibos: diálogo de borrado (F-31) y selección y borrado múltiple (U-22).
 * ======================================================================
 *
 * Deducciones:
 * - `src/router/index.js`: ruta `/pages/bills` (componente `ListBills.vue`).
 * - `ListBills.vue`: toolbar con «Nuevo» y, en cada fila (`table tbody tr`), un botón con
 *   `pi-trash` que llama a `confirmDeleteBill`; el diálogo es `header="Confirmar"` con
 *   «No» y «Sí» y el texto que compone `borradoRecibos.js`: por el cargo o por el recibo entero (U-38).
 * - `ListBills.vue` (U-22): cada tarjeta enlaza su propia selección (`selectedAnualBills`,
 *   `selectedMonthlyBills`, …) y el botón «Borrar» de la barra reúne las cuatro y abre
 *   `deleteSelectedBillsDialog` («¿Seguro que quieres borrar los recibos seleccionados?»).
 *   La columna de selección solo se pinta tras activar «Multiselección» en el menú de la tarjeta.
 * - `src/service/BillService.js`: `deleteBill(id, fecha, periodicidad)` llama a
 *   `DELETE /api/recibos/:id`; la fila agrupada de mensuales no lleva `fecha`, así que se borra
 *   el recibo completo.
 *
 * El primer caso (F-31) **no crea ni borra nada**: abre el diálogo del primer recibo visible y
 * pulsa «No». Antes de F-31 el diálogo usaba `bill.name`, un campo inexistente, así que el nombre
 * salía vacío. Si no hay filas en el año en curso, el test se omite con un motivo explícito.
 *
 * El segundo caso (U-22) crea un `e2e_anual_AAAAMMDD_HHMMSS` y un `e2e_mensual_AAAAMMDD_HHMMSS`,
 * comprueba que las dos tarjetas mantienen selecciones independientes, que cancelar el borrado
 * múltiple no envía ninguna petición y que confirmarlo borra los dos recibos; limpieza por API en
 * `afterEach`. No se toca ningún otro dato.
 *
 * El último bloque (U-38, U-39) crea recibos `e2e_…` inactivos y anuales con varios cargos y comprueba qué se pide, qué
 * se impide, qué queda en la base y qué queda en pantalla y en la selección. Los dos últimos casos (U-41) generan el año
 * siguiente de un recibo y borran los dos a la vez, del más reciente al más antiguo.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, peticionApi, reenviarALocal } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';
import { SIN_CONEXION, pasarAlAnioAnterior } from './helpers/ejercicioCerrado.mjs';
import { abrirAjustes, exigirBaseDePrueba, urlDe } from './helpers/timon.mjs';
import { abrirFila, abrirRecibos, dialogoConfirmar, filas, filtrar, permitirPagados, recargarRecibos, tarjeta } from './helpers/ui.mjs';

test.describe('Recibos: diálogo de borrado (F-31)', () => {
    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en el diálogo de borrado de recibos');
        }
    });

    test('el diálogo muestra el concepto del recibo y no un nombre vacío', async ({ paginaSesion: page }) => {
        // Los recibos llegan por API después de pintar la pantalla: se espera la respuesta
        const recibos = page.waitForResponse((r) => r.url().includes('/api/recibos') && r.request().method() === 'GET');

        await page.goto(urlDe('/pages/bills'), { waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('button', { name: 'Nuevo' })).toBeVisible();
        await recibos.catch(() => {});

        const filas = page.locator('table tbody tr').filter({ has: page.locator('button:has(.pi-trash)') });

        // Se espera a la primera fila; si no aparece, se omite con el motivo a la vista
        await expect(filas.first())
            .toBeVisible()
            .catch(() => {});
        test.skip((await filas.count()) === 0, 'No hay recibos visibles en el año en curso');

        const fila = filas.first();

        const primeraCelda = (await fila.locator('td').first().innerText()).trim();

        await fila.locator('button:has(.pi-trash)').first().click();

        const dialogo = page.getByRole('dialog', { name: 'Confirmar' });
        await expect(dialogo).toBeVisible();

        const texto = (await dialogo.innerText()).replace(/\s+/g, ' ').trim();

        // F-31: hay un nombre detrás de «el recibo» y no es un campo ausente
        // Una fila de Anuales es un cargo; una agrupada, el recibo entero (U-38)
        expect(texto).toMatch(/borrar el (cargo del \S+ del recibo|recibo) «\S{2,}»/i);
        expect(texto.toLowerCase()).not.toContain('undefined');
        expect(texto.toLowerCase()).not.toContain('null');

        // Y coincide con el concepto de la fila, sin depender de mayúsculas
        if (primeraCelda && !/\d/.test(primeraCelda)) {
            expect(texto.toLowerCase()).toContain(primeraCelda.toLowerCase());
        }

        await dialogo.getByRole('button', { name: 'No' }).click();
        await expect(dialogo).toBeHidden();
    });
});

/** Formatos exactos de los datos que crea el caso U-22. */
const PATRON_ANUAL = /^e2e_anual_\d{8}_\d{6}$/;
const PATRON_MENSUAL = /^e2e_mensual_\d{8}_\d{6}$/;

/** Estado del test en curso, para la limpieza segura de `afterEach`. */
let estado = {};
const registro = crearRegistro();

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
}

test.describe('Recibos: selección de anuales y mensuales y borrado múltiple (U-22)', () => {
    test.beforeEach(async ({ paginaSesion: page }) => {
        const anual = await nombre('e2e_anual', LIMITES.recibos);
        const mensual = await nombre('e2e_mensual', LIMITES.recibos);
        registro.recibo(anual);
        registro.recibo(mensual);
        estado = {
            api: null,
            anio: null,
            anual,
            mensual
        };

        expect(estado.anual).toMatch(PATRON_ANUAL);
        expect(estado.mensual).toMatch(PATRON_MENSUAL);

        // El año y el origen de la API salen del propio listado de la pantalla.
        const { api, anio } = await abrirRecibos(page);

        estado.api = api;
        estado.anio = anio;
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en la selección y el borrado múltiple (U-22)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('las tablas de anuales y mensuales conservan su selección y la barra borra las dos', async ({ paginaSesion: page }) => {
        await crearRecibo(page, { ...estado, concepto: estado.anual, periodicidad: 'anual' });
        await crearRecibo(page, { ...estado, concepto: estado.mensual, periodicidad: 'mensual' });
        await recargarRecibos(page);

        const borrarBarra = page.getByRole('button', { name: 'Borrar', exact: true });

        await expect(borrarBarra).toBeDisabled();

        // Anuales: la columna de selección se activa desde el menú y la fila se marca
        const tablaAnual = tarjeta(page, 'Anuales');

        await filtrar(tablaAnual, estado.anual);
        await activarMultiseleccion(page, 'Anuales');

        const filaAnual = filas(tablaAnual, { conBorrado: true }).filter({ hasText: estado.anual }).first();

        await expect(filaAnual).toBeVisible();
        await filaAnual.locator('td').first().click();
        await expect(filaAnual).toHaveAttribute('data-p-selected', 'true');
        await expect(borrarBarra).toBeEnabled();

        // Mensuales: su propia selección no altera la de anuales
        const tablaMensual = tarjeta(page, 'Mensuales');

        await filtrar(tablaMensual, estado.mensual);
        await activarMultiseleccion(page, 'Mensuales');

        const filaMensual = filas(tablaMensual, { conBorrado: true }).filter({ hasText: estado.mensual }).first();

        await expect(filaMensual).toBeVisible();
        await filaMensual.locator('td').first().click();
        await expect(filaMensual).toHaveAttribute('data-p-selected', 'true');
        await expect(filaAnual).toHaveAttribute('data-p-selected', 'true');

        // Desmarcar la mensual tampoco toca la anual
        await filaMensual.locator('td').first().click();
        await expect(filaMensual).not.toHaveAttribute('data-p-selected', 'true');
        await expect(filaAnual).toHaveAttribute('data-p-selected', 'true');

        // Se vuelve a marcar para borrar las dos desde la barra
        await filaMensual.locator('td').first().click();
        await expect(filaMensual).toHaveAttribute('data-p-selected', 'true');

        // Cancelar no envía ninguna petición y conserva la selección
        let borrados = 0;
        const contarBorrados = (peticion) => {
            if (peticion.method() === 'DELETE' && peticion.url().includes('/api/recibos/')) borrados += 1;
        };

        page.on('request', contarBorrados);

        await borrarBarra.click();

        const dialogo = dialogoConfirmar(page, 'recibos seleccionados');

        await expect(dialogo).toBeVisible();
        await dialogo.getByRole('button', { name: 'No' }).click();
        await expect(dialogo).toBeHidden();

        page.off('request', contarBorrados);
        expect(borrados, 'cancelar el borrado múltiple no debe enviar ninguna petición').toBe(0);
        await expect(filaAnual).toHaveAttribute('data-p-selected', 'true');
        await expect(filaMensual).toHaveAttribute('data-p-selected', 'true');

        // Confirmar borra los dos recibos seleccionados
        const estadosBorrado = [];
        const recoger = (respuesta) => {
            if (respuesta.request().method() === 'DELETE' && respuesta.url().includes('/api/recibos/')) estadosBorrado.push(respuesta.status());
        };

        page.on('response', recoger);

        await borrarBarra.click();

        const dialogoFinal = dialogoConfirmar(page, 'recibos seleccionados');

        await expect(dialogoFinal).toBeVisible();
        await dialogoFinal.getByRole('button', { name: 'Sí' }).click();

        await expect.poll(() => estadosBorrado.length).toBe(2);
        page.off('response', recoger);
        expect(estadosBorrado.every((codigo) => codigo === 200)).toBe(true);

        await expect(page.getByText('Recibos eliminados')).toBeVisible();
        await expect(filaAnual).toHaveCount(0);
        await expect(filaMensual).toHaveCount(0);
        await expect.poll(() => idsDelConcepto(page, { ...estado, concepto: estado.anual, periodicidad: 'anual' })).toEqual([]);
        await expect.poll(() => idsDelConcepto(page, { ...estado, concepto: estado.mensual, periodicidad: 'mensual' })).toEqual([]);
    });
});

test.describe('Recibos: borrar lo que se dice y dejar la lista al día (U-38, U-39)', () => {
    const ANIO = new Date().getFullYear();
    const ANTES = ANIO - 1;
    let api;
    let borrados = [];
    let limpiezas = [];
    const anotar = (peticion) => {
        if (peticion.method() === 'POST' && peticion.url().endsWith('/limpiar-sin-pagar')) limpiezas.push(peticion.postDataJSON().cargos.map((c) => [c.fecha, c.estado]));
        if (peticion.method() === 'DELETE' && peticion.url().includes('/api/recibos/')) borrados.push(new URL(peticion.url()).searchParams);
    };

    test.beforeEach(async ({ paginaSesion: page }) => {
        ({ api } = await abrirRecibos(page));
        borrados = [];
        limpiezas = [];
        page.on('request', anotar);
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        page.off('request', anotar);
        if (testInfo.status !== testInfo.expectedStatus) await adjuntarDiagnostico(testInfo, page, 'fallo al borrar recibos (U-38, U-39)');
        await registro.limpiar(clienteDePagina(page, api));
    });

    /**
     * Crea un recibo con sus cargos `[fecha, estado, activo]` y devuelve su id. Manda el `activo` del primero (DC-118).
     * Uno del año anterior se crea en este y se pasa al suyo en la base de pruebas (DC-119).
     */
    const crear = async (page, concepto, periodicidad, cargos) => {
        const cerrado = cargos[0][0].startsWith(String(ANTES));
        test.skip(cerrado && !process.env.E2E_DB_CONFIG, SIN_CONEXION);
        registro.recibo(concepto);
        const categoria = (await listadoApi(page, api, '/api/categorias'))[0].nombre;
        const cuenta_id = (await listadoApi(page, api, '/api/cuentas'))[0].id;
        const previos = new Set((await listadoApi(page, api, '/api/recibos')).map((r) => r.id));
        const cargo = cargos.map(([fecha, estado = 'pendiente', activo = 0]) => ({ fecha: cerrado ? ANIO + fecha.slice(4) : fecha, estado, comentario: '', activo }));
        const alta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo: { concepto, periodicidad, importe: 10, categoria, cuenta_id, modoFechas: 'manual', cargo } });
        expect(alta.status, alta.texto).toBe(201);
        const { id } = (await listadoApi(page, api, '/api/recibos')).find((r) => !previos.has(r.id));
        if (cerrado) await pasarAlAnioAnterior(id);

        return id;
    };
    const fechas = async (page, id) =>
        (await listadoApi(page, api, '/api/recibos'))
            .filter((r) => r.id === id)
            .map((r) => r.fecha)
            .sort();
    const enTarjeta = (page, titulo, concepto) =>
        tarjeta(page, titulo)
            .locator('table tbody tr')
            .filter({ hasText: new RegExp(concepto, 'i') });
    const papelera = (fila) => fila.locator('button:has(.pi-trash)').first().click();
    const confirmar = async (page, pregunta) => {
        const dialogo = dialogoConfirmar(page, pregunta);
        await expect(dialogo).toBeVisible();
        await dialogo.getByRole('button', { name: 'Sí' }).click();
    };

    test('Inactivos: una fila por recibo con su año, y la papelera borra ese recibo entero', async ({ paginaSesion: page }) => {
        const concepto = await nombre('e2e_bimestral', LIMITES.recibos);
        const viejo = await crear(page, concepto, 'bimestral', [[`${ANTES}-02-10`], [`${ANTES}-04-10`]]);
        const nuevo = await crear(page, concepto, 'bimestral', [[`${ANIO}-02-10`], [`${ANIO}-04-10`], [`${ANIO}-06-10`]]);
        await recargarRecibos(page);

        const filasInactivas = enTarjeta(page, 'Inactivos', concepto);
        await expect(filasInactivas).toHaveCount(2);
        const delAnio = (anio) => filasInactivas.filter({ has: page.getByRole('cell', { name: String(anio), exact: true }) });
        await expect(delAnio(ANTES)).toHaveCount(1);

        // El del año anterior enseña sus datos sin dejar cambiarlos (DC-119)
        const dialogo = page.getByRole('dialog', { name: 'Detalle del recibo' });
        await delAnio(ANTES).locator('button:has(.pi-pencil)').click();
        await expect(dialogo.locator('#importe')).toBeDisabled();
        await dialogo.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dialogo).toBeHidden();

        // El lápiz de la otra fila edita su propio recibo y envía el mismo cargo que antes
        await delAnio(ANIO).locator('button:has(.pi-pencil)').click();
        await dialogo.locator('#importe').fill('25');
        const [guardado] = await Promise.all([page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/recibos')), dialogo.getByRole('button', { name: 'Guardar' }).click()]);
        await expect(dialogo).toBeHidden();
        const enviado = guardado.postDataJSON();
        expect([enviado.id, enviado.importe, enviado.cargo.filter((c) => c.id).map((c) => [c.fecha, c.activo])]).toEqual([nuevo, 25, [[`${ANIO}-02-10`, 0]]]);

        await papelera(delAnio(ANIO));
        await confirmar(page, `borrar el recibo «${concepto}» (${ANIO}) con sus 3 cargos?`);
        await expect(page.getByText('Recibo eliminado', { exact: true })).toBeVisible();
        await expect(filasInactivas).toHaveCount(1);
        await expect(delAnio(ANTES)).toHaveCount(1);
        // Va por la ruta que nunca borra un pagado (F-89)
        expect([borrados, limpiezas]).toEqual([[], [['02', '04', '06'].map((mes) => [`${ANIO}-${mes}-10`, 'pendiente'])]]);
        expect([await fechas(page, nuevo), await fechas(page, viejo)]).toEqual([[], [`${ANTES}-02-10`, `${ANTES}-04-10`]]);
    });

    test('Inactivos: dice por qué no se puede borrar y no envía nada', async ({ paginaSesion: page }) => {
        const reactivado = await nombre('e2e_bimestral', LIMITES.recibos);
        const id = await crear(page, reactivado, 'bimestral', [[`${ANIO}-02-10`], [`${ANIO}-04-10`]]);
        const pendiente = await nombre('e2e_trimestral', LIMITES.recibos);
        await crear(page, pendiente, 'trimestral', [[`${ANTES}-03-10`], [`${ANTES}-06-10`]]);
        await recargarRecibos(page);

        // Otra persona lo reactiva con la lista ya cargada
        const { categoria, cuenta_id } = (await listadoApi(page, api, '/api/recibos')).find((r) => r.id === id);
        const cuerpo = { id, concepto: reactivado, periodicidad: 'bimestral', importe: 10, categoria, cuenta_id, modoFechas: 'manual', cargo: [{ id: null, fecha: null, activo: 1 }] };
        expect((await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo })).status).toBe(201);
        await papelera(enTarjeta(page, 'Inactivos', reactivado));
        await expect(page.getByText('Tiene 2 cargos activos. Edítalo y desactívalo entero antes de borrarlo.', { exact: true })).toBeVisible();
        await expect(dialogoConfirmar(page)).toBeHidden();

        // Si la consulta previa falla, tampoco se pregunta
        const TODOS = /\/api\/recibos$/;
        await page.route(TODOS, (ruta) => ruta.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'fallo simulado' }) }));
        await papelera(enTarjeta(page, 'Inactivos', pendiente));
        await expect(page.getByText('No se ha podido comprobar el recibo, así que no se borra: fallo simulado')).toBeVisible();
        await expect(dialogoConfirmar(page)).toBeHidden();
        await page.unroute(TODOS);
        expect([borrados, limpiezas]).toEqual([[], []]);
    });

    const goma = (fila) => fila.getByRole('button', { name: 'Limpiar cargos sin pagar' });
    const papeleraDe = (fila) => fila.getByRole('button', { name: 'Borrar recibo' });

    test('Inactivos: limpiar borra lo no pagado, conserva los pagados y lo dice antes y después (F-89)', async ({ paginaSesion: page }) => {
        const concepto = await nombre('e2e_trimestral', LIMITES.recibos);
        const id = await crear(page, concepto, 'trimestral', [[`${ANIO}-03-10`, 'cargado'], [`${ANIO}-06-10`, 'cargado'], [`${ANIO}-09-10`, 'rechazado'], [`${ANIO}-12-10`]]);
        const c = String(ANIO).slice(-2);
        await recargarRecibos(page);

        const fila = enTarjeta(page, 'Inactivos', concepto);
        await expect(papeleraDe(fila)).toHaveCount(0);
        const agrupada = enTarjeta(page, 'Trimestrales', concepto);

        await goma(fila).click();
        const dialogo = dialogoConfirmar(page, `limpiar el recibo «${concepto}» (${ANIO})? Se borrarán 2 cargos sin pagar (de sep-${c} a dic-${c}) y se conservarán 2 pagados (de mar-${c} a jun-${c}). No se puede deshacer.`);
        await expect(dialogo).toContainText(`Se borrará 1 cargo rechazado (sep-${c}), que sigue debiéndose.`);
        await dialogo.getByRole('button', { name: 'Sí' }).click();
        await expect(page.getByText(`Se han borrado 2 cargos sin pagar y se han conservado 2 pagados (de mar-${c} a jun-${c}). El recibo no se creará en los años siguientes.`)).toBeVisible();
        expect(await fechas(page, id)).toEqual([`${ANIO}-03-10`, `${ANIO}-06-10`]);

        // Sigue en «Inactivos», solo con el lápiz, y en su periodicidad no se le pueden añadir fechas
        await expect(fila).toContainText('Solo pagados');
        await expect(fila.getByRole('button')).toHaveCount(1);
        const anadir = agrupada.getByRole('button', { name: 'Reactívalo para añadir fechas' });
        await expect(anadir).toHaveCount(2);
        for (const i of [0, 1]) await expect(anadir.nth(i)).toBeDisabled();
        await agrupada.locator('span:has(> button .pi-calendar)').hover();
        await expect(page.getByRole('tooltip')).toHaveText('Reactívalo para añadir fechas');

        // Al reactivarlo vuelve a copiarse cada año y se le pueden añadir
        await fila.locator('button:has(.pi-pencil)').click();
        const detalle = page.getByRole('dialog', { name: 'Detalle del recibo' });
        await detalle.getByRole('switch').first().click();
        await detalle.getByRole('button', { name: 'Guardar' }).click();
        await expect(page.getByText('Recibo reactivado. Volverá a crearse cada año. Revisa si le faltan fechas.')).toBeVisible();
        await expect(fila).toHaveCount(0);
        await expect(agrupada.getByRole('button', { name: 'Generar nuevas fechas' })).toBeEnabled();
        expect((await listadoApi(page, api, '/api/recibos')).find((r) => r.id === id).replicar).toBe(1);
        expect(borrados).toEqual([]);
    });

    test('Inactivos: si alguien paga con el aviso abierto, no se limpia nada; uno de otro año reactivado no se replica (F-89)', async ({ paginaSesion: page }) => {
        const concepto = await nombre('e2e_trimestral', LIMITES.recibos);
        const id = await crear(page, concepto, 'trimestral', [[`${ANTES}-03-10`, 'cargado'], [`${ANTES}-06-10`], [`${ANTES}-09-10`]]);
        await recargarRecibos(page);
        const fila = enTarjeta(page, 'Inactivos', concepto);
        await goma(fila).click();
        await expect(dialogoConfirmar(page, 'Se borrarán 2 cargos sin pagar')).toBeVisible();

        const filasApi = (await listadoApi(page, api, '/api/recibos')).filter((r) => r.id === id);
        const [r] = filasApi;
        const pago = filasApi.find((x) => x.fecha === `${ANTES}-06-10`);
        const cuerpo = { id, concepto, periodicidad: 'trimestral', importe: 10, categoria: r.categoria, cuenta_id: r.cuenta_id, modoFechas: 'manual', cargo: [{ id: pago.fc_id, fecha: pago.fecha, estado: 'cargado', comentario: '', activo: 0 }] };
        expect((await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo })).status).toBe(201);

        await dialogoConfirmar(page).getByRole('button', { name: 'Sí' }).click();
        await expect(page.getByText('El recibo ha cambiado. Revisa los cargos y vuelve a intentarlo.', { exact: true })).toBeVisible();
        await expect(dialogoConfirmar(page)).toBeHidden();
        expect(await fechas(page, id)).toHaveLength(3);

        // La lista ya está al día: al volver a intentarlo cuenta el pago nuevo
        await goma(fila).click();
        await confirmar(page, 'Se borrará 1 cargo sin pagar');
        await expect(page.getByText('Se ha borrado 1 cargo sin pagar y se han conservado 2 pagados', { exact: false })).toBeVisible();

        await fila.locator('button:has(.pi-pencil)').click();
        const detalle = page.getByRole('dialog', { name: 'Detalle del recibo' });
        await detalle.getByRole('switch').first().click();
        await detalle.getByRole('button', { name: 'Guardar' }).click();
        await expect(page.getByText('Recibo reactivado, pero no se creará en los años siguientes. Crea un recibo nuevo para este año.')).toBeVisible();
        expect((await listadoApi(page, api, '/api/recibos')).find((x) => x.id === id).replicar).toBe(0);
    });

    test('Inactivos: un recibo con otro posterior indica cuál hay que borrar antes', async ({ paginaSesion: page }) => {
        const concepto = await nombre('e2e_gen_rec', LIMITES.recibos);
        // Se genera el siguiente mientras está activo, porque uno inactivo no se copia (DC-102), y después se desactiva
        const id = await crear(page, concepto, 'bimestral', [
            [`${ANTES}-02-10`, 'pendiente', 1],
            [`${ANTES}-04-10`, 'pendiente', 1]
        ]);
        await abrirAjustes(page, 'Base de Datos');
        await exigirBaseDePrueba(page);
        expect((await peticionApi(page, api, { metodo: 'POST', ruta: '/api/ajustes/recibos/generar-anio', cuerpo: { simular: false } })).status).toBe(200);
        const r = (await listadoApi(page, api, '/api/recibos')).find((x) => x.id === id);
        const cuerpo = { id, concepto, periodicidad: 'bimestral', importe: 10, categoria: r.categoria, cuenta_id: r.cuenta_id, modoFechas: 'manual', cargo: [{ id: null, fecha: null, activo: 0 }] };
        expect((await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo })).status).toBe(201);

        await abrirRecibos(page);
        const fila = enTarjeta(page, 'Inactivos', concepto).filter({ has: page.getByRole('cell', { name: String(ANTES), exact: true }) });
        await papelera(fila);
        await expect(page.getByText(`No se puede borrar «${concepto}» (${ANTES}): ya existe el de ${ANIO}. Borra antes el de ${ANIO}.`, { exact: true })).toBeVisible();
        expect(borrados).toEqual([]);
    });

    test('con el interruptor de DC-21 avisa de los pagados que se pierden, en Inactivos, agrupados y selección', async ({ paginaSesion: page }) => {
        const inactivo = await nombre('e2e_bimestral', LIMITES.recibos);
        const idInactivo = await crear(page, inactivo, 'bimestral', [[`${ANIO}-02-10`, 'cargado'], [`${ANIO}-04-10`, 'cargado'], [`${ANIO}-06-10`]]);
        const agrupado = await nombre('e2e_trimestral', LIMITES.recibos);
        const idAgrupado = await crear(page, agrupado, 'trimestral', [
            [`${ANIO}-03-10`, 'cargado', 1],
            [`${ANIO}-12-10`, 'pendiente', 1]
        ]);
        const c = String(ANIO).slice(-2);
        await recargarRecibos(page);

        // Sin el interruptor, el recibo agrupado se pregunta sin ese aviso y el servidor lo rechaza
        await papelera(enTarjeta(page, 'Trimestrales', agrupado));
        await expect(dialogoConfirmar(page, 'con sus 2 cargos?')).toBeVisible();
        await expect(page.getByText(/Se perder/)).toHaveCount(0);
        await dialogoConfirmar(page).getByRole('button', { name: 'No' }).click();

        await permitirPagados(page);
        // En «Inactivos» se ofrecen las dos: limpiar sigue conservando los pagados
        await goma(enTarjeta(page, 'Inactivos', inactivo)).click();
        await expect(dialogoConfirmar(page, 'se conservarán 2 pagados')).toBeVisible();
        await expect(page.getByText(/Se perder/)).toHaveCount(0);
        await dialogoConfirmar(page).getByRole('button', { name: 'No' }).click();
        await papelera(enTarjeta(page, 'Inactivos', inactivo));
        await confirmar(page, `Se perderán 2 cargos pagados (de feb-${c} a abr-${c}).`);
        await expect(enTarjeta(page, 'Inactivos', inactivo)).toHaveCount(0);

        await activarMultiseleccion(page, 'Trimestrales');
        await enTarjeta(page, 'Trimestrales', agrupado).locator('td').first().click();
        await page.getByRole('button', { name: 'Borrar', exact: true }).click();
        await expect(dialogoConfirmar(page, 'recibos seleccionados')).toContainText(`Se perderá 1 cargo pagado (mar-${c}).`);
        await dialogoConfirmar(page).getByRole('button', { name: 'No' }).click();

        await papelera(enTarjeta(page, 'Trimestrales', agrupado));
        await confirmar(page, `Se perderá 1 cargo pagado (mar-${c}).`);
        await expect(enTarjeta(page, 'Trimestrales', agrupado)).toHaveCount(0);
        expect([await fechas(page, idInactivo), await fechas(page, idAgrupado)]).toEqual([[], []]);
    });

    test('un cargo que ya no existe: avisa y la lista se recarga sola, también en Inactivos', async ({ paginaSesion: page }) => {
        const mensual = await nombre('e2e_mensual', LIMITES.recibos);
        const id = await crear(page, mensual, 'mensual', [
            [`${ANIO}-11-10`, 'pendiente', 1],
            [`${ANIO}-12-10`, 'pendiente', 1]
        ]);
        const inactivo = await nombre('e2e_bimestral', LIMITES.recibos);
        const idInactivo = await crear(page, inactivo, 'bimestral', [[`${ANIO}-02-10`]]);
        await recargarRecibos(page);
        await enTarjeta(page, 'Mensuales', mensual).locator('button[aria-expanded]').click();
        const cargos = page.locator('tr.p-datatable-row-expansion table tbody tr:has(.pi-trash)');
        await expect(cargos).toHaveCount(2);

        // Otra persona borra el cargo y el recibo inactivo
        for (const ruta of [`/api/recibos/${id}?fecha=${ANIO}-11-10`, `/api/recibos/${idInactivo}`]) expect((await peticionApi(page, api, { metodo: 'DELETE', ruta })).status).toBe(200);
        await papelera(cargos.first());
        await confirmar(page, `borrar el cargo del 10/11/${String(ANIO).slice(-2)} del recibo «${mensual}»?`);
        await expect(page.getByText('Error al eliminar el cargo: El recibo no tiene ningún cargo en esa fecha.')).toBeVisible();
        await expect(cargos).toHaveCount(1);
        await expect(enTarjeta(page, 'Inactivos', inactivo)).toHaveCount(0);
        await dialogoConfirmar(page).getByRole('button', { name: 'No' }).click();

        await papelera(cargos.first());
        await confirmar(page, 'borrar el cargo del 10/12/');
        await expect(page.getByText('Cargo eliminado', { exact: true })).toBeVisible();
        await expect(enTarjeta(page, 'Mensuales', mensual)).toHaveCount(0);
    });

    test('Anuales: marca solo el cargo pulsado y deja seleccionado lo que falla', async ({ paginaSesion: page }) => {
        const marcadas = (filasTabla) => filasTabla.evaluateAll((nodos) => nodos.map((n) => n.getAttribute('data-p-selected')));
        const borrarSeleccion = async () => {
            await page.getByRole('button', { name: 'Borrar', exact: true }).click();
            await confirmar(page, 'recibos seleccionados');
        };
        const concepto = await nombre('e2e_anual', LIMITES.recibos);
        const libre = await crear(page, concepto, 'anual', [
            [`${ANIO}-09-10`, 'pendiente', 1],
            [`${ANIO}-10-10`, 'pendiente', 1],
            [`${ANIO}-11-10`, 'pendiente', 1]
        ]);
        const cerrado = await crear(page, concepto, 'anual', [[`${ANTES}-12-10`, 'pendiente', 1]]);
        await recargarRecibos(page);
        await activarMultiseleccion(page, 'Anuales');
        const filasAnual = enTarjeta(page, 'Anuales', concepto);
        await expect(filasAnual).toHaveCount(4);
        const deFecha = (texto) => filasAnual.filter({ hasText: texto });
        const [sep, oct, nov, dic] = [
            ['09', ANIO],
            ['10', ANIO],
            ['11', ANIO],
            ['12', ANTES]
        ].map(([mes, anio]) => `10/${mes}/${String(anio).slice(-2)}`);

        await deFecha(nov).locator('td').first().click();
        expect(await marcadas(deFecha(nov))).toEqual(['true']);
        for (const otro of [sep, oct]) expect(await marcadas(deFecha(otro))).toEqual(['false']);

        // El de diciembre se paga y queda cerrado: falla y sigue marcado
        for (const otro of [sep, oct, dic]) await deFecha(otro).locator('td').first().click();
        expect(await marcadas(filasAnual)).toEqual(['true', 'true', 'true', 'true']);
        const fila = (await listadoApi(page, api, '/api/recibos')).find((r) => r.id === cerrado);
        const pagar = {
            id: cerrado,
            concepto,
            periodicidad: 'anual',
            importe: 10,
            categoria: fila.categoria,
            cuenta_id: fila.cuenta_id,
            modoFechas: 'manual',
            cargo: [{ id: fila.fc_id, fecha: fila.fecha, estado: 'cargado', comentario: '', activo: 1 }]
        };
        expect((await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo: pagar })).status).toBe(201);

        await borrarSeleccion();
        await expect(
            page.getByText(`Borrados 3 de 4. «${concepto}»: Un cargo pagado solo se puede borrar durante el mes en que vence. Para hacerlo ahora, activa «Permitir editar/borrar recibos pagados» en Ajustes › Administrar recibos.`)
        ).toBeVisible();
        expect(borrados.map((b) => b.get('fecha')).sort()).toEqual([`${ANTES}-12-10`, `${ANIO}-09-10`, `${ANIO}-10-10`, `${ANIO}-11-10`]);
        await expect(dialogoConfirmar(page)).toBeHidden();
        expect([await fechas(page, libre), await fechas(page, cerrado)]).toEqual([[], [`${ANTES}-12-10`]]);
        // El atrasado ya está pagado: no sale en el año en curso (DC-18) y no queda nada marcado que no se vea
        await expect(filasAnual).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Borrar', exact: true })).toBeDisabled();
    });

    test('mover un cargo a la fecha de otro se rechaza con su motivo, y a una fecha libre se guarda (F-98)', async ({ paginaSesion: page }) => {
        const concepto = await nombre('e2e_anual', LIMITES.recibos);
        const id = await crear(page, concepto, 'anual', [
            [`${ANIO}-10-10`, 'pendiente', 1],
            [`${ANIO}-11-10`, 'pendiente', 1]
        ]);
        await recargarRecibos(page);
        const anio = String(ANIO).slice(-2);
        const dialogo = await abrirFila(enTarjeta(page, 'Anuales', concepto).filter({ hasText: `10/10/${anio}` }), { page, titulo: 'Detalle del recibo' });
        const mover = async (dia) => {
            await dialogo.locator('#fecha input').fill(`${dia}/11/${ANIO}`);
            await dialogo.locator('#fecha input').press('Tab');
            await dialogo.getByRole('button', { name: 'Guardar' }).click();
        };

        await mover('10');
        await expect(page.getByText(`El recibo ya tiene un cargo el 10/11/${ANIO}.`)).toBeVisible();
        await expect(dialogo).toBeVisible();
        expect(await fechas(page, id)).toEqual([`${ANIO}-10-10`, `${ANIO}-11-10`]);

        await mover('12');
        await expect(dialogo).toBeHidden();
        expect(await fechas(page, id)).toEqual([`${ANIO}-11-10`, `${ANIO}-11-12`]);
    });

    test('un borrado múltiple a medias deja marcada solo la fila que ha fallado', async ({ paginaSesion: page }) => {
        const concepto = await nombre('e2e_trimestral', LIMITES.recibos);
        const conPagado = await crear(page, concepto, 'trimestral', [
            [`${ANIO}-03-10`, 'cargado', 1],
            [`${ANIO}-12-10`, 'pendiente', 1]
        ]);
        const libre = await crear(page, concepto, 'trimestral', [[`${ANIO}-12-11`, 'pendiente', 1]]);
        await recargarRecibos(page);
        await activarMultiseleccion(page, 'Trimestrales');
        const filasTabla = enTarjeta(page, 'Trimestrales', concepto);
        await expect(filasTabla).toHaveCount(2);
        for (const i of [0, 1]) await filasTabla.nth(i).locator('td').first().click();
        await page.getByRole('button', { name: 'Borrar', exact: true }).click();
        await confirmar(page, 'recibos seleccionados');

        await expect(page.getByText(`Borrados 1 de 2. «${concepto}»: No se puede borrar un recibo con cargos pagados.`)).toBeVisible();
        await expect(filasTabla).toHaveCount(1);
        await expect(filasTabla).toHaveAttribute('data-p-selected', 'true');
        expect([(await fechas(page, conPagado)).length, (await fechas(page, libre)).length]).toEqual([2, 0]);
    });

    /** Crea un trimestral del año anterior con un cargo pendiente, genera el del año en curso y marca los dos. */
    const marcarEncadenados = async (page) => {
        const concepto = await nombre('e2e_gen_rec', LIMITES.recibos);
        const viejo = await crear(page, concepto, 'trimestral', [[`${ANTES}-12-10`, 'pendiente', 1]]);
        await abrirAjustes(page, 'Base de Datos');
        await exigirBaseDePrueba(page);
        expect((await peticionApi(page, api, { metodo: 'POST', ruta: '/api/ajustes/recibos/generar-anio', cuerpo: { simular: false } })).status).toBe(200);
        const filasApi = await listadoApi(page, api, '/api/recibos');
        const nuevo = filasApi.find((r) => r.recibo_origen_id === viejo);
        // En diciembre también se genera el año que viene, que impediría borrar el del año en curso
        const siguiente = filasApi.find((r) => r.recibo_origen_id === nuevo.id);
        if (siguiente) expect((await peticionApi(page, api, { metodo: 'DELETE', ruta: `/api/recibos/${siguiente.id}` })).status).toBe(200);
        await abrirRecibos(page);
        await activarMultiseleccion(page, 'Trimestrales');
        const filasTabla = enTarjeta(page, 'Trimestrales', concepto);
        await expect(filasTabla).toHaveCount(2);
        for (const i of [0, 1]) await filasTabla.nth(i).locator('td').first().click();

        return { concepto, viejo, nuevo, filasTabla };
    };

    test('un recibo y el de su año siguiente: espera a borrar el reciente antes de pedir el antiguo (U-41)', async ({ paginaSesion: page }) => {
        const { viejo, nuevo, filasTabla } = await marcarEncadenados(page);
        const orden = [];
        // La respuesta del reciente se retrasa: así el orden no depende de la velocidad del servidor
        await page.route(/\/api\/recibos\/\d+/, async (ruta) => {
            if (ruta.request().method() !== 'DELETE') return ruta.fallback();
            const id = Number(new URL(ruta.request().url()).pathname.split('/').pop());
            orden.push(['pide', id]);
            const response = await reenviarALocal(ruta);
            if (id === nuevo.id) await new Promise((resolver) => setTimeout(resolver, 1000));
            orden.push(['responde', id]);
            await ruta.fulfill({ response });
        });
        await page.getByRole('button', { name: 'Borrar', exact: true }).click();
        await confirmar(page, 'recibos seleccionados');

        await expect.poll(() => orden.length).toBe(4);
        expect(orden).toEqual([
            ['pide', nuevo.id],
            ['responde', nuevo.id],
            ['pide', viejo],
            ['responde', viejo]
        ]);
        await expect(page.getByText('Recibos eliminados')).toBeVisible();
        await expect(filasTabla).toHaveCount(0);
        expect([await fechas(page, nuevo.id), await fechas(page, viejo)]).toEqual([[], []]);
    });

    test('si el reciente tiene pagados no se borra ninguno y el aviso da los dos motivos (U-41)', async ({ paginaSesion: page }) => {
        const { concepto, viejo, nuevo, filasTabla } = await marcarEncadenados(page);
        // Se paga por API con la pantalla ya abierta
        const { fc_id, fecha, categoria, cuenta_id } = nuevo;
        const pagar = { id: nuevo.id, concepto, periodicidad: 'trimestral', importe: 10, categoria, cuenta_id, modoFechas: 'manual', cargo: [{ id: fc_id, fecha, estado: 'cargado', comentario: '', activo: 1 }] };
        expect((await peticionApi(page, api, { metodo: 'POST', ruta: '/api/recibos', cuerpo: pagar })).status).toBe(201);
        const previas = [await fechas(page, nuevo.id), await fechas(page, viejo)];

        await page.getByRole('button', { name: 'Borrar', exact: true }).click();
        await confirmar(page, 'recibos seleccionados');
        const avisoFinal = page.getByRole('alert').filter({ hasText: 'Borrados 0 de 2.' });
        await expect(avisoFinal).toContainText('cargos pagados');
        await expect(avisoFinal).toContainText('años posteriores');
        expect([await fechas(page, nuevo.id), await fechas(page, viejo)]).toEqual(previas);
        await expect(filasTabla).toHaveCount(2);
        for (const i of [0, 1]) await expect(filasTabla.nth(i)).toHaveAttribute('data-p-selected', 'true');
    });
});
