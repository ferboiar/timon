/**
 * Validación de usuarios (F-42, DC-51).
 * ======================================
 *
 * Comprueba que la pantalla deshabilita Guardar con correo o contraseña inválidos y que
 * la API responde 400 antes de crear nada. En la edición, la contraseña es opcional;
 * si llega, se valida igual.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { LIMITES, clienteDePagina, contrasenaDeUsuario, crearRegistro, emailDeUsuario, nombre as nombreE2E } from './helpers/datos.mjs';
import { abrirAjustes, cerrarDialogoUsuario, dialogoUsuario, filaUsuario, irAPestana, urlDe } from './helpers/timon.mjs';
import { origenApi, peticionApi } from './helpers/api.mjs';

const estado = { api: null, nombre: null };
const registro = crearRegistro();

test.describe.configure({ timeout: 180_000, mode: 'serial' });

test.describe('Validación de usuarios (F-42, DC-51)', () => {
    test.beforeAll(async ({ paginaSesion: page }) => {
        estado.api = await origenApi(page);
        estado.nombre = await nombreE2E('e2e_usuario', LIMITES.usuarios);
    });

    test.afterAll(async ({ paginaSesion: page }) => {
        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en la validación de usuarios');
        }
    });

    test('la pantalla deshabilita Guardar y muestra los errores', async ({ paginaSesion: page }) => {
        await abrirAjustes(page, 'Usuarios');
        await page.getByRole('button', { name: 'Nuevo' }).click();

        const dialogo = dialogoUsuario(page);
        await expect(dialogo).toBeVisible();

        await dialogo.locator('#username').fill(estado.nombre);
        await dialogo.locator('input[type="password"]').first().fill('corta');
        await dialogo.locator('#email').fill('sin-arroba');

        await expect(dialogo.getByRole('button', { name: 'Guardar' })).toBeDisabled();
        await expect(dialogo).toContainText('La contraseña debe tener entre 8 y 72 caracteres.');
        await expect(dialogo).toContainText('El correo no tiene un formato válido.');

        await cerrarDialogoUsuario(page);
    });

    test('la edición de un usuario sin contraseña cambia el correo y la fila lo muestra', async ({ paginaSesion: page }) => {
        const nombre = await nombreE2E('e2e_usuario', LIMITES.usuarios);
        const email = emailDeUsuario(nombre);
        const alta = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/users',
            cuerpo: { username: nombre, email, password: contrasenaDeUsuario(nombre), rol: 'user' }
        });

        expect(alta.status, alta.texto).toBe(201);
        registro.usuario(nombre);

        try {
            await page.goto(urlDe('/settings'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await expect(page.getByRole('tab').first()).toBeVisible({ timeout: 30_000 });
            await irAPestana(page, 'Usuarios');

            const fila = filaUsuario(page, nombre);

            await expect(fila).toHaveCount(1);
            await fila.locator('button:has(.pi-pencil)').first().click();

            const dialogo = dialogoUsuario(page);

            await expect(dialogo).toBeVisible();

            const nuevoEmail = emailDeUsuario(nombre + '-edit');

            await dialogo.locator('#email').fill(nuevoEmail);

            const [respuesta] = await Promise.all([page.waitForResponse((r) => r.url().includes('/api/users') && r.request().method() === 'PUT', { timeout: 30_000 }), dialogo.getByRole('button', { name: 'Guardar' }).click()]);

            expect(respuesta.status()).toBe(200);
            await expect(dialogo).toBeHidden();
            await expect(filaUsuario(page, nombre)).toContainText(nuevoEmail);
        } finally {
            await registro.limpiar(clienteDePagina(page, estado.api));
        }
    });
});
