/**
 * Categorías (flujo serial con una sola sesión).
 * ==============================================
 *
 * Deducciones:
 * - `src/router/index.js`: ruta `/pages/categories`.
 * - `src/views/pages/Categories.vue`: toolbar `Nueva`, diálogo `Detalle de la categoría`
 *   (`InputText id="nombre"`, `Textarea id="descripcion"`, botones `Cancelar`/`Guardar`), toast
 *   `Categoría guardada!`, tabla `DataTable`, diálogo `Confirmar` con `No`/`Sí` y toast
 *   `Categoría eliminada`.
 * - `backend/src/routes/categorias.mjs` + `db_utilsCats.mjs`: 201 al crear, 400 con
 *   `Ya existe otra categoría con el nombre «...»` al duplicar.
 *
 * Los tests comparten la sesión y la pestaña del fixture `paginaSesion` y navegan a
 * `/pages/categories` una sola vez por test (no por paso). `mode: 'serial'` hace que, si un
 * paso falla, los dependientes se salten con un mensaje claro; `afterAll` limpia igual.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, origenApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre as nombreE2E } from './helpers/datos.mjs';
import { abrirCategorias, categoriasE2EEnTabla, crearCategoria, dialogoCategoria, eliminarCategoria, filaCategoria, tokenDePagina, urlDeApi } from './helpers/timon.mjs';
import { abrirFila, aviso, cerrarDialogos, dialogoConfirmar } from './helpers/ui.mjs';

test.describe.configure({ mode: 'serial' });

test.describe('Categorías', () => {
    /** Nombres creados por esta ejecución (para la limpieza). */
    const creadas = [];
    const registro = crearRegistro();

    /** Nombre de trabajo del flujo serial. */
    let nombre = null;

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en el flujo de categorías');
        }
    });

    test.afterAll(async ({ paginaSesion: page }) => {
        if (creadas.length === 0) return;

        await registro.limpiar(clienteDePagina(page, await origenApi(page)));
        creadas.length = 0;
    });

    test('lista las categorías y detecta huérfanas de ejecuciones anteriores', async ({ paginaSesion: page }, testInfo) => {
        await abrirCategorias(page);

        // Columnas propias de la tabla (`Categories.vue`).
        await expect(page.getByRole('columnheader', { name: 'Nombre' })).toBeVisible();
        await expect(page.getByRole('columnheader', { name: 'Descripción' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Nueva' })).toBeVisible();

        // Huérfanas: el barrido de arranque ya actuó según E2E_LIMPIAR_HUERFANAS.
        const huerfanas = (await categoriasE2EEnTabla(page)).filter((nombreTabla) => !creadas.includes(nombreTabla));

        console.log(`[HUERFANAS] ${huerfanas.length} categorías e2e_categoria_AAAAMMDD_HHMMSS en tabla`);

        await testInfo.attach('categorias_e2e_previas', {
            body: JSON.stringify(huerfanas, null, 2),
            contentType: 'application/json'
        });
    });

    test('crea una categoría E2E', async ({ paginaSesion: page }) => {
        nombre = await nombreE2E('e2e_categoria', LIMITES.categorias);
        registro.categoria(nombre);

        const respuesta = await crearCategoria(page, nombre);

        expect(respuesta.status()).toBe(201);
        creadas.push(nombre);
        console.log(`[CREADA] ${nombre}`);

        // `Categories.vue`: toast de éxito (PrimeVue Toast usa `role="alert"`).
        await expect(aviso(page, 'Categoría guardada!')).toBeVisible();
        await expect(dialogoCategoria(page)).toBeHidden();

        await expect(filaCategoria(page, nombre)).toHaveCount(1);
    });

    test('la categoría creada aparece en la tabla tras recargar', async ({ paginaSesion: page }) => {
        test.skip(!nombre, 'No hay categoría creada por esta ejecución');

        await abrirCategorias(page);

        await expect(filaCategoria(page, nombre).first()).toBeVisible();
        await expect(page.getByRole('cell', { name: new RegExp(nombre, 'i') })).toHaveCount(1);
    });

    test('rechaza una categoría duplicada', async ({ paginaSesion: page }) => {
        test.skip(!nombre, 'No hay categoría creada por esta ejecución');

        await abrirCategorias(page);

        const respuesta = await crearCategoria(page, nombre);

        // `db_utilsCats.mjs` lanza `ErrorDeNegocio` (400) y la ruta la devuelve tal cual.
        expect(respuesta.status()).toBe(400);

        await expect(aviso(page, 'Ya existe otra categoría con el nombre')).toBeVisible();

        // El diálogo sigue abierto porque el guardado falló; se cierra sin guardar.
        const dialogo = dialogoCategoria(page);
        await expect(dialogo).toBeVisible();
        await cerrarDialogos(page, { dialogo });

        await expect(filaCategoria(page, nombre)).toHaveCount(1);
    });

    test('rechaza un nombre de más de 30 caracteres en la pantalla y en el servidor (F-55)', async ({ paginaSesion: page }) => {
        await abrirCategorias(page);

        const nombreLargo = 'x'.repeat(31);

        await page.getByRole('button', { name: 'Nueva' }).click();

        const dialogo = dialogoCategoria(page);
        await expect(dialogo).toBeVisible();

        await dialogo.getByLabel('Nombre').fill(nombreLargo);

        // `Categories.vue`: contador, aviso y Guardar deshabilitado antes de enviar.
        await expect(dialogo.getByText('31/30')).toBeVisible();
        await expect(dialogo.getByText('El nombre no puede superar los 30 caracteres.')).toBeVisible();
        await expect(dialogo.getByRole('button', { name: 'Guardar' })).toBeDisabled();

        await dialogo.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dialogo).toBeHidden();

        // El servidor responde 400 de negocio (antes era un 500 técnico).
        const token = await tokenDePagina(page);
        const respuesta = await page.request.post(`${urlDeApi()}/api/categorias`, {
            headers: { Authorization: `Bearer ${token}` },
            data: { nombre: nombreLargo, descripcion: null }
        });

        expect(respuesta.status()).toBe(400);
        expect((await respuesta.json()).error).toBe('El nombre de la categoría no puede superar los 30 caracteres.');

        // No se ha creado ninguna categoría con ese nombre.
        await abrirCategorias(page);
        await expect(page.locator('table tbody tr').filter({ hasText: nombreLargo })).toHaveCount(0);
    });

    test('edita la descripción de la categoría creada', async ({ paginaSesion: page }) => {
        test.skip(!nombre, 'No hay categoría creada por esta ejecución');

        await abrirCategorias(page);

        const descripcion = `descripcion e2e ${nombre.slice(-6)}`;

        const dialogo = await abrirFila(filaCategoria(page, nombre), { page, titulo: 'Detalle de la categoría' });
        await dialogo.getByLabel('Descripción').fill(descripcion);

        const [respuesta] = await Promise.all([page.waitForResponse((r) => r.url().includes('/api/categorias') && r.request().method() === 'POST'), dialogo.getByRole('button', { name: 'Guardar' }).click()]);

        expect(respuesta.status()).toBe(201);
        await expect(aviso(page, 'Categoría guardada!')).toBeVisible();
        await expect(filaCategoria(page, nombre).first()).toContainText(descripcion);
    });

    test('borra la categoría creada y desaparece de la tabla', async ({ paginaSesion: page }) => {
        test.skip(!nombre, 'No hay categoría creada por esta ejecución');

        await abrirCategorias(page);

        const respuesta = await eliminarCategoria(page, nombre);

        expect(respuesta).not.toBeNull();
        expect(respuesta.status()).toBe(200);

        await expect(aviso(page, 'Categoría eliminada')).toBeVisible();
        await expect(filaCategoria(page, nombre)).toHaveCount(0);

        const indice = creadas.indexOf(nombre);

        if (indice >= 0) creadas.splice(indice, 1);

        console.log(`[BORRADA] ${nombre}`);
    });

    test('el borrado múltiple envía una sola petición con los ids y solo borra las seleccionadas (O-61)', async ({ paginaSesion: page }) => {
        const api = await origenApi(page);
        const nombres = [await nombreE2E('e2e_categoria', LIMITES.categorias), await nombreE2E('e2e_categoria', LIMITES.categorias), await nombreE2E('e2e_categoria', LIMITES.categorias)];

        for (const n of nombres) {
            registro.categoria(n);
            creadas.push(n);
            const alta = await peticionApi(page, api, { metodo: 'POST', ruta: '/api/categorias', cuerpo: { nombre: n } });
            expect(alta.status, alta.texto).toBe(201);
        }

        const antes = await listadoApi(page, api, '/api/categorias');
        const [id1, id2] = nombres.map((n) => antes.find((c) => c.nombre === n).id);
        const [fila1, fila2, filaNoElegida] = nombres.map((n) => filaCategoria(page, n));

        await abrirCategorias(page);
        await fila1.locator('td').first().click();
        await fila2.locator('td').first().click();

        const cuerpos = [];
        page.on('request', (p) => p.method() === 'DELETE' && /\/api\/categorias$/.test(p.url()) && cuerpos.push(p.postDataJSON()));

        // «No» no envía nada
        const borrar = page.getByRole('button', { name: 'Borrar', exact: true });
        const dialogo = dialogoConfirmar(page, 'categorías seleccionadas');
        await borrar.click();
        await dialogo.getByRole('button', { name: 'No' }).click();
        await expect(dialogo).toBeHidden();
        expect(cuerpos).toEqual([]);

        await borrar.click();
        const [respuesta] = await Promise.all([page.waitForResponse((r) => r.request().method() === 'DELETE' && /\/api\/categorias$/.test(r.url())), dialogo.getByRole('button', { name: 'Sí' }).click()]);
        expect(respuesta.status()).toBe(200);

        await expect(fila1).toHaveCount(0);
        await expect(fila2).toHaveCount(0);
        await expect(filaNoElegida).toHaveCount(1);
        const quedan = (await listadoApi(page, api, '/api/categorias')).map((c) => c.id);
        expect(quedan).toEqual(antes.map((c) => c.id).filter((id) => id !== id1 && id !== id2));

        // Al final: con el formato anterior solo falla esta línea
        expect(cuerpos).toEqual([{ categoriaIds: [id1, id2] }]);
    });
});
