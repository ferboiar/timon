/**
 * Interfaz de privacidad (`es_privado`) y su regla de propiedad (F-49, DC-75).
 * ======================================================================
 *
 * Deducciones (código de la rama):
 * - `src/composables/usePrivacidad.js`: el control se renderiza para un administrador siempre y,
 *   para `user`/`limited_user`, solo en los registros de los que son propietarios; en el alta, el
 *   creador es el propietario. Un `reader` no lo ve nunca.
 * - `src/components/PrivacidadToggle.vue`: `ToggleSwitch` con `inputId` (`es_privado` en el diálogo
 *   anual de Recibos, `es_privado_tb` en el de trimestrales/bimestrales/mensuales) y etiqueta en
 *   palabras. Cuando no se renderiza, no hay ningún elemento con ese id en el DOM.
 * - `src/views/pages/ListBills.vue`, `Advances.vue` y `Savings.vue`: la fila de privacidad va al final
 *   de los campos propios; el indicador es `i.pi.pi-lock` delante del concepto.
 * - El servidor es la autoridad (DC-75): un valor distinto sin ser propietario ni admin responde 403
 *   con `codigo = PRIVACIDAD_NO_PERMITIDA`; el valor igual se tolera pero no se escribe.
 *
 * Datos: plantel fijo (F4), recibos `e2e_priv_rec_*` / `e2e_priv_ina_*`, anticipos
 * `e2e_priv_ant_*` y ahorros `e2e_priv_aho_*`. Se borran en `afterEach` y `afterAll` (por API).
 */
import { test, expect, conPerfil } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { origenApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre as nombreE2E } from './helpers/datos.mjs';
import { urlDe } from './helpers/timon.mjs';
import { abrirFila, cerrarDialogos, fila as filaUi, filas as filasUi, filtrar, tarjeta } from './helpers/ui.mjs';

const ANIO = String(new Date().getFullYear());
const estado = { api: null };
const registro = crearRegistro();

/** Primer dato de la lista que necesita un alta. */
async function datosDeAlta(page) {
    const categorias = await peticionApi(page, estado.api, { metodo: 'GET', ruta: '/api/categorias' });
    const cuentas = await peticionApi(page, estado.api, { metodo: 'GET', ruta: '/api/cuentas' });

    expect(categorias.status).toBe(200);
    expect(cuentas.status).toBe(200);
    expect(Array.isArray(categorias.datos) && categorias.datos.length > 0, 'la base necesita categorías').toBe(true);
    expect(Array.isArray(cuentas.datos) && cuentas.datos.length > 0, 'la base necesita cuentas').toBe(true);

    return { categoria: categorias.datos[0].nombre, cuenta_id: cuentas.datos[0].id };
}

/** Crea un recibo (anual por defecto) del usuario que hace la petición. */
async function crearRecibo(page, etiqueta, esPrivado = false, periodicidad = 'anual') {
    const nombre = await nombreE2E(`e2e_priv_rec_${etiqueta}`, LIMITES.recibos, { marca: 'corta' });
    const { categoria, cuenta_id } = await datosDeAlta(page);

    const respuesta = await peticionApi(page, estado.api, {
        metodo: 'POST',
        ruta: '/api/recibos',
        cuerpo: { concepto: nombre, periodicidad, importe: 10, categoria, cuenta_id, fecha_inicial: `${ANIO}-12-31`, modoFechas: 'auto', cargo: [], es_privado: esPrivado ? 1 : 0 }
    });

    expect(respuesta.status, `alta de ${nombre}: ${respuesta.texto}`).toBe(201);

    const filas = await filasDeRecibo(page, nombre, periodicidad);
    expect(filas.length, `el recibo ${nombre} debe existir`).toBeGreaterThan(0);
    registro.recibo({ id: filas[0].id, concepto: nombre });

    return nombre;
}

/**
 * Crea un recibo con su único cargo inactivo: la pantalla lo muestra en la tarjeta «Inactivos»,
 * que no tiene buscador, así que el concepto debe ser único (lo es).
 */
async function crearReciboInactivo(page, etiqueta) {
    const nombre = await nombreE2E(`e2e_priv_ina_${etiqueta}`, LIMITES.recibos, { marca: 'corta' });
    const { categoria, cuenta_id } = await datosDeAlta(page);

    const respuesta = await peticionApi(page, estado.api, {
        metodo: 'POST',
        ruta: '/api/recibos',
        cuerpo: {
            concepto: nombre,
            periodicidad: 'anual',
            importe: 10,
            categoria,
            cuenta_id,
            modoFechas: 'manual',
            cargo: [{ fecha: `${ANIO}-12-31`, estado: 'pendiente', comentario: '', activo: 0 }],
            es_privado: 1
        }
    });

    expect(respuesta.status, `alta de ${nombre}: ${respuesta.texto}`).toBe(201);

    const filas = await filasDeRecibo(page, nombre, 'anual');
    expect(filas.length, `el recibo ${nombre} debe existir`).toBeGreaterThan(0);
    registro.recibo({ id: filas[0].id, concepto: nombre });

    return nombre;
}

async function filasDeRecibo(page, nombre, periodicidad = 'anual') {
    const respuesta = await peticionApi(page, estado.api, { metodo: 'GET', ruta: `/api/recibos?periodicidad=${periodicidad}&a%C3%B1o=${ANIO}` });
    expect(respuesta.status).toBe(200);

    return (respuesta.datos ?? []).filter((fila) => fila.concepto === nombre);
}

/** Abre el diálogo de edición del recibo anual desde su lápiz. */
async function abrirDialogoRecibo(page, nombre) {
    await page.goto(urlDe('/pages/bills'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await filtrar(page, nombre);

    const fila = filaUi(page, nombre);
    await expect(fila).toBeVisible({ timeout: 20_000 });

    return abrirFila(fila, { page, titulo: 'Detalle del recibo', timeout: 20_000 });
}

test.describe.serial('Privacidad y regla de propiedad (F-49, DC-75)', () => {
    // Cada caso abre contextos con login; el límite por defecto (60 s) no alcanza
    test.describe.configure({ timeout: 240_000 });

    test.beforeAll(async ({ paginaSesion: page }) => {
        estado.api = await origenApi(page);
    });

    test.afterAll(async ({ paginaSesion: page }) => {
        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en la privacidad (F-49, DC-75)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('el propietario marca su recibo desde el diálogo, se guarda y el candado queda en la tabla', async ({ conexion, paginaSesion: pageAdmin }) => {
        let nombre = null;
        await conPerfil(conexion, 'USER_A', async (page) => {
            nombre = await crearRecibo(page, 'marca');
        });

        await conPerfil(conexion, 'USER_A', async (page) => {
            const dialogo = await abrirDialogoRecibo(page, nombre);
            const control = dialogo.locator('#es_privado');

            await expect(control, 'el propietario ve el control').toHaveCount(1);
            await expect(control).not.toBeChecked();

            await control.click();
            await expect(control).toBeChecked();

            const [peticion] = await Promise.all([page.waitForRequest((r) => r.url().includes('/api/recibos') && r.method() === 'POST'), dialogo.getByRole('button', { name: 'Guardar' }).click()]);
            expect(peticion.postDataJSON().es_privado, 'el payload lleva la privacidad').toBe(1);

            await expect(dialogo).toBeHidden({ timeout: 20_000 });

            // Persistencia tras recargar y candado en la fila
            await page.reload({ waitUntil: 'domcontentloaded' });
            await filtrar(page, nombre);
            const fila = filaUi(page, nombre);
            await expect(fila).toBeVisible({ timeout: 20_000 });
            await expect(fila.locator('.pi-lock')).toHaveCount(1);
        });

        const filas = await filasDeRecibo(pageAdmin, nombre);
        expect(filas.length).toBeGreaterThan(0);
        expect(Number(filas[0].es_privado), 'el servidor guardó el valor').toBe(1);
    });

    test('otro user y un reader no ven el recibo privado, y el admin sí', async ({ conexion }) => {
        let nombre = null;
        await conPerfil(conexion, 'USER_A', async (page) => {
            nombre = await crearRecibo(page, 'oculto', true);
        });

        const noLoVe = async (clave) =>
            conPerfil(conexion, clave, async (page) => {
                await page.goto(urlDe('/pages/bills'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
                await expect(page.getByRole('table').first()).toBeVisible({ timeout: 20_000 });
                await filtrar(page, nombre);
                await expect(filasUi(page).filter({ hasText: nombre })).toHaveCount(0);
            });

        await noLoVe('USER_B');
        await noLoVe('READER');

        await conPerfil(conexion, 'ADMIN', async (page) => {
            const dialogo = await abrirDialogoRecibo(page, nombre);
            const control = dialogo.locator('#es_privado');

            await expect(control, 'el admin ve el control en un registro ajeno').toHaveCount(1);
            await expect(control).toBeChecked();
            await expect(dialogo.getByText('Privado: solo visible para admin y propietario')).toBeVisible();

            await control.click();
            const [peticion] = await Promise.all([page.waitForRequest((r) => r.url().includes('/api/recibos') && r.method() === 'POST'), dialogo.getByRole('button', { name: 'Guardar' }).click()]);
            expect(peticion.postDataJSON().es_privado).toBe(0);
        });

        // El otro user lo ve después de que el admin lo desmarque
        await conPerfil(conexion, 'USER_B', async (page) => {
            await page.goto(urlDe('/pages/bills'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await filtrar(page, nombre);
            await expect(filaUi(page, nombre)).toBeVisible({ timeout: 20_000 });
        });
    });

    test('el control no existe para el no propietario ni para el reader, y su edición no envía es_privado', async ({ conexion }) => {
        let nombre = null;
        await conPerfil(conexion, 'USER_A', async (page) => {
            nombre = await crearRecibo(page, 'ajeno');
        });

        await conPerfil(conexion, 'USER_B', async (page) => {
            const dialogo = await abrirDialogoRecibo(page, nombre);

            await expect(dialogo.locator('#es_privado'), 'el no propietario no ve el control').toHaveCount(0);
            await expect(dialogo.getByText('Compartido con los usuarios con acceso')).toHaveCount(0);

            // Editar el concepto sigue funcionando y la privacidad no viaja
            await dialogo.locator('#concepto').fill(`${nombre} b`);
            const [peticion] = await Promise.all([page.waitForRequest((r) => r.url().includes('/api/recibos') && r.method() === 'POST'), dialogo.getByRole('button', { name: 'Guardar' }).click()]);
            expect('es_privado' in peticion.postDataJSON(), 'la privacidad no viaja sin control').toBe(false);
        });

        await conPerfil(conexion, 'READER', async (page) => {
            const dialogo = await abrirDialogoRecibo(page, nombre);
            await expect(dialogo.locator('#es_privado'), 'el reader no ve el control').toHaveCount(0);
        });
    });

    test('DC-30: activar solo la privacidad guarda y no avisa de «Sin cambios»', async ({ conexion }) => {
        let nombre = null;
        await conPerfil(conexion, 'USER_A', async (page) => {
            nombre = await crearRecibo(page, 'dc30');
        });

        await conPerfil(conexion, 'USER_A', async (page) => {
            const dialogo = await abrirDialogoRecibo(page, nombre);
            await dialogo.locator('#es_privado').click();

            const [peticion] = await Promise.all([page.waitForRequest((r) => r.url().includes('/api/recibos') && r.method() === 'POST'), dialogo.getByRole('button', { name: 'Guardar' }).click()]);

            expect(peticion.postDataJSON().es_privado).toBe(1);
            await expect(page.locator('.p-toast-detail').filter({ hasText: 'No se ha cambiado nada.' })).toHaveCount(0);
        });
    });

    test('anticipos: el propietario marca y desmarca, y el no propietario no ve el control', async ({ conexion }) => {
        let nombre = null;
        await conPerfil(conexion, 'USER_A', async (page) => {
            nombre = await crearAnticipo(page, 'marca');
        });

        await conPerfil(conexion, 'USER_A', async (page) => {
            const dialogo = await abrirDialogoAnticipo(page, nombre);
            const control = dialogo.locator('#es_privado');

            await expect(control, 'el propietario ve el control').toHaveCount(1);
            await control.click();

            const [peticion] = await Promise.all([page.waitForRequest((r) => r.url().includes('/api/anticipos') && r.method() === 'POST'), dialogo.getByRole('button', { name: 'Guardar' }).click()]);
            expect(peticion.postDataJSON().es_privado).toBe(1);
            await expect(dialogo).toBeHidden({ timeout: 20_000 });

            await page.reload({ waitUntil: 'domcontentloaded' });
            await expect(page.locator('table tbody tr').filter({ hasText: nombre }).first().locator('.pi-lock')).toHaveCount(1);
        });

        await conPerfil(conexion, 'USER_B', async (page) => {
            await page.goto(urlDe('/pages/advances'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await expect(page.getByRole('table').first()).toBeVisible({ timeout: 20_000 });
            await expect(page.locator('table tbody tr').filter({ hasText: nombre })).toHaveCount(0);
        });

        let publico = null;
        await conPerfil(conexion, 'USER_A', async (page) => {
            publico = await crearAnticipo(page, 'publico');
        });

        await conPerfil(conexion, 'USER_B', async (page) => {
            const dialogo = await abrirDialogoAnticipo(page, publico);
            await expect(dialogo.locator('#es_privado'), 'el no propietario no ve el control').toHaveCount(0);
        });
    });

    test('ahorros: el propietario marca y desmarca, y el no propietario no ve el control', async ({ conexion }) => {
        let nombre = null;
        await conPerfil(conexion, 'USER_A', async (page) => {
            nombre = await crearAhorro(page, 'marca');
        });

        await conPerfil(conexion, 'USER_A', async (page) => {
            const dialogo = await abrirDialogoAhorro(page, nombre);
            const control = dialogo.locator('#es_privado');

            await expect(control, 'el propietario ve el control').toHaveCount(1);
            await control.click();

            const [peticion] = await Promise.all([page.waitForRequest((r) => r.url().includes('/api/ahorros') && r.method() === 'POST'), dialogo.getByRole('button', { name: 'Guardar' }).click()]);
            expect(peticion.postDataJSON().es_privado).toBe(1);
            await expect(dialogo).toBeHidden({ timeout: 20_000 });

            await page.reload({ waitUntil: 'domcontentloaded' });
            await expect(page.locator('table tbody tr').filter({ hasText: nombre }).first().locator('.pi-lock')).toHaveCount(1);
        });

        await conPerfil(conexion, 'USER_B', async (page) => {
            await page.goto(urlDe('/pages/savings'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await expect(page.getByRole('table').first()).toBeVisible({ timeout: 20_000 });
            await expect(page.locator('table tbody tr').filter({ hasText: nombre })).toHaveCount(0);
        });

        let publico = null;
        await conPerfil(conexion, 'USER_A', async (page) => {
            publico = await crearAhorro(page, 'publico');
        });

        await conPerfil(conexion, 'USER_B', async (page) => {
            const dialogo = await abrirDialogoAhorro(page, publico);
            await expect(dialogo.locator('#es_privado'), 'el no propietario no ve el control').toHaveCount(0);
        });
    });

    test('los dos interruptores de Recibos quedan apilados y Guardar se ve sin desplazarse (1366x768 y estrecho)', async ({ conexion }) => {
        const viewports = [
            { width: 1366, height: 768 },
            { width: 1024, height: 700 }
        ];
        let recibo = null;
        let anticipo = null;
        let ahorro = null;

        await conPerfil(conexion, 'USER_A', async (page) => (recibo = await crearRecibo(page, 'vw')), { viewport: viewports[0] });
        await conPerfil(conexion, 'USER_A', async (page) => (anticipo = await crearAnticipo(page, 'vw')), { viewport: viewports[0] });
        await conPerfil(conexion, 'USER_A', async (page) => (ahorro = await crearAhorro(page, 'vw')), { viewport: viewports[0] });

        for (const viewport of viewports) {
            await conPerfil(
                conexion,
                'USER_A',
                async (page) => {
                    const tamano = `${viewport.width}x${viewport.height}`;
                    const comprobar = async (ruta, nombre, titulo, conActivo) => {
                        await page.goto(urlDe(ruta), { waitUntil: 'domcontentloaded', timeout: 45_000 });
                        if (ruta === '/pages/bills') await filtrar(page, nombre);

                        const fila = filaUi(page, nombre);
                        await expect(fila).toBeVisible({ timeout: 20_000 });
                        const dialogo = await abrirFila(fila, { page, titulo, timeout: 20_000 });
                        await expect(dialogo.locator('#es_privado'), `${titulo} (${tamano}): control de privacidad`).toBeVisible();

                        const guardar = dialogo.getByRole('button', { name: 'Guardar' });
                        await expect(guardar).toBeVisible();
                        await expect(guardar, `${titulo} (${tamano}): Guardar sin desplazarse`).toBeInViewport();

                        if (conActivo) {
                            // Los dos interruptores van apilados: activo encima y privacidad debajo.
                            const activo = dialogo.locator('#activo');
                            await expect(activo, `Recibos (${tamano}): interruptor de activo`).toBeVisible();
                            await expect(dialogo.getByText('Recibo activo')).toBeVisible();

                            const cajaActivo = await activo.boundingBox();
                            const cajaPrivacidad = await dialogo.locator('#es_privado').boundingBox();
                            expect(cajaActivo, `Recibos (${tamano}): caja de activo`).not.toBeNull();
                            expect(cajaPrivacidad, `Recibos (${tamano}): caja de privacidad`).not.toBeNull();
                            expect(cajaActivo.y, `Recibos (${tamano}): activo encima de privacidad`).toBeLessThan(cajaPrivacidad.y);
                            expect(cajaPrivacidad.y - (cajaActivo.y + cajaActivo.height), `Recibos (${tamano}): separación entre interruptores`).toBeGreaterThanOrEqual(0);
                        }

                        await cerrarDialogos(page, { dialogo });
                    };

                    await comprobar('/pages/bills', recibo, 'Detalle del recibo', true);
                    await comprobar('/pages/advances', anticipo, 'Detalle del anticipo', false);
                    await comprobar('/pages/savings', ahorro, 'Detalle del ahorro', false);
                },
                { viewport }
            );
        }
    });

    test('el candado aparece en las tarjetas agrupadas y en inactivos, y el diálogo agrupado usa es_privado_tb', async ({ conexion }) => {
        const nombres = {};

        await conPerfil(conexion, 'USER_A', async (page) => {
            nombres.trimestral = await crearRecibo(page, 'tri', true, 'trimestral');
            nombres.bimestral = await crearRecibo(page, 'bi', true, 'bimestral');
            nombres.mensual = await crearRecibo(page, 'men', true, 'mensual');
            nombres.inactivo = await crearReciboInactivo(page, 'ina');
        });

        await conPerfil(conexion, 'USER_A', async (page) => {
            await page.goto(urlDe('/pages/bills'), { waitUntil: 'domcontentloaded', timeout: 45_000 });

            const conCandado = async (titulo, nombre, conBuscador = true) => {
                const tarjetaDeLaPeriodicidad = tarjeta(page, titulo);

                if (conBuscador) await filtrar(tarjetaDeLaPeriodicidad, nombre);

                const fila = filaUi(tarjetaDeLaPeriodicidad, nombre);
                await expect(fila, `${titulo}: fila del recibo`).toBeVisible({ timeout: 20_000 });
                await expect(fila.locator('.pi-lock'), `${titulo}: candado`).toHaveCount(1);
            };

            await conCandado('Trimestrales', nombres.trimestral);
            await conCandado('Bimestrales', nombres.bimestral);
            await conCandado('Mensuales', nombres.mensual);
            // La tarjeta «Inactivos» no tiene buscador: el concepto es único y la lista, corta.
            await conCandado('Inactivos', nombres.inactivo, false);

            const fila = filaUi(tarjeta(page, 'Trimestrales'), nombres.trimestral);
            const dialogo = await abrirFila(fila, { page, titulo: 'Detalle del recibo', timeout: 20_000 });
            await expect(dialogo.locator('#es_privado_tb'), 'el diálogo agrupado usa es_privado_tb').toHaveCount(1);
            await expect(dialogo.locator('#es_privado_tb')).toBeChecked();
            await expect(dialogo.locator('#es_privado'), 'no usa el id del diálogo anual').toHaveCount(0);
        });
    });

    test('la ayuda se ve con ratón, teclado y clic, con un solo tooltip y el mismo texto en aria-label', async ({ conexion }) => {
        let nombre = null;
        await conPerfil(conexion, 'USER_A', async (page) => {
            nombre = await crearRecibo(page, 'ayuda');
        });

        await conPerfil(conexion, 'USER_A', async (page) => {
            const dialogo = await abrirDialogoRecibo(page, nombre);
            const TEXTO = 'Se aplica a todos los años de este recibo, también a los que se generen después.';
            const ayuda = dialogo.locator('[role="img"][aria-label]').first();
            const UNO = { timeout: 10_000 };

            await expect(ayuda).toHaveAttribute('aria-label', TEXTO);
            await expect(ayuda).toHaveAttribute('tabindex', '0');

            // Los tooltips de PrimeVue son nodos con role="tooltip" que se añaden a body.
            const tooltips = page.getByRole('tooltip').filter({ hasText: TEXTO });

            // 1) ratón: tooltip del icono
            await ayuda.locator('i').hover();
            await expect(tooltips, 'hover: un solo tooltip').toHaveCount(1, UNO);

            await page.mouse.move(5, 5);
            await expect(tooltips, 'hover: se retira').toHaveCount(0, UNO);

            // 2) teclado: tooltip del contenedor enfocable
            await ayuda.focus();
            await expect(tooltips, 'foco: un solo tooltip').toHaveCount(1, UNO);
            await expect(tooltips.first()).toBeVisible();

            // 3) clic: el icono retira el suyo y queda el del foco
            await ayuda.evaluate((elemento) => elemento.blur());
            await page.mouse.move(5, 5);
            await expect(tooltips).toHaveCount(0, UNO);

            await ayuda.click();
            await expect(tooltips, 'clic: un solo tooltip').toHaveCount(1, UNO);
            await expect(tooltips.first()).toBeVisible();
        });
    });
});

/** Abre el diálogo de un anticipo desde su lápiz. */
async function abrirDialogoAnticipo(page, nombre) {
    await page.goto(urlDe('/pages/advances'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
    const fila = filaUi(page, nombre);
    await expect(fila).toBeVisible({ timeout: 20_000 });

    return abrirFila(fila, { page, titulo: 'Detalle del anticipo', timeout: 20_000 });
}

/** Abre el diálogo de un ahorro desde su lápiz. */
async function abrirDialogoAhorro(page, nombre) {
    await page.goto(urlDe('/pages/savings'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
    const fila = filaUi(page, nombre);
    await expect(fila).toBeVisible({ timeout: 20_000 });

    return abrirFila(fila, { page, titulo: 'Detalle del ahorro', timeout: 20_000 });
}

/** Crea un anticipo sin plan de pagos (la API devuelve solo un mensaje: el id se busca en el listado). */
async function crearAnticipo(page, etiqueta, esPrivado = false) {
    const nombre = await nombreE2E(`e2e_priv_ant_${etiqueta}`, LIMITES.anticipos, { marca: 'corta' });
    const { cuenta_id } = await datosDeAlta(page);

    const respuesta = await peticionApi(page, estado.api, {
        metodo: 'POST',
        ruta: '/api/anticipos',
        cuerpo: {
            concepto: nombre,
            importe_original: 100,
            pago_sugerido: 0,
            fecha_inicio: `${ANIO}-01-01`,
            descripcion: '',
            estado: 'activo',
            cuenta_origen_id: cuenta_id,
            periodicidad: null,
            es_privado: esPrivado ? 1 : 0
        }
    });

    expect(respuesta.status, `alta de ${nombre}: ${respuesta.texto}`).toBe(201);

    const lista = await peticionApi(page, estado.api, { metodo: 'GET', ruta: '/api/anticipos' });
    const fila = (lista.datos ?? []).find((anticipo) => anticipo.concepto === nombre);
    expect(fila, `el anticipo ${nombre} debe existir`).toBeTruthy();
    registro.anticipo({ id: fila.id, concepto: nombre });

    return nombre;
}

/** Crea un ahorro (la API devuelve solo un mensaje: el id se busca en el listado). */
async function crearAhorro(page, etiqueta, esPrivado = false) {
    const nombre = await nombreE2E(`e2e_priv_aho_${etiqueta}`, LIMITES.ahorros, { marca: 'corta' });

    const respuesta = await peticionApi(page, estado.api, {
        metodo: 'POST',
        ruta: '/api/ahorros',
        cuerpo: { concepto: nombre, descripcion: '', ahorrado: 0, fecha_objetivo: null, periodicidad: null, importe_periodico: null, activo: 1, es_privado: esPrivado ? 1 : 0 }
    });

    expect(respuesta.status, `alta de ${nombre}: ${respuesta.texto}`).toBe(201);

    const lista = await peticionApi(page, estado.api, { metodo: 'GET', ruta: '/api/ahorros' });
    const fila = (lista.datos ?? []).find((ahorro) => ahorro.concepto === nombre);
    expect(fila, `el ahorro ${nombre} debe existir`).toBeTruthy();
    registro.ahorro({ id: fila.id, concepto: nombre });

    return nombre;
}
