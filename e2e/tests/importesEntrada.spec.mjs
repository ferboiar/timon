/**
 * Entrada de importes: rango simétrico de saldo_actual en Cuentas (U-33).
 * =====================================================================
 *
 * Deducciones:
 * - `src/views/pages/Accounts.vue`: `#saldo_actual` no pasa `:min`/`:max` nativos a PrimeVue
 *   (evita el clamp silencioso al pulsar Guardar), expone `aria-valuemin` y `aria-valuemax`
 *   simétricos (`±9999999999.99`, `DECIMAL(12,2)`) vía `pt`, marca `:invalid` + aviso inline
 *   y deshabilita `Guardar` en `isFormValid` si `Math.abs(valor) > IMPORTE_MAXIMO_CUENTA`.
 *
 * Datos: `e2e_cuenta_AAAAMMDD_HHMMSS` (prefijo cerrado en `datos.mjs`, `cuentas.nombre` <= 50),
 * limpiados por API en `afterEach`.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, origenApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';
import { abrirCuentas, filaCuenta } from './helpers/timon.mjs';
import { abrirFila } from './helpers/ui.mjs';

let estado = {};
const registro = crearRegistro();

async function limpiarCampo(input) {
    await input.click();
    await input.press('Control+A');
    await input.press('Backspace');
}

test.describe('Cuentas: límite simétrico de saldo_actual en pantalla (U-33)', () => {
    test.beforeEach(async ({ paginaSesion: page }) => {
        estado = { api: await origenApi(page), cuenta: null };
        await abrirCuentas(page);
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en entrada de importes (U-33)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('expone aria-valuemin/max, avisa y deshabilita Guardar sin clampar al superar ±9.999.999.999,99', async ({ paginaSesion: page }) => {
        estado.cuenta = await nombre('e2e_cuenta', LIMITES.cuentas);

        await page.getByRole('button', { name: 'Nueva' }).click();
        const dialogo = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
        await expect(dialogo).toBeVisible();

        await dialogo.locator('#nombre').fill(estado.cuenta);
        await dialogo.locator('#tipo').click();
        await page.getByRole('option', { name: 'Corriente' }).click();

        const saldo = dialogo.locator('#saldo_actual input');
        const guardar = dialogo.getByRole('button', { name: 'Guardar' });

        await expect(saldo).toHaveAttribute('aria-valuemin', '-9999999999.99');
        await expect(saldo).toHaveAttribute('aria-valuemax', '9999999999.99');

        const peticiones = [];
        const observar = async (ruta) => {
            if (ruta.request().method() === 'POST') peticiones.push(ruta.request().postDataJSON());
            await ruta.continue();
        };
        await page.route(/\/api\/cuentas$/, observar);

        try {
            // Supera máximo positivo: avisa al teclear y bloquea Guardar sin clampar tras Tab
            await limpiarCampo(saldo);
            await saldo.pressSequentially('99999999999,99');
            await expect(dialogo.getByText('El saldo actual debe estar entre')).toBeVisible();
            await expect(saldo).toHaveAttribute('aria-invalid', 'true');
            await expect(guardar).toBeDisabled();

            await saldo.press('Tab');
            await expect(saldo).toHaveValue(/99\.999\.999\.999,99/);
            await expect(dialogo.getByText('El saldo actual debe estar entre')).toBeVisible();
            await expect(guardar).toBeDisabled();

            // 10000000000 (1 céntimo sobre el límite)
            await limpiarCampo(saldo);
            await saldo.pressSequentially('10000000000');
            await expect(dialogo.getByText('El saldo actual debe estar entre')).toBeVisible();
            await expect(guardar).toBeDisabled();

            // -10000000000 (negativo fuera de rango)
            await limpiarCampo(saldo);
            await saldo.pressSequentially('-10000000000');
            await expect(dialogo.getByText('El saldo actual debe estar entre')).toBeVisible();
            await expect(guardar).toBeDisabled();

            // Corregir a límite exacto válido: rehabilita Guardar y limpia el aviso
            await limpiarCampo(saldo);
            await saldo.pressSequentially('9999999999,99');
            await expect(dialogo.getByText('El saldo actual debe estar entre')).toBeHidden();
            await expect(saldo).not.toHaveAttribute('aria-invalid', 'true');
            await expect(guardar).toBeEnabled();

            await dialogo.getByRole('button', { name: 'Cancelar' }).click();
            await expect(dialogo).toBeHidden();
            expect(peticiones).toHaveLength(0);
        } finally {
            await page.unroute(/\/api\/cuentas$/, observar);
        }
    });

    test('admite negativos (-25) y límite inferior exacto (-9.999.999.999,99) y los guarda (201)', async ({ paginaSesion: page }) => {
        estado.cuenta = await nombre('e2e_cuenta', LIMITES.cuentas);
        registro.cuenta(estado.cuenta);

        await page.getByRole('button', { name: 'Nueva' }).click();
        const dialogo = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
        await expect(dialogo).toBeVisible();

        await dialogo.locator('#nombre').fill(estado.cuenta);
        await dialogo.locator('#tipo').click();
        await page.getByRole('option', { name: 'Corriente' }).click();

        const saldo = dialogo.locator('#saldo_actual input');
        const guardar = dialogo.getByRole('button', { name: 'Guardar' });

        await limpiarCampo(saldo);
        await saldo.pressSequentially('-25');
        await saldo.press('Tab');
        await expect(saldo).toHaveValue(/-25,00/);
        await expect(guardar).toBeEnabled();

        const alta = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/cuentas$/.test(r.url()));
        await guardar.click();
        expect((await alta).status()).toBe(201);
        await expect(dialogo).toBeHidden();

        let cuentas = await listadoApi(page, estado.api, '/api/cuentas');
        let guardada = cuentas.find((c) => c.nombre === estado.cuenta);
        expect(guardada).toBeTruthy();
        expect(Number(guardada.saldo_actual)).toBe(-25);

        // Edición al límite inferior exacto (-9999999999,99)
        const fila = filaCuenta(page, estado.cuenta);
        await expect(fila).toBeVisible();
        const dialogoEd = await abrirFila(fila, { page, titulo: 'Detalle de la cuenta' });
        const saldoEd = dialogoEd.locator('#saldo_actual input');
        const guardarEd = dialogoEd.getByRole('button', { name: 'Guardar' });

        await limpiarCampo(saldoEd);
        await saldoEd.pressSequentially('-9999999999,99');
        await saldoEd.press('Tab');
        await expect(dialogoEd.getByText('El saldo actual debe estar entre')).toBeHidden();
        await expect(guardarEd).toBeEnabled();

        const edicion = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/cuentas$/.test(r.url()));
        await guardarEd.click();
        expect((await edicion).status()).toBe(201);
        await expect(dialogoEd).toBeHidden();

        cuentas = await listadoApi(page, estado.api, '/api/cuentas');
        guardada = cuentas.find((c) => c.nombre === estado.cuenta);
        expect(Number(guardada.saldo_actual)).toBe(-9999999999.99);
    });

    test('editar una cuenta válida y superar el máximo bloquea Guardar sin clampar ni enviar POST', async ({ paginaSesion: page }) => {
        estado.cuenta = await nombre('e2e_cuenta', LIMITES.cuentas);
        registro.cuenta(estado.cuenta);

        const alta = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/cuentas',
            cuerpo: { nombre: estado.cuenta, tipo: 'corriente', iban: null, saldo_actual: 100, descripcion: '', activa: 1 }
        });
        expect(alta.status).toBe(201);

        await page.reload({ waitUntil: 'domcontentloaded' });
        const fila = filaCuenta(page, estado.cuenta);
        await expect(fila).toBeVisible();

        const dialogo = await abrirFila(fila, { page, titulo: 'Detalle de la cuenta' });
        const saldo = dialogo.locator('#saldo_actual input');
        const guardar = dialogo.getByRole('button', { name: 'Guardar' });

        const peticiones = [];
        const observar = async (ruta) => {
            if (ruta.request().method() === 'POST') peticiones.push(ruta.request().postDataJSON());
            await ruta.continue();
        };
        await page.route(/\/api\/cuentas$/, observar);

        try {
            await limpiarCampo(saldo);
            await saldo.pressSequentially('99999999999,99');
            await expect(dialogo.getByText('El saldo actual debe estar entre')).toBeVisible();
            await expect(guardar).toBeDisabled();

            await saldo.press('Tab');
            await expect(saldo).toHaveValue(/99\.999\.999\.999,99/);
            await expect(guardar).toBeDisabled();

            await dialogo.getByRole('button', { name: 'Cancelar' }).click();
            await expect(dialogo).toBeHidden();
            expect(peticiones).toHaveLength(0);
        } finally {
            await page.unroute(/\/api\/cuentas$/, observar);
        }
    });
});
