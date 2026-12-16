/**
 * Autorización en servidor: ruta de frontend y pestañas de Ajustes por rol (S-06, DC-48).
 * =======================================================================================
 *
 * Usa el plantel fijo (F4) mediante `conPerfil` y `sesiones.nueva`: no crea datos en BD.
 */
import { test, expect, conPerfil } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { credenciales, urlDe } from './helpers/timon.mjs';
import { credencialesDeRol } from '../scripts/entorno.mjs';

test.describe.serial('Autorización en servidor (S-01, S-06, S-12, DC-48)', () => {
    test.describe.configure({ timeout: 300_000 });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en la autorización (S-01, S-06, S-12)');
        }
    });

    test('las rutas de documentación exigen administrador y /manual queda libre', async ({ conexion }) => {
        await conPerfil(conexion, 'USER_A', async (page) => {
            await page.goto(urlDe('/tech-docs'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await expect(page).toHaveURL(/\/auth\/access$/, { timeout: 20_000 });

            await page.goto(urlDe('/documentation'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await expect(page).toHaveURL(/\/auth\/access$/, { timeout: 20_000 });

            await page.goto(urlDe('/manual'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
            await expect(page).not.toHaveURL(/\/auth\/access$/);
        });
    });

    test('pestañas de Ajustes: admin ve Usuarios y Base de Datos, limited no, y el pie muestra el usuario', async ({ paginaSesion: pageAdmin, sesiones }) => {
        const inicioAdmin = Date.now();

        await pageAdmin.goto(urlDe('/settings'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect(pageAdmin.getByRole('tab').first()).toBeVisible({ timeout: 20_000 });

        const admin = credenciales();

        await expect(pageAdmin.getByRole('tab', { name: 'Usuarios', exact: true })).toBeVisible();
        await expect(pageAdmin.getByRole('tab', { name: 'Base de Datos', exact: true })).toBeVisible();
        await expect(pageAdmin.locator('.layout-footer')).toContainText('logged in as');
        await expect(pageAdmin.locator('.layout-footer')).toContainText(admin.usuario);

        console.log('[83] admin:', Date.now() - inicioAdmin, 'ms');

        const inicioLimited = Date.now();
        const { pagina } = await sesiones.nueva('LIMITED');
        const login = Date.now();

        await pagina.goto(urlDe('/settings'), { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await expect(pagina.getByRole('tab').first()).toBeVisible({ timeout: 20_000 });
        await expect(pagina.getByRole('tab', { name: 'Usuarios', exact: true })).toHaveCount(0);
        await expect(pagina.getByRole('tab', { name: 'Base de Datos', exact: true })).toHaveCount(0);
        await expect(pagina.locator('.layout-footer')).toContainText('logged in as');
        await expect(pagina.locator('.layout-footer')).toContainText(credencialesDeRol('LIMITED').usuario);

        console.log('[83] limited login:', login - inicioLimited, 'ms; pagina+asserts:', Date.now() - login, 'ms');
    });
});
