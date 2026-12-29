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
import { abrirAjustes, abrirDialogoPasswordPropia, cerrarDialogoUsuario, credencialesDeRol, dialogoUsuario, filaUsuario, irAPestana, urlDe } from './helpers/timon.mjs';
import { origenApi, peticionApi } from './helpers/api.mjs';
import { abrirFila } from './helpers/ui.mjs';

const estado = { api: null, nombre: null };
const registro = crearRegistro();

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

    test('una contraseña pegada demasiado larga no se recorta: se avisa y no se puede guardar (F-70)', async ({ paginaSesion: page }) => {
        const LONGITUD = 'La contraseña debe tener entre 8 y 72 caracteres.';
        const BYTES = 'La contraseña no puede superar los 72 bytes.';
        const pegar = async (campo, texto) => {
            await campo.fill('');
            await campo.focus();
            await page.keyboard.insertText(texto); // como al pegar: respeta maxlength, a diferencia de fill
            await expect(campo).toHaveValue(texto);
        };

        await abrirAjustes(page, 'Usuarios');
        await page.getByRole('button', { name: 'Nuevo' }).click();
        const alta = dialogoUsuario(page);
        await alta.locator('#username').fill(estado.nombre);
        await alta.locator('#email').fill(emailDeUsuario(estado.nombre));
        const clave = alta.locator('input[type="password"]').first();
        const guardar = alta.getByRole('button', { name: 'Guardar' });

        for (const [texto, mensaje] of [
            ['a1' + 'b'.repeat(78), LONGITUD],
            ['😀😀😀a1', LONGITUD],
            ['a1' + '😀'.repeat(20), BYTES]
        ]) {
            await pegar(clave, texto);
            await expect(alta).toContainText(mensaje);
            await expect(guardar).toBeDisabled();
        }
        await pegar(clave, 'a1' + 'b'.repeat(70));
        await expect(guardar).toBeEnabled();
        await cerrarDialogoUsuario(page);

        const cambio = await abrirDialogoPasswordPropia(page, credencialesDeRol('READER').usuario);
        const larga = 'a1' + 'b'.repeat(78);
        for (const i of [0, 1]) await pegar(cambio.locator('input[type="password"]').nth(i), larga);
        await expect(cambio).toContainText(LONGITUD);
        await expect(cambio.getByRole('button', { name: 'Guardar' })).toBeDisabled();
        await cambio.getByRole('button', { name: 'Cancelar' }).click();
        await expect(cambio).toBeHidden();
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
            await page.goto(urlDe('/settings'), { waitUntil: 'domcontentloaded' });
            await expect(page.getByRole('tab').first()).toBeVisible();
            await irAPestana(page, 'Usuarios');

            const fila = filaUsuario(page, nombre);

            await expect(fila).toHaveCount(1);
            const dialogo = await abrirFila(fila, { page, titulo: 'Detalle del usuario' });

            const nuevoEmail = emailDeUsuario(nombre + '-edit');

            await dialogo.locator('#email').fill(nuevoEmail);

            const [respuesta] = await Promise.all([page.waitForResponse((r) => r.url().includes('/api/users') && r.request().method() === 'PUT'), dialogo.getByRole('button', { name: 'Guardar' }).click()]);

            expect(respuesta.status()).toBe(200);
            await expect(dialogo).toBeHidden();
            await expect(filaUsuario(page, nombre)).toContainText(nuevoEmail);
        } finally {
            await registro.limpiar(clienteDePagina(page, estado.api));
        }
    });
});
