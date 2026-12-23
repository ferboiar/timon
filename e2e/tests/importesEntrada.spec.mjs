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
import { abrirAhorros, abrirAnticipos, abrirFila, abrirRecibos } from './helpers/ui.mjs';

let estado = {};
const registro = crearRegistro();

async function limpiarCampo(input) {
    await input.click();
    await input.press('Control+A');
    await input.press('Backspace');
}

async function teclearNumpadDecimal(page, cdp, locator, { antes, keyChar, despues }) {
    await limpiarCampo(locator);
    await locator.pressSequentially(antes);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'NumpadDecimal', key: keyChar, text: keyChar, windowsVirtualKeyCode: 110, nativeVirtualKeyCode: 110 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'char', code: 'NumpadDecimal', key: keyChar, text: keyChar, unmodifiedText: keyChar });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'NumpadDecimal', key: keyChar, windowsVirtualKeyCode: 110, nativeVirtualKeyCode: 110 });
    await locator.pressSequentially(despues);
}

async function pegarTexto(locator, texto) {
    await limpiarCampo(locator);
    await locator.evaluate((el, valor) => {
        const dt = new DataTransfer();
        dt.setData('text/plain', valor);
        dt.setData('Text', valor);
        el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    }, texto);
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

test.describe('Importes es-ES: NumpadDecimal y aviso de punto no-miles (U-34)', () => {
    const TEXTO_AVISO = 'Has usado punto (.) con 1 o 2 dígitos detrás';

    test.beforeEach(async ({ paginaSesion: page }) => {
        estado = { api: await origenApi(page), cuenta: null };
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en entrada de importes (U-34)');
        }

        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('NumpadDecimal con punto actúa como coma decimal en las 4 vistas y con coma sigue igual', async ({ paginaSesion: page }) => {
        const cdp = await page.context().newCDPSession(page);

        try {
            // 1. Cuentas (#saldo_actual) + guardado real 201
            await abrirCuentas(page);
            estado.cuenta = await nombre('e2e_cuenta', LIMITES.cuentas);
            registro.cuenta(estado.cuenta);

            await page.getByRole('button', { name: 'Nueva' }).click();
            const dlgCuenta = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
            await expect(dlgCuenta).toBeVisible();
            await dlgCuenta.locator('#nombre').fill(estado.cuenta);
            await dlgCuenta.locator('#tipo').click();
            await page.getByRole('option', { name: 'Corriente' }).click();

            const saldo = dlgCuenta.locator('#saldo_actual input');

            // NumpadDecimal con ',' sigue dando 25,50 € sin aviso
            await teclearNumpadDecimal(page, cdp, saldo, { antes: '25', keyChar: ',', despues: '5' });
            await saldo.press('Tab');
            await expect(saldo).toHaveValue(/25,50/);
            await expect(dlgCuenta.getByRole('status')).toHaveCount(0);

            // NumpadDecimal con '.' se traduce a ',' y guarda 25.5
            await teclearNumpadDecimal(page, cdp, saldo, { antes: '25', keyChar: '.', despues: '5' });
            await saldo.press('Tab');
            await expect(saldo).toHaveValue(/25,50/);
            await expect(dlgCuenta.getByRole('status')).toHaveCount(0);

            const alta = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/cuentas$/.test(r.url()));
            await dlgCuenta.getByRole('button', { name: 'Guardar' }).click();
            expect((await alta).status()).toBe(201);
            await expect(dlgCuenta).toBeHidden();

            const cuentas = await listadoApi(page, estado.api, '/api/cuentas');
            const guardada = cuentas.find((c) => c.nombre === estado.cuenta);
            expect(guardada).toBeTruthy();
            expect(Number(guardada.saldo_actual)).toBe(25.5);

            // 2. Ahorros (#ahorrado y #importe_periodico conservando aria-valuemin="0")
            await abrirAhorros(page);
            await page.getByRole('button', { name: 'Nuevo' }).click();
            const dlgAhorro = page.getByRole('dialog', { name: 'Detalle del ahorro' });
            await expect(dlgAhorro).toBeVisible();

            const ahorrado = dlgAhorro.locator('#ahorrado input');
            await teclearNumpadDecimal(page, cdp, ahorrado, { antes: '25', keyChar: '.', despues: '5' });
            await ahorrado.press('Tab');
            await expect(ahorrado).toHaveValue(/25,50/);

            const sugerido = dlgAhorro.locator('#importe_periodico input');
            await expect(sugerido).toHaveAttribute('aria-valuemin', '0');
            await teclearNumpadDecimal(page, cdp, sugerido, { antes: '25', keyChar: '.', despues: '5' });
            await sugerido.press('Tab');
            await expect(sugerido).toHaveValue(/25,50/);

            await dlgAhorro.getByRole('button', { name: 'Cancelar' }).click();
            await expect(dlgAhorro).toBeHidden();

            // 3. Anticipos (#importe_original)
            await abrirAnticipos(page);
            await page.getByRole('button', { name: 'Nuevo' }).click();
            const dlgAnt = page.getByRole('dialog', { name: 'Detalle del anticipo' });
            await expect(dlgAnt).toBeVisible();

            const impAnt = dlgAnt.locator('#importe_original input');
            await teclearNumpadDecimal(page, cdp, impAnt, { antes: '25', keyChar: '.', despues: '5' });
            await impAnt.press('Tab');
            await expect(impAnt).toHaveValue(/25,50/);

            await dlgAnt.getByRole('button', { name: 'Cancelar' }).click();
            await expect(dlgAnt).toBeHidden();

            // 4. Recibos (#importe)
            await abrirRecibos(page);
            await page.getByRole('button', { name: 'Nuevo' }).click();
            const dlgRec = page.getByRole('dialog', { name: 'Detalle del recibo' });
            await expect(dlgRec).toBeVisible();

            const impRec = dlgRec.locator('#importe input');
            await teclearNumpadDecimal(page, cdp, impRec, { antes: '25', keyChar: '.', despues: '5' });
            await impRec.press('Tab');
            await expect(impRec).toHaveValue(/25,50/);

            await dlgRec.getByRole('button', { name: 'Cancelar' }).click();
            await expect(dlgRec).toBeHidden();
        } finally {
            await cdp.detach();
        }
    });

    test('punto principal o pegado con 1 o 2 dígitos detrás avisa y marca invalid sin transformar ni bloquear Guardar', async ({ paginaSesion: page }) => {
        // Cuentas: 25.5, 25.50, 1.0, .5, corrección a 25,5 y pegado de 25.5
        await abrirCuentas(page);
        await page.getByRole('button', { name: 'Nueva' }).click();
        const dlgCuenta = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
        await expect(dlgCuenta).toBeVisible();

        await dlgCuenta.locator('#nombre').fill('e2e_u34_aviso');
        await dlgCuenta.locator('#tipo').click();
        await page.getByRole('option', { name: 'Corriente' }).click();

        const saldo = dlgCuenta.locator('#saldo_actual input');
        const guardar = dlgCuenta.getByRole('button', { name: 'Guardar' });

        for (const [secuencia, esperado] of [
            ['25.5', /255,00/],
            ['25.50', /2\.550,00/],
            ['1.0', /10,00/],
            ['.5', /5,00/]
        ]) {
            await limpiarCampo(saldo);
            await saldo.pressSequentially(secuencia);
            await expect(saldo).toHaveValue(esperado);
            await expect(dlgCuenta.getByRole('status')).toContainText(TEXTO_AVISO);
            await expect(saldo).toHaveAttribute('aria-invalid', 'true');
            await expect(guardar).toBeEnabled();
        }

        // Al corregir a coma decimal, desaparecen aviso e invalid
        await limpiarCampo(saldo);
        await saldo.pressSequentially('25,5');
        await saldo.press('Tab');
        await expect(saldo).toHaveValue(/25,50/);
        await expect(dlgCuenta.getByRole('status')).toHaveCount(0);
        await expect(saldo).not.toHaveAttribute('aria-invalid', 'true');

        // Pegado (simulado vía ClipboardEvent) de 25.5 también avisa sin transformar
        await pegarTexto(saldo, '25.5');
        await expect(saldo).toHaveValue(/255,00/);
        await expect(dlgCuenta.getByRole('status')).toContainText(TEXTO_AVISO);
        await expect(saldo).toHaveAttribute('aria-invalid', 'true');

        await dlgCuenta.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dlgCuenta).toBeHidden();

        // Ahorros (#ahorrado) también usa el envoltorio y avisa con 25.5
        await abrirAhorros(page);
        await page.getByRole('button', { name: 'Nuevo' }).click();
        const dlgAhorro = page.getByRole('dialog', { name: 'Detalle del ahorro' });
        const ahorrado = dlgAhorro.locator('#ahorrado input');
        await limpiarCampo(ahorrado);
        await ahorrado.pressSequentially('25.5');
        await expect(dlgAhorro.getByRole('status')).toContainText(TEXTO_AVISO);
        await expect(ahorrado).toHaveAttribute('aria-invalid', 'true');
        await dlgAhorro.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dlgAhorro).toBeHidden();

        // Anticipos (#importe_original) también avisa con 25.5
        await abrirAnticipos(page);
        await page.getByRole('button', { name: 'Nuevo' }).click();
        const dlgAnt = page.getByRole('dialog', { name: 'Detalle del anticipo' });
        const impAnt = dlgAnt.locator('#importe_original input');
        await limpiarCampo(impAnt);
        await impAnt.pressSequentially('25.5');
        await expect(dlgAnt.getByRole('status')).toContainText(TEXTO_AVISO);
        await expect(impAnt).toHaveAttribute('aria-invalid', 'true');
        await dlgAnt.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dlgAnt).toBeHidden();

        // Recibos (#importe) también avisa con 25.5
        await abrirRecibos(page);
        await page.getByRole('button', { name: 'Nuevo' }).click();
        const dlgRec = page.getByRole('dialog', { name: 'Detalle del recibo' });
        const impRec = dlgRec.locator('#importe input');
        await limpiarCampo(impRec);
        await impRec.pressSequentially('25.5');
        await expect(dlgRec.getByRole('status')).toContainText(TEXTO_AVISO);
        await expect(impRec).toHaveAttribute('aria-invalid', 'true');
        await dlgRec.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dlgRec).toBeHidden();
    });

    test('patrones legítimos de miles (1.234,56, 1.000, 12.345) y coma (25,5) conservan comportamiento sin aviso', async ({ paginaSesion: page }) => {
        await abrirCuentas(page);
        estado.cuenta = await nombre('e2e_cuenta', LIMITES.cuentas);
        registro.cuenta(estado.cuenta);

        await page.getByRole('button', { name: 'Nueva' }).click();
        const dlgCuenta = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
        await expect(dlgCuenta).toBeVisible();

        await dlgCuenta.locator('#nombre').fill(estado.cuenta);
        await dlgCuenta.locator('#tipo').click();
        await page.getByRole('option', { name: 'Corriente' }).click();

        const saldo = dlgCuenta.locator('#saldo_actual input');

        for (const [secuencia, esperado] of [
            ['1.000', /1\.000,00/],
            ['12.345', /12\.345,00/],
            ['25,5', /25,50/],
            ['1.234,56', /1\.234,56/]
        ]) {
            await limpiarCampo(saldo);
            await saldo.pressSequentially(secuencia);
            await saldo.press('Tab');
            await expect(saldo).toHaveValue(esperado);
            await expect(dlgCuenta.getByRole('status')).toHaveCount(0);
            await expect(saldo).not.toHaveAttribute('aria-invalid', 'true');
        }

        // Pegado de 1.000 y 1.234,56 sin aviso
        await pegarTexto(saldo, '1.000');
        await saldo.press('Tab');
        await expect(saldo).toHaveValue(/1\.000,00/);
        await expect(dlgCuenta.getByRole('status')).toHaveCount(0);

        await pegarTexto(saldo, '1.234,56');
        await saldo.press('Tab');
        await expect(saldo).toHaveValue(/1\.234,56/);
        await expect(dlgCuenta.getByRole('status')).toHaveCount(0);

        // Guardado real de 1.234,56 -> 1234.56 en API
        const alta = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/cuentas$/.test(r.url()));
        await dlgCuenta.getByRole('button', { name: 'Guardar' }).click();
        expect((await alta).status()).toBe(201);
        await expect(dlgCuenta).toBeHidden();

        const cuentas = await listadoApi(page, estado.api, '/api/cuentas');
        const guardada = cuentas.find((c) => c.nombre === estado.cuenta);
        expect(guardada).toBeTruthy();
        expect(Number(guardada.saldo_actual)).toBe(1234.56);
    });
});
