/**
 * Entrada de importes en texto (DC-93, U-34, U-33, U-35, D-U30).
 * ==============================================================
 *
 * Cubre la sustitución de `InputNumber` por `ImporteInput` basado en `InputText`
 * (`inputmode="decimal"`) e `src/utils/importeFormato.js` en las 4 vistas:
 * - O1: cero avisos intermedios y cero desplazamiento de layout al teclear `1.000`, `12.345` y `1.234,56`.
 * - D-A / D-B / D6: validación al confirmar (blur, Enter o Guardar sin Tab), error visible sin recortar ni
 *   descartar el texto tecleado, `Guardar` deshabilitado, corrección inmediata en `input`, `25.`/`25,` → `25,00 €`
 *   y `,5` → `0,50 €`; foco editable sin `€` ni puntos de miles (`D1-A`).
 * - D-N: `NumpadDecimal` con `.` traducido a `,` vía CDP (solo `keyDown` con `text` + `keyUp` sobre `<input type="text">`).
 * - O5: entrada sin eventos de teclado (`insertText`, sustituto declarado del pegado real no verificable en HTTP no seguro).
 * - D-L / U-33 / U-35 / D-U30: límites sin clamp en Cuentas (`±9999999999,99`) y Ahorros (`±99999999,99`, `importe_periodico >= 0`).
 * - Flujos reales `201` en las 4 vistas y `DC-30` al editar registros cuya API devuelve cadenas `DECIMAL`.
 * - F-81: alta manual de un pago de Anticipos en céntimos enteros (aviso de ajuste, importe enviado y bloqueo).
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, origenApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';
import { abrirCuentas, filaCuenta } from './helpers/timon.mjs';
import { abrirAhorros, abrirAnticipos, abrirFila, abrirRecibos, fila as filaUi } from './helpers/ui.mjs';

let estado = {};
const registro = crearRegistro();
const TEXTO_PUNTO = 'Has usado punto (.) con 1 o 2 dígitos detrás';

async function limpiarCampo(input) {
    await input.click();
    await input.press('Control+A');
    await input.press('Backspace');
}

async function teclearNumpadDecimal(cdp, locator, { antes, keyChar, despues }) {
    await limpiarCampo(locator);
    await locator.pressSequentially(antes);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'NumpadDecimal', key: keyChar, text: keyChar, windowsVirtualKeyCode: 110, nativeVirtualKeyCode: 110 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'NumpadDecimal', key: keyChar, windowsVirtualKeyCode: 110, nativeVirtualKeyCode: 110 });
    await locator.pressSequentially(despues);
}

test.describe('Importes es-ES: gramática, validación al confirmar, O1, O5 y D1-A (U-34)', () => {
    test.beforeEach(async ({ paginaSesion: page }) => {
        estado = { api: await origenApi(page) };
        await abrirCuentas(page);
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en entrada de importes (U-34)');
        }
        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('O1: teclear 1.000, 12.345 y 1.234,56 carácter a carácter no muestra avisos intermedios ni desplaza el layout', async ({ paginaSesion: page }) => {
        await page.getByRole('button', { name: 'Nueva' }).click();
        const dialogo = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
        await expect(dialogo).toBeVisible();

        await dialogo.locator('#nombre').fill('e2e_u34_o1');
        await dialogo.locator('#tipo').click();
        await page.getByRole('option', { name: 'Corriente' }).click();

        const saldo = dialogo.locator('#saldo_actual');
        const guardar = dialogo.getByRole('button', { name: 'Guardar' });

        for (const [secuencia, esperado] of [
            ['1.000', /1\.000,00\s*€$/],
            ['12.345', /12\.345,00\s*€$/],
            ['1.234,56', /1\.234,56\s*€$/]
        ]) {
            await limpiarCampo(saldo);
            const yInicial = await guardar.evaluate((el) => Math.round(el.getBoundingClientRect().y * 100) / 100);
            await dialogo.evaluate((dlg) => {
                window.__o1Alertas = 0;
                window.__o1Obs?.disconnect();
                window.__o1Obs = new MutationObserver(() => {
                    if (dlg.querySelector('[role="alert"]')) window.__o1Alertas++;
                });
                window.__o1Obs.observe(dlg, { childList: true, subtree: true, characterData: true, attributes: true });
            });

            for (const ch of secuencia) {
                await saldo.pressSequentially(ch);
                await expect(dialogo.getByRole('alert')).toHaveCount(0);
                await expect(saldo).not.toHaveAttribute('aria-invalid', 'true');
                const yActual = await guardar.evaluate((el) => Math.round(el.getBoundingClientRect().y * 100) / 100);
                expect(yActual - yInicial).toBe(0);
            }

            await saldo.press('Tab');
            const alertasDurante = await dialogo.evaluate(() => {
                window.__o1Obs?.disconnect();
                return window.__o1Alertas;
            });
            expect(alertasDurante).toBe(0);
            await expect(saldo).toHaveValue(esperado);
            await expect(dialogo.getByRole('alert')).toHaveCount(0);
            await expect(guardar).toBeEnabled();
            const yFinal = await guardar.evaluate((el) => Math.round(el.getBoundingClientRect().y * 100) / 100);
            expect(yFinal - yInicial).toBe(0);
        }

        // D1-A: al volver a enfocar 1.234,56 € pasa a texto editable sin € ni puntos de miles
        await saldo.click();
        await expect(saldo).toHaveValue('1234,56');

        await dialogo.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dialogo).toBeHidden();
    });

    test('inválidos al confirmar conservan el texto, bloquean Guardar (incluso sin Tab), corrigen en input y aceptan D6 (25., 25,, ,5)', async ({ paginaSesion: page }) => {
        await page.getByRole('button', { name: 'Nueva' }).click();
        const dialogo = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
        await expect(dialogo).toBeVisible();

        await dialogo.locator('#nombre').fill('e2e_u34_invalidos');
        await dialogo.locator('#tipo').click();
        await page.getByRole('option', { name: 'Corriente' }).click();

        const saldo = dialogo.locator('#saldo_actual');
        const guardar = dialogo.getByRole('button', { name: 'Guardar' });

        const peticiones = [];
        const observar = async (ruta) => {
            if (ruta.request().method() === 'POST') peticiones.push(ruta.request().postDataJSON());
            await ruta.continue();
        };
        await page.route(/\/api\/cuentas$/, observar);

        try {
            // Al teclear 25.5 antes de confirmar NO muestra error ni deshabilita Guardar
            await limpiarCampo(saldo);
            await saldo.pressSequentially('25.5');
            await expect(dialogo.getByRole('alert')).toHaveCount(0);
            await expect(guardar).toBeEnabled();

            // Al pulsar Guardar aún enfocado (sin Tab previo), el blur confirma, muestra error, bloquea y no envía POST
            await guardar.click({ force: true });
            await expect(saldo).toHaveValue('25.5');
            await expect(dialogo.getByRole('alert')).toContainText(TEXTO_PUNTO);
            await expect(saldo).toHaveAttribute('aria-invalid', 'true');
            const describedBy = await saldo.getAttribute('aria-describedby');
            expect(describedBy).toBeTruthy();
            await expect(dialogo.locator(`#${describedBy}`)).toContainText(TEXTO_PUNTO);
            await expect(guardar).toBeDisabled();
            expect(peticiones).toHaveLength(0);

            // Otros inválidos al confirmar con Tab conservan su texto exacto (incl. 0.500 por cero inicial en miles)
            for (const [entrada, fragmento] of [
                ['25.50', TEXTO_PUNTO],
                ['1.0', TEXTO_PUNTO],
                ['.5', TEXTO_PUNTO],
                ['25,555', '2 decimales'],
                ['0.500', 'válido'],
                ['1,234.56', 'válido']
            ]) {
                await limpiarCampo(saldo);
                await saldo.pressSequentially(entrada);
                await saldo.press('Tab');
                await expect(saldo).toHaveValue(entrada);
                await expect(dialogo.getByRole('alert')).toContainText(fragmento);
                await expect(saldo).toHaveAttribute('aria-invalid', 'true');
                await expect(guardar).toBeDisabled();
            }

            // Al corregir a 25,5, el error desaparece en el acto (sin esperar Tab) y rehabilita Guardar
            await saldo.click();
            await saldo.press('Control+A');
            await saldo.press('Backspace');
            await saldo.pressSequentially('25,5');
            await expect(dialogo.getByRole('alert')).toHaveCount(0);
            await expect(saldo).not.toHaveAttribute('aria-invalid', 'true');
            await expect(guardar).toBeEnabled();

            // D6: 25, y 25. -> 25,00 €; ,5 -> 0,50 €
            for (const [entrada, esperado] of [
                ['25,', /25,00\s*€$/],
                ['25.', /25,00\s*€$/],
                [',5', /0,50\s*€$/]
            ]) {
                await limpiarCampo(saldo);
                await saldo.pressSequentially(entrada);
                await saldo.press('Tab');
                await expect(saldo).toHaveValue(esperado);
                await expect(dialogo.getByRole('alert')).toHaveCount(0);
            }

            // O5: texto sin eventos de teclado (insertText, sustituto declarado de paste en HTTP no seguro)
            await limpiarCampo(saldo);
            await page.keyboard.insertText('25.5');
            await saldo.press('Tab');
            await expect(saldo).toHaveValue('25.5');
            await expect(dialogo.getByRole('alert')).toContainText(TEXTO_PUNTO);
            await expect(saldo).toHaveAttribute('aria-invalid', 'true');
            await expect(guardar).toBeDisabled();

            await limpiarCampo(saldo);
            await page.keyboard.insertText('25,5');
            await expect(dialogo.getByRole('alert')).toHaveCount(0);
            await saldo.press('Tab');
            await expect(saldo).toHaveValue(/25,50\s*€$/);
            await expect(guardar).toBeEnabled();

            await dialogo.getByRole('button', { name: 'Cancelar' }).click();
            await expect(dialogo).toBeHidden();
            expect(peticiones).toHaveLength(0);
        } finally {
            await page.unroute(/\/api\/cuentas$/, observar);
        }
    });
});

test.describe('Límites simétricos y no-clamp: Cuentas (U-33) y Ahorros (U-35, D-U30)', () => {
    test.beforeEach(async ({ paginaSesion: page }) => {
        estado = { api: await origenApi(page) };
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en límites de importes (U-33/U-35)');
        }
        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('Cuentas: bloquea ±10000000000 y 99999999999,99 sin clampar y guarda -25 y -9.999.999.999,99 (201)', async ({ paginaSesion: page }) => {
        await abrirCuentas(page);
        const cuentaNombre = await nombre('e2e_cuenta', LIMITES.cuentas);
        registro.cuenta(cuentaNombre);

        await page.getByRole('button', { name: 'Nueva' }).click();
        const dialogo = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
        await expect(dialogo).toBeVisible();

        await dialogo.locator('#nombre').fill(cuentaNombre);
        await dialogo.locator('#tipo').click();
        await page.getByRole('option', { name: 'Corriente' }).click();

        const saldo = dialogo.locator('#saldo_actual');
        const guardar = dialogo.getByRole('button', { name: 'Guardar' });

        for (const fuera of ['99999999999,99', '10000000000', '-10000000000']) {
            await limpiarCampo(saldo);
            await saldo.pressSequentially(fuera);
            await saldo.press('Tab');
            await expect(saldo).toHaveValue(fuera);
            await expect(dialogo.getByRole('alert')).toContainText('El saldo actual debe estar entre');
            await expect(saldo).toHaveAttribute('aria-invalid', 'true');
            await expect(guardar).toBeDisabled();
        }

        await limpiarCampo(saldo);
        await saldo.pressSequentially('-25');
        await saldo.press('Tab');
        await expect(saldo).toHaveValue(/-25,00\s*€$/);
        await expect(dialogo.getByRole('alert')).toHaveCount(0);
        await expect(guardar).toBeEnabled();

        const alta = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/cuentas$/.test(r.url()));
        await guardar.click();
        expect((await alta).status()).toBe(201);
        await expect(dialogo).toBeHidden();

        const fila = filaCuenta(page, cuentaNombre);
        const dlgEd = await abrirFila(fila, { page, titulo: 'Detalle de la cuenta' });
        const saldoEd = dlgEd.locator('#saldo_actual');
        const guardarEd = dlgEd.getByRole('button', { name: 'Guardar' });

        await limpiarCampo(saldoEd);
        await saldoEd.pressSequentially('-9999999999,99');
        await saldoEd.press('Tab');
        await expect(dlgEd.getByRole('alert')).toHaveCount(0);
        await expect(guardarEd).toBeEnabled();

        const edicion = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/cuentas$/.test(r.url()));
        await guardarEd.click();
        expect((await edicion).status()).toBe(201);
        await expect(dlgEd).toBeHidden();

        const cuentas = await listadoApi(page, estado.api, '/api/cuentas');
        const guardada = cuentas.find((c) => c.nombre === cuentaNombre);
        expect(Number(guardada?.saldo_actual)).toBe(-9999999999.99);
    });

    test('Cuentas: vaciar el IBAN, la descripción y el saldo en la pantalla los borra (F-77)', async ({ paginaSesion: page }) => {
        const cuentaNombre = await nombre('e2e_cuenta', LIMITES.cuentas);
        registro.cuenta(cuentaNombre);
        const cuerpo = { nombre: cuentaNombre, tipo: 'corriente', iban: `E2E${Date.now()}`, saldo_actual: 25, descripcion: 'con descripción', activa: 0 };
        expect((await peticionApi(page, estado.api, { metodo: 'POST', ruta: '/api/cuentas', cuerpo })).status).toBe(201);
        await abrirCuentas(page);

        await filaCuenta(page, cuentaNombre).locator('button:has(.pi-pencil)').click();
        const dlg = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
        await expect(dlg.locator('#iban')).toHaveValue(cuerpo.iban);
        await expect(dlg.locator('#descripcion')).toHaveValue(cuerpo.descripcion);
        for (const campo of ['#iban', '#descripcion', '#saldo_actual']) await limpiarCampo(dlg.locator(campo));

        const guardado = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/cuentas$/.test(r.url()));
        await dlg.getByRole('button', { name: 'Guardar' }).click();
        const respuesta = await guardado;
        expect(respuesta.status()).toBe(201);
        // La pantalla envía los tres campos vacíos: si omitiera alguno, el servidor conservaría lo guardado (DC-109)
        expect(respuesta.request().postDataJSON()).toMatchObject({ iban: null, descripcion: '', saldo_actual: null, activa: 0 });
        await expect(dlg).toBeHidden();

        const guardada = (await listadoApi(page, estado.api, '/api/cuentas')).find((c) => c.nombre === cuentaNombre);
        expect(guardada).toMatchObject({ iban: null, descripcion: '', saldo_actual: null, activa: 0 });
    });

    test('Ahorros: valida ±99.999.999,99 sin clamp en #ahorrado, #importe_periodico (min=0) e #importe de movimiento (U-35, D-U30)', async ({ paginaSesion: page }) => {
        await abrirAhorros(page);
        const ahorroNombre = await nombre('e2e_f44_aho', LIMITES.ahorros);
        registro.ahorro(ahorroNombre);

        await page.getByRole('button', { name: 'Nuevo' }).click();
        const dlg = page.getByRole('dialog', { name: 'Detalle del ahorro' });
        await expect(dlg).toBeVisible();

        await dlg.locator('#concepto').fill(ahorroNombre);
        const ahorrado = dlg.locator('#ahorrado');
        const sugerido = dlg.locator('#importe_periodico');
        const guardar = dlg.getByRole('button', { name: 'Guardar' });

        for (const fuera of ['100000000', '-100000000']) {
            await limpiarCampo(ahorrado);
            await ahorrado.pressSequentially(fuera);
            await ahorrado.press('Tab');
            await expect(ahorrado).toHaveValue(fuera);
            await expect(dlg.getByRole('alert')).toContainText('99.999.999,99');
            await expect(guardar).toBeDisabled();
        }

        await limpiarCampo(ahorrado);
        await ahorrado.pressSequentially('99999999,99');
        await ahorrado.press('Tab');
        await expect(dlg.getByRole('alert')).toHaveCount(0);

        // #importe_periodico: -25 da error y bloquea (D-U30); 100000000 da error; 25,50 guarda
        await limpiarCampo(sugerido);
        await sugerido.pressSequentially('-25');
        await sugerido.press('Tab');
        await expect(sugerido).toHaveValue('-25');
        await expect(dlg.getByRole('alert')).toContainText('negativo');
        await expect(guardar).toBeDisabled();

        await limpiarCampo(sugerido);
        await sugerido.pressSequentially('100000000');
        await sugerido.press('Tab');
        await expect(sugerido).toHaveValue('100000000');
        await expect(dlg.getByRole('alert')).toContainText('99.999.999,99');
        await expect(guardar).toBeDisabled();

        await limpiarCampo(sugerido);
        await sugerido.pressSequentially('25,50');
        await sugerido.press('Tab');
        await expect(guardar).toBeEnabled();

        const alta = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/ahorros$/.test(r.url()));
        await guardar.click();
        expect((await alta).status()).toBe(201);
        await expect(dlg).toBeHidden();

        // Movimiento: abrir diálogo de nuevo movimiento y validar ±99.999.999,99
        const fila = filaUi(page, ahorroNombre);
        await fila.locator('button:has(.pi-plus)').click();
        const dlgMov = page.getByRole('dialog', { name: 'Detalle del movimiento' });
        await expect(dlgMov).toBeVisible();
        const impMov = dlgMov.locator('#importe');
        const guardarMov = dlgMov.getByRole('button', { name: 'Guardar' });

        await dlgMov.locator('#fecha input').fill('15/06/2026');
        await dlgMov.locator('#fecha input').press('Tab');

        for (const fuera of ['100000000', '-100000000']) {
            await limpiarCampo(impMov);
            await impMov.pressSequentially(fuera);
            await impMov.press('Tab');
            await expect(impMov).toHaveValue(fuera);
            await expect(dlgMov.getByRole('alert')).toContainText('99.999.999,99');
            await expect(guardarMov).toBeDisabled();
        }
        await dlgMov.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dlgMov).toBeHidden();
    });
});

test.describe('NumpadDecimal, guardado 201 en las 4 vistas y DC-30 con cadenas DECIMAL', () => {
    test.beforeEach(async ({ paginaSesion: page }) => {
        estado = { api: await origenApi(page) };
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en guardado/NumpadDecimal/DC-30 de importes');
        }
        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test('NumpadDecimal (. -> ,) y guardado real 201 en Cuentas y Ahorros', async ({ paginaSesion: page }) => {
        const cdp = await page.context().newCDPSession(page);

        try {
            // 1. Cuentas (NumpadDecimal '.' y ',' + guardado 201 con 1.234,56)
            await abrirCuentas(page);
            const cta = await nombre('e2e_cuenta', LIMITES.cuentas);
            registro.cuenta(cta);
            await page.getByRole('button', { name: 'Nueva' }).click();
            const dlgCta = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
            await dlgCta.locator('#nombre').fill(cta);
            await dlgCta.locator('#tipo').click();
            await page.getByRole('option', { name: 'Corriente' }).click();

            const saldo = dlgCta.locator('#saldo_actual');
            await teclearNumpadDecimal(cdp, saldo, { antes: '25', keyChar: ',', despues: '5' });
            await saldo.press('Tab');
            await expect(saldo).toHaveValue(/25,50\s*€$/);

            await teclearNumpadDecimal(cdp, saldo, { antes: '1.234', keyChar: '.', despues: '56' });
            await saldo.press('Tab');
            await expect(saldo).toHaveValue(/1\.234,56\s*€$/);

            const resCta = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/cuentas$/.test(r.url()));
            await dlgCta.getByRole('button', { name: 'Guardar' }).click();
            expect((await resCta).status()).toBe(201);
            await expect(dlgCta).toBeHidden();

            const cuentas = await listadoApi(page, estado.api, '/api/cuentas');
            expect(Number(cuentas.find((c) => c.nombre === cta)?.saldo_actual)).toBe(1234.56);

            // 2. Ahorros (NumpadDecimal '.' + guardado 201)
            await abrirAhorros(page);
            const aho = await nombre('e2e_f44_aho', LIMITES.ahorros);
            registro.ahorro(aho);
            await page.getByRole('button', { name: 'Nuevo' }).click();
            const dlgAho = page.getByRole('dialog', { name: 'Detalle del ahorro' });
            await dlgAho.locator('#concepto').fill(aho);
            await teclearNumpadDecimal(cdp, dlgAho.locator('#ahorrado'), { antes: '100', keyChar: '.', despues: '25' });
            await dlgAho.locator('#ahorrado').press('Tab');
            await teclearNumpadDecimal(cdp, dlgAho.locator('#importe_periodico'), { antes: '25', keyChar: '.', despues: '5' });
            await dlgAho.locator('#importe_periodico').press('Tab');

            const resAho = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/ahorros$/.test(r.url()));
            await dlgAho.getByRole('button', { name: 'Guardar' }).click();
            expect((await resAho).status()).toBe(201);
            await expect(dlgAho).toBeHidden();

            const ahorros = await listadoApi(page, estado.api, '/api/ahorros');
            const ahoGuardado = ahorros.find((a) => String(a.concepto).toLowerCase() === aho);
            expect(Number(ahoGuardado?.ahorrado)).toBe(100.25);
            expect(Number(ahoGuardado?.importe_periodico)).toBe(25.5);
        } finally {
            await cdp.detach();
        }
    });

    test('NumpadDecimal (. -> ,), bloqueo de Guardar con texto inválido y guardado real 201 en Anticipos y Recibos', async ({ paginaSesion: page }) => {
        const cdp = await page.context().newCDPSession(page);

        try {
            // 3. Anticipos (bloqueo con 25.5, NumpadDecimal '.' + guardado 201)
            await abrirAnticipos(page);
            const ant = await nombre('e2e_f16_ant', LIMITES.anticipos);
            registro.anticipo(ant);
            await page.getByRole('button', { name: 'Nuevo' }).click();
            const dlgAnt = page.getByRole('dialog', { name: 'Detalle del anticipo' });
            await dlgAnt.locator('#concepto').fill(ant);
            await dlgAnt.locator('#cuenta_origen_id').click();
            await page.getByRole('option').first().click();

            const impAnt = dlgAnt.locator('#importe_original');
            await limpiarCampo(impAnt);
            await impAnt.pressSequentially('25.5');
            await impAnt.press('Tab');
            await expect(dlgAnt.getByRole('button', { name: 'Guardar' })).toBeDisabled();

            await teclearNumpadDecimal(cdp, impAnt, { antes: '250', keyChar: '.', despues: '75' });
            await impAnt.press('Tab');
            const resAnt = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/anticipos$/.test(r.url()));
            await dlgAnt.getByRole('button', { name: 'Guardar' }).click();
            expect((await resAnt).status()).toBe(201);
            await expect(dlgAnt).toBeHidden();

            const anticipos = await listadoApi(page, estado.api, '/api/anticipos');
            expect(Number(anticipos.find((a) => String(a.concepto).toLowerCase() === ant)?.importe_original)).toBe(250.75);

            // 4. Recibos (bloqueo con 25.5, NumpadDecimal '.' + guardado 201)
            await abrirRecibos(page);
            const rec = await nombre('e2e_anual', LIMITES.recibos);
            registro.recibo(rec);
            await page.getByRole('button', { name: 'Nuevo' }).click();
            const dlgRec = page.getByRole('dialog', { name: 'Detalle del recibo' });
            await dlgRec.locator('#concepto').fill(rec);
            await dlgRec.locator('#cuenta').click();
            await page.getByRole('option').first().click();
            await dlgRec.locator('#categoria').click();
            await page.getByRole('option').first().click();
            await dlgRec.locator('#periodicidad').click();
            await page.getByRole('option', { name: 'Anual' }).click();

            // Un alta manual exige al menos una fecha (F-75)
            await dlgRec.locator('#fecha input').fill(`15/06/${new Date().getFullYear()}`);
            await dlgRec.locator('#fecha input').press('Tab');

            const impRec = dlgRec.locator('#importe');
            await limpiarCampo(impRec);
            await impRec.pressSequentially('25.5');
            await impRec.press('Tab');
            await expect(dlgRec.getByRole('button', { name: 'Guardar' })).toBeDisabled();

            await teclearNumpadDecimal(cdp, impRec, { antes: '45', keyChar: '.', despues: '9' });
            await impRec.press('Tab');
            const resRec = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/recibos$/.test(r.url()));
            await dlgRec.getByRole('button', { name: 'Guardar' }).click();
            expect((await resRec).status()).toBe(201);
            await expect(dlgRec).toBeHidden();

            const recibos = await listadoApi(page, estado.api, '/api/recibos');
            expect(Number(recibos.find((r) => String(r.concepto).toLowerCase() === rec)?.importe)).toBe(45.9);
        } finally {
            await cdp.detach();
        }
    });

    test('Ajuste 1 (DC-30): al editar Cuentas y Ahorros los importes DECIMAL llegan como string, se muestran formateados y guardar sin cambios no envía POST', async ({ paginaSesion: page }) => {
        const cta = await nombre('e2e_cuenta', LIMITES.cuentas);
        const aho = await nombre('e2e_f44_aho', LIMITES.ahorros);
        registro.cuenta(cta);
        registro.ahorro(aho);

        const rCta = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/cuentas',
            cuerpo: { nombre: cta, tipo: 'corriente', iban: null, saldo_actual: 1234.56, descripcion: '', activa: 1 }
        });
        expect(rCta.status).toBe(201);
        const cuentas = await listadoApi(page, estado.api, '/api/cuentas');
        expect(typeof cuentas.find((c) => c.nombre === cta)?.saldo_actual).toBe('string');

        const rAho = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/ahorros',
            cuerpo: { concepto: aho, descripcion: null, ahorrado: 1234.56, fecha_objetivo: null, periodicidad: null, importe_periodico: 25.5, activo: 1, es_privado: 0 }
        });
        expect(rAho.status).toBe(201);
        const ahorros = await listadoApi(page, estado.api, '/api/ahorros');
        expect(typeof ahorros.find((a) => String(a.concepto).toLowerCase() === aho)?.ahorrado).toBe('string');

        let posts = 0;
        const contarPosts = async (ruta) => {
            if (ruta.request().method() === 'POST') posts++;
            await ruta.continue();
        };
        await page.route(/\/api\/(cuentas|ahorros)$/, contarPosts);

        try {
            await abrirCuentas(page);
            const dlgCta = await abrirFila(filaCuenta(page, cta), { page, titulo: 'Detalle de la cuenta' });
            await expect(dlgCta.locator('#saldo_actual')).toHaveValue(/1\.234,56\s*€$/);
            await dlgCta.getByRole('button', { name: 'Guardar' }).click();
            await expect(page.getByText('No se ha cambiado nada.')).toBeVisible();
            await expect(dlgCta).toBeHidden();

            await abrirAhorros(page);
            const dlgAho = await abrirFila(filaUi(page, aho), { page, titulo: 'Detalle del ahorro' });
            await expect(dlgAho.locator('#ahorrado')).toHaveValue(/1\.234,56\s*€$/);
            await expect(dlgAho.locator('#importe_periodico')).toHaveValue(/25,50\s*€$/);
            await dlgAho.getByRole('button', { name: 'Guardar' }).click();
            await expect(page.getByText('No se ha cambiado nada.')).toBeVisible();
            await expect(dlgAho).toBeHidden();

            expect(posts).toBe(0);
        } finally {
            await page.unroute(/\/api\/(cuentas|ahorros)$/, contarPosts);
        }
    });

    test('Ajuste 1 (DC-30): al editar Anticipos y Recibos los importes DECIMAL llegan como string, se muestran formateados y guardar sin cambios no envía POST', async ({ paginaSesion: page }) => {
        const cta = await nombre('e2e_cuenta', LIMITES.cuentas);
        const ant = await nombre('e2e_f16_ant', LIMITES.anticipos);
        const rec = await nombre('e2e_anual', LIMITES.recibos);
        registro.cuenta(cta);
        registro.anticipo(ant);
        registro.recibo(rec);

        const rCta = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/cuentas',
            cuerpo: { nombre: cta, tipo: 'corriente', iban: null, saldo_actual: 100, descripcion: '', activa: 1 }
        });
        expect(rCta.status).toBe(201);
        const ctaRow = (await listadoApi(page, estado.api, '/api/cuentas')).find((c) => c.nombre === cta);
        const catNombre = (await listadoApi(page, estado.api, '/api/categorias'))[0]?.nombre;
        expect(catNombre).toBeTruthy();

        const rAnt = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/anticipos',
            cuerpo: { concepto: ant, descripcion: null, cuenta_origen_id: ctaRow.id, importe_original: 1234.56, pago_sugerido: 25.5, fecha_inicio: '2026-05-01', fecha_fin_prevista: null, periodicidad: 'mensual', estado: 'activo', es_privado: 0 }
        });
        expect(rAnt.status).toBe(201);
        const anticipos = await listadoApi(page, estado.api, '/api/anticipos');
        expect(typeof anticipos.find((a) => String(a.concepto).toLowerCase() === ant)?.importe_original).toBe('string');

        const rRec = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/recibos',
            cuerpo: {
                concepto: rec,
                categoria: catNombre,
                cuenta_id: ctaRow.id,
                importe: 1234.56,
                periodicidad: 'anual',
                modoFechas: 'auto',
                fecha_inicial: `${new Date().getFullYear()}-05-01`,
                cargo: [],
                es_privado: 0
            }
        });
        expect(rRec.status).toBe(201);
        const recibos = await listadoApi(page, estado.api, '/api/recibos');
        expect(typeof recibos.find((r) => String(r.concepto).toLowerCase() === rec)?.importe).toBe('string');

        let posts = 0;
        const contarPosts = async (ruta) => {
            if (ruta.request().method() === 'POST') posts++;
            await ruta.continue();
        };
        await page.route(/\/api\/(anticipos|recibos)$/, contarPosts);

        try {
            await abrirAnticipos(page);
            const dlgAnt = await abrirFila(filaUi(page, ant), { page, titulo: 'Detalle del anticipo' });
            await expect(dlgAnt.locator('#importe_original')).toHaveValue(/1\.234,56\s*€$/);
            await expect(dlgAnt.locator('#pago_sugerido')).toHaveValue(/25,50\s*€$/);
            await dlgAnt.getByRole('button', { name: 'Guardar' }).click();
            await expect(page.getByText('No se ha cambiado nada.')).toBeVisible();
            await expect(dlgAnt).toBeHidden();

            await abrirRecibos(page);
            const dlgRec = await abrirFila(filaUi(page, rec), { page, titulo: 'Detalle del recibo' });
            await expect(dlgRec.locator('#importe')).toHaveValue(/1\.234,56\s*€$/);
            await dlgRec.getByRole('button', { name: 'Guardar' }).click();
            await expect(page.getByText('No se ha cambiado nada.')).toBeVisible();
            await expect(dlgRec).toBeHidden();

            expect(posts).toBe(0);
        } finally {
            await page.unroute(/\/api\/(anticipos|recibos)$/, contarPosts);
        }
    });

    test('Objeción 2: cerrar un diálogo con error (Cancelar/Escape) no deja Guardar bloqueado al reabrir en Cuentas y Ahorros', async ({ paginaSesion: page }) => {
        const cta = await nombre('e2e_cuenta', LIMITES.cuentas);
        const aho = await nombre('e2e_f44_aho', LIMITES.ahorros);
        registro.cuenta(cta);
        registro.ahorro(aho);

        expect((await peticionApi(page, estado.api, { metodo: 'POST', ruta: '/api/cuentas', cuerpo: { nombre: cta, tipo: 'corriente', iban: null, saldo_actual: 50, descripcion: '', activa: 1 } })).status).toBe(201);
        const rAho = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/ahorros',
            cuerpo: { concepto: aho, descripcion: null, ahorrado: 50, fecha_objetivo: null, periodicidad: null, importe_periodico: 10, activo: 1, es_privado: 0 }
        });
        expect(rAho.status).toBe(201);

        // Cuentas: error -> Cancelar -> reabrir alta y edición válidos
        await abrirCuentas(page);
        await page.getByRole('button', { name: 'Nueva' }).click();
        const dlgCta = page.getByRole('dialog', { name: 'Detalle de la cuenta' });
        await limpiarCampo(dlgCta.locator('#saldo_actual'));
        await dlgCta.locator('#saldo_actual').pressSequentially('25.5');
        await dlgCta.locator('#saldo_actual').press('Tab');
        await expect(dlgCta.getByRole('button', { name: 'Guardar' })).toBeDisabled();
        await dlgCta.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dlgCta).toBeHidden();

        await page.getByRole('button', { name: 'Nueva' }).click();
        await dlgCta.locator('#nombre').fill('e2e_cta_limpia');
        await dlgCta.locator('#tipo').click();
        await page.getByRole('option', { name: 'Corriente' }).click();
        await expect(dlgCta.getByRole('alert')).toHaveCount(0);
        await expect(dlgCta.getByRole('button', { name: 'Guardar' })).toBeEnabled();
        await dlgCta.getByRole('button', { name: 'Cancelar' }).click();

        const dlgCtaEd = await abrirFila(filaCuenta(page, cta), { page, titulo: 'Detalle de la cuenta' });
        await expect(dlgCtaEd.getByRole('alert')).toHaveCount(0);
        await expect(dlgCtaEd.getByRole('button', { name: 'Guardar' })).toBeEnabled();
        await dlgCtaEd.getByRole('button', { name: 'Cancelar' }).click();

        // Ahorros: error -> Escape -> reabrir alta y edición válidos
        await abrirAhorros(page);
        await page.getByRole('button', { name: 'Nuevo' }).click();
        const dlgAho = page.getByRole('dialog', { name: 'Detalle del ahorro' });
        await limpiarCampo(dlgAho.locator('#ahorrado'));
        await dlgAho.locator('#ahorrado').pressSequentially('25.5');
        await dlgAho.locator('#ahorrado').press('Tab');
        await expect(dlgAho.getByRole('button', { name: 'Guardar' })).toBeDisabled();
        await page.keyboard.press('Escape');
        await expect(dlgAho).toBeHidden();

        await page.getByRole('button', { name: 'Nuevo' }).click();
        await dlgAho.locator('#concepto').fill('e2e_aho_limpio');
        await expect(dlgAho.getByRole('alert')).toHaveCount(0);
        await expect(dlgAho.getByRole('button', { name: 'Guardar' })).toBeEnabled();
        await dlgAho.getByRole('button', { name: 'Cancelar' }).click();

        const dlgAhoEd = await abrirFila(filaUi(page, aho), { page, titulo: 'Detalle del ahorro' });
        await expect(dlgAhoEd.getByRole('alert')).toHaveCount(0);
        await expect(dlgAhoEd.getByRole('button', { name: 'Guardar' })).toBeEnabled();
        await dlgAhoEd.getByRole('button', { name: 'Cancelar' }).click();
    });

    test('Objeción 2: cerrar un diálogo con error (Cancelar/Escape) no deja Guardar bloqueado al reabrir en Anticipos y Recibos', async ({ paginaSesion: page }) => {
        const cta = await nombre('e2e_cuenta', LIMITES.cuentas);
        const ant = await nombre('e2e_f16_ant', LIMITES.anticipos);
        registro.cuenta(cta);
        registro.anticipo(ant);

        expect((await peticionApi(page, estado.api, { metodo: 'POST', ruta: '/api/cuentas', cuerpo: { nombre: cta, tipo: 'corriente', iban: null, saldo_actual: 50, descripcion: '', activa: 1 } })).status).toBe(201);
        const ctaId = (await listadoApi(page, estado.api, '/api/cuentas')).find((c) => c.nombre === cta)?.id;
        const rAnt = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/anticipos',
            cuerpo: {
                concepto: ant,
                descripcion: null,
                cuenta_origen_id: ctaId,
                importe_original: 100,
                pago_sugerido: 20,
                fecha_inicio: '2026-05-01',
                fecha_fin_prevista: null,
                periodicidad: 'mensual',
                estado: 'activo',
                es_privado: 0
            }
        });
        expect(rAnt.status).toBe(201);

        // Anticipos: error -> Escape -> reabrir alta y edición válidos
        await abrirAnticipos(page);
        await page.getByRole('button', { name: 'Nuevo' }).click();
        const dlgAnt = page.getByRole('dialog', { name: 'Detalle del anticipo' });
        await limpiarCampo(dlgAnt.locator('#importe_original'));
        await dlgAnt.locator('#importe_original').pressSequentially('25.5');
        await dlgAnt.locator('#importe_original').press('Tab');
        await expect(dlgAnt.getByRole('button', { name: 'Guardar' })).toBeDisabled();
        await page.keyboard.press('Escape');
        await expect(dlgAnt).toBeHidden();

        await page.getByRole('button', { name: 'Nuevo' }).click();
        await dlgAnt.locator('#concepto').fill('e2e_ant_limpio');
        await dlgAnt.locator('#cuenta_origen_id').click();
        await page.getByRole('option').first().click();
        await expect(dlgAnt.getByRole('alert')).toHaveCount(0);
        await expect(dlgAnt.getByRole('button', { name: 'Guardar' })).toBeEnabled();
        await dlgAnt.getByRole('button', { name: 'Cancelar' }).click();

        const dlgAntEd = await abrirFila(filaUi(page, ant), { page, titulo: 'Detalle del anticipo' });
        await expect(dlgAntEd.getByRole('alert')).toHaveCount(0);
        await expect(dlgAntEd.getByRole('button', { name: 'Guardar' })).toBeEnabled();
        await dlgAntEd.getByRole('button', { name: 'Cancelar' }).click();

        // Recibos: error -> Cancelar -> reabrir alta válido
        await abrirRecibos(page);
        await page.getByRole('button', { name: 'Nuevo' }).click();
        const dlgRec = page.getByRole('dialog', { name: 'Detalle del recibo' });
        await limpiarCampo(dlgRec.locator('#importe'));
        await dlgRec.locator('#importe').pressSequentially('25.5');
        await dlgRec.locator('#importe').press('Tab');
        await expect(dlgRec.getByRole('button', { name: 'Guardar' })).toBeDisabled();
        await dlgRec.getByRole('button', { name: 'Cancelar' }).click();
        await expect(dlgRec).toBeHidden();

        await page.getByRole('button', { name: 'Nuevo' }).click();
        await expect(dlgRec.getByRole('alert')).toHaveCount(0);
        await expect(dlgRec.getByRole('button', { name: 'Guardar' })).toBeEnabled();
        await dlgRec.getByRole('button', { name: 'Cancelar' }).click();
    });
});

test.describe('Límites de importe en Anticipos y Recibos (U-35, F-75, F-76)', () => {
    const POR_ENCIMA = '100000000';
    const MAXIMO = '99999999,99';
    let envios = [];
    const anotar = (peticion) => {
        if (peticion.method() === 'POST' && /\/api\/(anticipos|anticipos\/pagos|recibos)$/.test(peticion.url())) envios.push(peticion.postDataJSON());
    };

    test.beforeEach(async ({ paginaSesion: page }) => {
        estado = { api: await origenApi(page) };
        envios = [];
        page.on('request', anotar);
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        page.off('request', anotar);
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en límites de Anticipos y Recibos (U-35)');
        }
        await registro.limpiar(clienteDePagina(page, estado.api));
    });

    const guardarDe = (dialogo) => dialogo.getByRole('button', { name: 'Guardar' });
    const teclear = async (campo, texto) => {
        await limpiarCampo(campo);
        if (texto) await campo.pressSequentially(texto);
        await campo.press('Tab');
    };
    /** El texto se conserva sin recortar, el error se ve y Guardar queda bloqueado. */
    const rechaza = async (dialogo, campo, texto, mensaje) => {
        await teclear(campo, texto);
        await expect(campo).toHaveValue(texto);
        await expect(campo).toHaveAttribute('aria-invalid', 'true');
        await expect(dialogo.getByRole('alert')).toHaveText(mensaje);
        await expect(guardarDe(dialogo)).toBeDisabled();
    };
    const acepta = async (dialogo, campo, texto) => {
        await teclear(campo, texto);
        await expect(dialogo.getByRole('alert')).toHaveCount(0);
        await expect(guardarDe(dialogo)).toBeEnabled();
    };
    /** Vacío no es un error de formato: lo bloquea la vista con su propio texto. */
    const exige = async (dialogo, campo, mensaje) => {
        await teclear(campo, '');
        await expect(dialogo.getByText(mensaje, { exact: true })).toBeVisible();
        await expect(guardarDe(dialogo)).toBeDisabled();
    };
    const guardar = async (page, dialogo, ruta) => {
        const respuesta = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(ruta));
        await guardarDe(dialogo).click();
        expect((await respuesta).status()).toBe(201);
        await expect(dialogo).toBeHidden();
    };

    const crear = async (page, ruta, cuerpo) => {
        const { status, texto } = await peticionApi(page, estado.api, { metodo: 'POST', ruta, cuerpo });
        expect(status, texto).toBe(201);
    };

    /** Diálogo de alta de un anticipo con concepto y cuenta; faltan los importes. */
    const abrirAltaAnticipo = async (page) => {
        const concepto = await nombre('e2e_f16_ant', LIMITES.anticipos);
        registro.anticipo(concepto);

        await abrirAnticipos(page);
        await page.getByRole('button', { name: 'Nuevo' }).click();
        const dlg = page.getByRole('dialog', { name: 'Detalle del anticipo' });
        await dlg.locator('#concepto').fill(concepto);
        await dlg.locator('#cuenta_origen_id').click();
        await page.getByRole('option').first().click();

        return { dlg, original: dlg.locator('#importe_original'), sugerido: dlg.locator('#pago_sugerido') };
    };

    test('Anticipos: importe de 0 al máximo', async ({ paginaSesion: page }) => {
        const { dlg, original } = await abrirAltaAnticipo(page);

        await rechaza(dlg, original, POR_ENCIMA, /entre 0,00\s€ y 99\.999\.999,99\s€/);
        await rechaza(dlg, original, '-0,01', 'El importe no puede ser negativo.');
        await exige(dlg, original, 'El importe es obligatorio');
        await acepta(dlg, original, '0');
        await acepta(dlg, original, MAXIMO);
        expect(envios).toEqual([]);
    });

    test('Anticipos: pago sugerido de 0 al máximo, o vacío', async ({ paginaSesion: page }) => {
        const { dlg, original, sugerido } = await abrirAltaAnticipo(page);

        await rechaza(dlg, sugerido, POR_ENCIMA, /entre 0,00\s€ y 99\.999\.999,99\s€/);
        await rechaza(dlg, sugerido, '-5', 'El importe no puede ser negativo.');
        await acepta(dlg, sugerido, '');
        await acepta(dlg, original, '100');
        expect(envios).toEqual([]);
        await guardar(page, dlg, '/api/anticipos');
        expect([envios[0].importe_original, envios[0].pago_sugerido]).toEqual([100, null]);
    });

    test('Anticipos: pago desde 0,01 € hasta el máximo', async ({ paginaSesion: page }) => {
        const concepto = await nombre('e2e_f16_ant', LIMITES.anticipos);
        registro.anticipo(concepto);
        const [cuenta] = await listadoApi(page, estado.api, '/api/cuentas');
        await crear(page, '/api/anticipos', { concepto, importe_original: 100, fecha_inicio: `${new Date().getFullYear()}-01-15`, estado: 'activo', cuenta_origen_id: cuenta.id });
        await abrirAnticipos(page);

        // Sin pago sugerido, el alta de un pago se abre sin importe: Guardar está bloqueado y se dice por qué
        await filaUi(page, concepto).locator('button:has(.pi-plus)').click();
        const dlgPago = page.getByRole('dialog', { name: 'Detalle del pago' });
        const importe = dlgPago.locator('#pago_importe');
        await expect(dlgPago.getByText('El importe debe ser mayor que 0', { exact: true })).toBeVisible();
        await expect(guardarDe(dlgPago)).toBeDisabled();
        await rechaza(dlgPago, importe, '0', /mayor o igual que 0,01\s€/);
        await rechaza(dlgPago, importe, '-1', /mayor o igual que 0,01\s€/);
        await rechaza(dlgPago, importe, POR_ENCIMA, /entre 0,01\s€ y 99\.999\.999,99\s€/);
        await acepta(dlgPago, importe, MAXIMO);
        await exige(dlgPago, importe, 'El importe debe ser mayor que 0');
        envios = [];
        await acepta(dlgPago, importe, '0,01');
        await guardar(page, dlgPago, '/api/anticipos/pagos');
        expect(envios.map((e) => e.importe)).toEqual([0.01]);
    });

    const FUERA = /entre 0,01\s€ y 99\.999\.999,99\s€/;

    /** Bimestral de `importe` € con un cargo pendiente el 15 de junio de este año, ya visible en Recibos. */
    const abrirConBimestral = async (page, importe) => {
        const concepto = await nombre('e2e_bimestral', LIMITES.recibos);
        registro.recibo(concepto);
        const [[cuenta], [categoria]] = [await listadoApi(page, estado.api, '/api/cuentas'), await listadoApi(page, estado.api, '/api/categorias')];
        const cargo = [{ fecha: `${new Date().getFullYear()}-06-15`, estado: 'pendiente', comentario: '', activo: 1 }];
        await crear(page, '/api/recibos', { concepto, periodicidad: 'bimestral', importe, categoria: categoria.nombre, cuenta_id: cuenta.id, modoFechas: 'manual', cargo });
        await abrirRecibos(page);

        return concepto;
    };

    /** Diálogo de alta de un bimestral con concepto, cuenta y periodicidad; faltan el importe, la categoría y la fecha. */
    const abrirAltaBimestral = async (page) => {
        const concepto = await nombre('e2e_bimestral', LIMITES.recibos);
        registro.recibo(concepto);

        await abrirRecibos(page);
        await page.getByRole('button', { name: 'Nuevo' }).click();
        const dlg = page.getByRole('dialog', { name: 'Detalle del recibo' });
        await dlg.locator('#concepto').fill(concepto);
        await dlg.locator('#cuenta').click();
        await page.getByRole('option').first().click();
        await dlg.locator('#periodicidad').click();
        await page.getByRole('option', { name: 'Bimestral' }).click();

        return { dlg, importe: dlg.locator('#importe') };
    };

    test('Recibos: el alta rechaza un importe fuera de rango y pide el 0 y el vacío en «Faltan datos»', async ({ paginaSesion: page }) => {
        const { dlg, importe } = await abrirAltaBimestral(page);

        await rechaza(dlg, importe, POR_ENCIMA, FUERA);
        await rechaza(dlg, importe, '-0,01', FUERA);
        // Falta también la categoría: el aviso sigue enumerando todo lo que falta
        for (const texto of ['0', '']) {
            await acepta(dlg, importe, texto);
            await guardarDe(dlg).click();
            const aviso = page.getByText('Faltan campos obligatorios: importe (mayor que 0), categoría.', { exact: true });
            await expect(aviso.first()).toBeVisible();
            await page.locator('.p-toast-close-button').first().click();
            await expect(aviso).toHaveCount(0);
        }
        expect(envios).toEqual([]);
    });

    test('Recibos: el alta admite el importe de 0,01 € al máximo', async ({ paginaSesion: page }) => {
        const { dlg, importe } = await abrirAltaBimestral(page);

        await dlg.locator('#categoria').click();
        await page.getByRole('option').first().click();
        await dlg.locator('#fecha input').fill(`15/06/${new Date().getFullYear()}`);
        await dlg.locator('#fecha input').press('Tab');
        await acepta(dlg, importe, MAXIMO);
        await acepta(dlg, importe, '0,01');
        await guardar(page, dlg, '/api/recibos');
        expect(envios.map((e) => e.importe)).toEqual([0.01]);
    });

    test('Recibos: importe del recibo agrupado hasta el máximo', async ({ paginaSesion: page }) => {
        const concepto = await abrirConBimestral(page, 0.01);
        const dlg = page.getByRole('dialog', { name: 'Detalle del recibo' });
        const filaRecibo = filaUi(page, concepto);
        await filaRecibo.locator('button:has(.pi-pencil)').first().click();
        await rechaza(dlg, dlg.locator('#importe'), POR_ENCIMA, FUERA);
        await acepta(dlg, dlg.locator('#importe'), '50');
        envios = [];
        await guardar(page, dlg, '/api/recibos');
        expect(envios.map((e) => e.importe)).toEqual([50]);
    });

    test('Recibos: importe de un cargo de 0 al máximo', async ({ paginaSesion: page }) => {
        const concepto = await abrirConBimestral(page, 50);
        const dlg = page.getByRole('dialog', { name: 'Detalle del recibo' });
        await filaUi(page, concepto).locator('button[aria-expanded]').click();
        const expansion = page.locator('tr.p-datatable-row-expansion').filter({ has: page.locator('.pi-pencil') });
        await expansion.locator('button:has(.pi-pencil)').first().click();
        const cargo = dlg.locator('#importe_cargo');
        await rechaza(dlg, cargo, POR_ENCIMA, /entre 0,00\s€ y 99\.999\.999,99\s€/);
        await rechaza(dlg, cargo, '-5', 'El importe no puede ser negativo.');
        await acepta(dlg, cargo, MAXIMO);
        await exige(dlg, cargo, 'El importe es obligatorio.');
        envios = [];
        await acepta(dlg, cargo, '0');
        await guardar(page, dlg, '/api/recibos');
        expect(envios.map((e) => e.cargo.filter((c) => c.id).map((c) => c.importe))).toEqual([[0]]);
        const [guardado] = (await listadoApi(page, estado.api, '/api/recibos')).filter((r) => r.concepto === concepto);
        expect([Number(guardado.importe), Number(guardado.importe_cargo)]).toEqual([50, 0]);
    });
});

test.describe('Alta manual de un pago de Anticipos en céntimos enteros (F-81, DC-94)', () => {
    let altas = [];
    const anotarAlta = (peticion) => {
        if (peticion.method() === 'POST' && /\/api\/anticipos\/pagos$/.test(peticion.url())) altas.push(peticion.postDataJSON());
    };

    test.beforeEach(async ({ paginaSesion: page }) => {
        estado = { api: await origenApi(page) };
        altas = [];
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        page.off('request', anotarAlta);
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en el alta manual de un pago (F-81)');
        }
        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    /**
     * Crea por API un anticipo con sus pagos pendientes y deja abierto «Añadir un pago» con `importe` escrito.
     * Sin periodicidad y con `pago_sugerido: 0` el servidor no genera plan: es un estado que el propio formulario
     * permite guardar (solo exige sugerido positivo si hay periodicidad), así que no depende de F-76.
     */
    async function prepararAlta(page, { principal, pendientes, importe }) {
        const concepto = await nombre('e2e_f16_ant', LIMITES.anticipos);
        registro.anticipo(concepto);
        const cuentaId = (await listadoApi(page, estado.api, '/api/cuentas'))[0].id;
        const crear = async (ruta, cuerpo) => {
            const respuesta = await peticionApi(page, estado.api, { metodo: 'POST', ruta, cuerpo });
            expect(respuesta.status, respuesta.texto).toBe(201);
        };

        await crear('/api/anticipos', {
            concepto,
            importe_original: principal,
            pago_sugerido: 0,
            fecha_inicio: '2027-01-15',
            fecha_fin_prevista: null,
            descripcion: '',
            estado: 'activo',
            cuenta_origen_id: cuentaId,
            periodicidad: null
        });
        const anticipoId = (await listadoApi(page, estado.api, '/api/anticipos')).find((a) => a.concepto === concepto).id;
        const leerImportes = async () => (await listadoApi(page, estado.api, `/api/anticipos/${anticipoId}/pagos`)).map((p) => p.importe);
        expect(await leerImportes()).toEqual([]);

        for (const [i, pendiente] of pendientes.entries()) {
            await crear('/api/anticipos/pagos', {
                anticipo_id: anticipoId,
                importe: pendiente,
                fecha: `2027-0${i + 1}-15`,
                tipo: 'regular',
                descripcion: '',
                estado: 'pendiente',
                cuenta_destino_id: cuentaId
            });
        }

        await abrirAnticipos(page);
        const filaAnticipo = filaUi(page, concepto);
        await filaAnticipo.locator('button[aria-expanded]').click();
        // El alta usa los pagos ya cargados en la pantalla: se espera a verlos todos
        await expect(page.locator('tr.p-datatable-row-expansion').filter({ hasText: concepto }).locator('table tbody tr:has(.pi-trash)')).toHaveCount(pendientes.length);
        await filaAnticipo.locator('button:has(.pi-plus)').click();

        const dialogo = page.getByRole('dialog', { name: 'Detalle del pago' });
        await expect(dialogo).toBeVisible();
        await limpiarCampo(dialogo.locator('#pago_importe'));
        await dialogo.locator('#pago_importe').pressSequentially(importe);
        await dialogo.locator('#pago_importe').press('Tab');

        altas = [];
        page.on('request', anotarAlta);
        await dialogo.getByRole('button', { name: 'Guardar' }).click();

        return { dialogo, leerImportes };
    }

    test('0,20 € sobre 0,30 € con 0,10 € planificados se guarda sin aviso de ajuste', async ({ paginaSesion: page }) => {
        const { dialogo, leerImportes } = await prepararAlta(page, { principal: 0.3, pendientes: [0.1], importe: '0,20' });

        await expect(page.getByRole('alert').filter({ hasText: 'Pago guardado' })).toBeVisible();
        // Lectura inmediata: `toHaveCount(0)` reintentaría hasta que el aviso caducase a los 5 s
        expect(await page.getByRole('alert').filter({ hasText: 'Ajuste de Importe' }).count()).toBe(0);
        await expect(dialogo).toBeHidden();
        expect(altas.map((a) => Number(a.importe))).toEqual([0.2]);
        expect(await leerImportes()).toEqual(['0.10', '0.20']);
    });

    test('0,21 € sobre 0,30 € con 0,10 € planificados se ajusta a 0,20 € con aviso', async ({ paginaSesion: page }) => {
        const { dialogo, leerImportes } = await prepararAlta(page, { principal: 0.3, pendientes: [0.1], importe: '0,21' });

        await expect(page.getByRole('alert').filter({ hasText: 'se ajustó a 0.20€' })).toBeVisible();
        await expect(dialogo).toBeHidden();
        expect(altas.map((a) => Number(a.importe))).toEqual([0.2]);
        expect(await leerImportes()).toEqual(['0.10', '0.20']);
    });

    test('0,90 € cubiertos por 0,29 + 0,30 + 0,31 € bloquean el alta sin enviar nada', async ({ paginaSesion: page }) => {
        const { dialogo, leerImportes } = await prepararAlta(page, { principal: 0.9, pendientes: [0.29, 0.3, 0.31], importe: '0,10' });

        await expect(page.getByRole('alert').filter({ hasText: 'ya cubren el anticipo' })).toBeVisible();
        await expect(dialogo).toBeHidden();
        expect(altas).toEqual([]);
        expect(await leerImportes()).toEqual(['0.29', '0.30', '0.31']);
    });
});
