/**
 * Cambio de la propia contraseña desde Ajustes › Usuarios (S-04a).
 * =================================================================
 *
 * Cubre el flujo que no existía en la suite: un administrador desechable creado por API
 * inicia sesión, cambia su propia contraseña desde `ProfileSettings.vue`, recibe un token
 * nuevo (`replaceToken`), mantiene la sesión y el token anterior queda revocado.
 *
 * Deducciones:
 * - `src/views/pages/ProfileSettings.vue`: pestaña «Usuarios», botón `pi-key` por fila y
 *   diálogo «Cambiar contraseña (<usuario>)» con dos `Password` y «Guardar».
 * - `backend/src/routes/users.mjs`: `PUT /api/users/password` exige administrador y devuelve
 *   `token` cuando el cambio es de la propia cuenta.
 * - `src/composables/useAuth.js`: `replaceToken` sustituye el token guardado.
 * - `backend/src/utils/sesion.mjs`: el token anterior deja de valer por `token_version`.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { LIMITES, clienteAdmin, contrasenaDeUsuario, crearRegistro, emailDeUsuario, nombre } from './helpers/datos.mjs';
import { abrirAjustes, cambiarPasswordPropia, iniciarSesion, tokenDePagina, urlDe, urlDeApi } from './helpers/timon.mjs';

test.describe('Cambio de la propia contraseña (S-04a)', () => {
    /** Usuario desechable de esta ejecución. */
    const registro = crearRegistro();
    let contrasena = null;
    let contrasenaNueva = null;

    test.afterEach(async ({ paginaAuth: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo al cambiar la propia contraseña');
        }
    });

    test.afterAll(async () => {
        await registro.limpiar(await clienteAdmin());
    });

    test('cambia la propia contraseña, conserva la sesión y revoca el token anterior', async ({ paginaAuth: page }) => {
        const usuarioNombre = await nombre('e2e_usuario_pwd', LIMITES.usuarios);
        const email = emailDeUsuario(usuarioNombre);
        contrasena = contrasenaDeUsuario(usuarioNombre);
        contrasenaNueva = `Nueva_${usuarioNombre.slice(-6)}!aB3`;

        const pedirAdmin = await clienteAdmin();
        const creada = await pedirAdmin('POST', '/api/users', { username: usuarioNombre, email, password: contrasena, rol: 'admin' });

        if (creada.status !== 201 || !creada.datos?.id) {
            throw new Error(`No se pudo crear el usuario desechable: HTTP ${creada.status} ${creada.texto}`);
        }

        registro.usuario({ id: creada.datos.id, username: usuarioNombre });
        console.log(`[CREADO] ${usuarioNombre}`);

        await iniciarSesion(page, { usuario: usuarioNombre, password: contrasena });
        const tokenAntiguo = await tokenDePagina(page);
        expect(tokenAntiguo).toBeTruthy();

        await abrirAjustes(page, 'Usuarios');
        const { respuesta } = await cambiarPasswordPropia(page, usuarioNombre, contrasenaNueva);

        expect(respuesta.status()).toBe(200);
        const cuerpoCambio = await respuesta.json().catch(() => null);
        expect(cuerpoCambio?.token).toBeTruthy();

        const tokenNuevo = await tokenDePagina(page);
        expect(tokenNuevo).toBeTruthy();
        expect(tokenNuevo).not.toBe(tokenAntiguo);
        expect(tokenNuevo).toBe(cuerpoCambio.token);

        const verificacion = await page.request.get(`${urlDeApi()}/api/auth/verify`, {
            headers: { Authorization: `Bearer ${tokenNuevo}` }
        });
        expect(verificacion.status()).toBe(200);

        const revocado = await page.request.get(`${urlDeApi()}/api/users`, {
            headers: { Authorization: `Bearer ${tokenAntiguo}` }
        });
        expect(revocado.status()).toBe(401);

        // La sesión sigue activa con el token nuevo en la interfaz.
        await page.goto(urlDe('/dashboard'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect(page).toHaveURL(/\/dashboard$/);
        await expect(page.locator('.layout-topbar')).toBeVisible({ timeout: 20_000 });
    });
});
