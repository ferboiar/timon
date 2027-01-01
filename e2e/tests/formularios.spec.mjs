/**
 * Formularios: envío único, límites de texto, inicial en mayúscula y exportación (U-31, U-32, U-47, U-48, U-49).
 * =============================================================================================================
 *
 * - U-49 y U-48: mientras guarda, el botón queda desactivado. Cada alta se hace con un doble clic y la petición se
 *   retrasa 600 ms, como en F-104. Se cuentan las peticiones y los registros creados.
 * - U-31: los campos no recortan lo que se pega; si se pasa del límite del servidor, lo dicen y no dejan guardar.
 * - U-32: editar un nombre que empieza por «ß» no lo cambia.
 * - U-47: un importe sin valor sale vacío en el CSV. El texto se lee del `Blob`; no se descarga ningún fichero.
 *
 * Cambiar la contraseña usa el mismo envío único, pero no se prueba aquí: cambiaría la de una cuenta de la suite.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { listadoApi, origenApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, contrasenaDeUsuario, crearRegistro, emailDeUsuario, nombre } from './helpers/datos.mjs';
import { abrirAjustes, abrirCategorias, abrirCuentas, dialogoCategoria, dialogoUsuario, filaCuenta } from './helpers/timon.mjs';
import { abrirAhorros, abrirAnticipos, abrirFila, abrirRecibos, fila } from './helpers/ui.mjs';

const ANIO = new Date().getFullYear();
const registro = crearRegistro();
let api = null;

const guardarDe = (dialogo) => dialogo.getByRole('button', { name: 'Guardar' });
const elegir = async (page, dialogo, campo, opcion = null) => {
    await dialogo.locator(campo).click();
    await (opcion ? page.getByRole('option', { name: opcion }) : page.getByRole('option').first()).click();
};
const crear = async (page, ruta, cuerpo) => {
    const { status, texto } = await peticionApi(page, api, { metodo: 'POST', ruta, cuerpo });
    expect(status, texto).toBe(201);
};
const abrirAlta = async (page, titulo, boton = 'Nuevo') => {
    await page.getByRole('button', { name: boton }).click();
    const dialogo = page.getByRole('dialog', { name: titulo });
    await expect(dialogo).toBeVisible();
    return dialogo;
};
/** Escribe de una vez, como al pegar: respeta `maxlength`, a diferencia de `fill`. */
const pegar = async (page, campo, texto) => {
    await campo.fill('');
    await campo.focus();
    await page.keyboard.insertText(texto);
    await expect(campo).toHaveValue(texto);
};
const crearAnticipo = async (page, extra = {}) => {
    const concepto = await nombre('e2e_f16_ant', LIMITES.anticipos);
    registro.anticipo(concepto);
    const [cuenta] = await listadoApi(page, api, '/api/cuentas');
    await crear(page, '/api/anticipos', { concepto, importe_original: 100, fecha_inicio: `${ANIO}-01-15`, estado: 'activo', cuenta_origen_id: cuenta.id, ...extra });
    return (await listadoApi(page, api, '/api/anticipos')).find((a) => a.concepto === concepto);
};

test.beforeEach(async ({ paginaSesion: page }) => {
    api = await origenApi(page);
});

test.afterEach(async ({ paginaSesion: page }, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) await adjuntarDiagnostico(testInfo, page, 'fallo en los formularios');
    await registro.limpiar(clienteDePagina(page, api));
});

test.describe('Un doble clic en Guardar crea un solo registro (U-49)', () => {
    /** Cada caso abre y rellena su diálogo y devuelve `{ dialogo, creados }`; `creados` cuenta los registros con ese nombre. */
    const CASOS = {
        Ahorros: {
            ruta: '/api/ahorros',
            async preparar(page) {
                const concepto = await nombre('e2e_dc30_aho', LIMITES.ahorros);
                registro.ahorro(concepto);
                await abrirAhorros(page);
                const dialogo = await abrirAlta(page, 'Detalle del ahorro');
                await dialogo.locator('#concepto').fill(concepto);
                return { dialogo, creados: async () => (await listadoApi(page, api, '/api/ahorros')).filter((a) => a.concepto === concepto).length };
            }
        },
        Anticipos: {
            ruta: '/api/anticipos',
            async preparar(page) {
                const concepto = await nombre('e2e_f16_ant', LIMITES.anticipos);
                registro.anticipo(concepto);
                await abrirAnticipos(page);
                const dialogo = await abrirAlta(page, 'Detalle del anticipo');
                await dialogo.locator('#concepto').fill(concepto);
                await elegir(page, dialogo, '#cuenta_origen_id');
                await dialogo.locator('#importe_original').fill('100');
                await dialogo.locator('#importe_original').press('Tab');
                return { dialogo, creados: async () => (await listadoApi(page, api, '/api/anticipos')).filter((a) => a.concepto === concepto).length };
            }
        },
        'Pagos de un anticipo': {
            ruta: '/api/anticipos/pagos',
            async preparar(page) {
                const { id, concepto } = await crearAnticipo(page);
                await abrirAnticipos(page);
                await fila(page, concepto).locator('button:has(.pi-plus)').click();
                const dialogo = page.getByRole('dialog', { name: 'Detalle del pago' });
                await dialogo.locator('#pago_importe').fill('10');
                await dialogo.locator('#pago_importe').press('Tab');
                return { dialogo, creados: async () => (await listadoApi(page, api, `/api/anticipos/${id}/pagos`)).length };
            }
        },
        Recibos: {
            ruta: '/api/recibos',
            async preparar(page) {
                const concepto = await nombre('e2e_anual', LIMITES.recibos);
                registro.recibo(concepto);
                await abrirRecibos(page);
                const dialogo = await abrirAlta(page, 'Detalle del recibo');
                await dialogo.locator('#concepto').fill(concepto);
                await elegir(page, dialogo, '#cuenta');
                await elegir(page, dialogo, '#categoria');
                await elegir(page, dialogo, '#periodicidad', 'Anual');
                await dialogo.locator('#fecha input').fill(`15/06/${ANIO}`);
                await dialogo.locator('#fecha input').press('Tab');
                await dialogo.locator('#importe').fill('10');
                await dialogo.locator('#importe').press('Tab');
                return { dialogo, creados: async () => new Set((await listadoApi(page, api, '/api/recibos')).filter((r) => r.concepto === concepto).map((r) => r.id)).size };
            }
        },
        Cuentas: {
            ruta: '/api/cuentas',
            async preparar(page) {
                const cuenta = await nombre('e2e_cuenta', LIMITES.cuentas);
                registro.cuenta(cuenta);
                await abrirCuentas(page);
                const dialogo = await abrirAlta(page, 'Detalle de la cuenta', 'Nueva');
                await dialogo.locator('#nombre').fill(cuenta);
                await elegir(page, dialogo, '#tipo');
                return { dialogo, creados: async () => (await listadoApi(page, api, '/api/cuentas')).filter((c) => c.nombre === cuenta).length };
            }
        },
        Categorías: {
            ruta: '/api/categorias',
            async preparar(page) {
                const categoria = await nombre('e2e_categoria', LIMITES.categorias);
                registro.categoria(categoria);
                await abrirCategorias(page);
                const dialogo = await abrirAlta(page, 'Detalle de la categoría', 'Nueva');
                await dialogo.locator('#nombre').fill(categoria);
                return { dialogo, creados: async () => (await listadoApi(page, api, '/api/categorias')).filter((c) => c.nombre === categoria).length };
            }
        },
        Usuarios: {
            ruta: '/api/users',
            async preparar(page) {
                const usuario = await nombre('e2e_usuario', LIMITES.usuarios);
                registro.usuario(usuario);
                await abrirAjustes(page, 'Usuarios');
                await page.getByRole('button', { name: 'Nuevo' }).click();
                const dialogo = dialogoUsuario(page);
                await dialogo.locator('#username').fill(usuario);
                await dialogo.locator('input[type="password"]').first().fill(contrasenaDeUsuario(usuario));
                await dialogo.locator('#email').fill(emailDeUsuario(usuario));
                return { dialogo, creados: async () => (await listadoApi(page, api, '/api/users')).filter((u) => u.username === usuario).length };
            }
        }
    };

    for (const [pantalla, { ruta, preparar }] of Object.entries(CASOS)) {
        test(pantalla, async ({ paginaSesion: page }) => {
            const { dialogo, creados } = await preparar(page);
            const respuestas = [];

            await page.route(
                (url) => url.pathname === ruta,
                async (peticion) => {
                    if (peticion.request().method() !== 'POST') return peticion.continue();
                    respuestas.push(peticion.request());
                    await new Promise((resolver) => setTimeout(resolver, 600));
                    await peticion.continue();
                }
            );

            await expect(guardarDe(dialogo)).toBeEnabled();
            await guardarDe(dialogo).dblclick();
            await expect.soft(guardarDe(dialogo), 'mientras guarda no admite otro envío').toBeDisabled();
            await expect(dialogo).toBeHidden();
            await Promise.all(respuestas.map((r) => r.response()));

            expect({ peticiones: respuestas.length, registros: await creados() }).toEqual({ peticiones: 1, registros: 1 });
        });
    }
});

test('la zona horaria se guarda una sola vez aunque se pulse dos (U-48)', async ({ paginaSesion: page }) => {
    await abrirAjustes(page, 'General');
    await page.locator('#zona-horaria').click();
    await page.getByRole('option', { name: 'Europe/Lisbon' }).click();

    // La respuesta es simulada: la zona es de toda la aplicación y no se cambia
    let peticiones = 0;
    await page.route(/\/api\/ajustes\/general$/, async (peticion) => {
        if (peticion.request().method() !== 'PUT') return peticion.continue();
        peticiones += 1;
        await new Promise((resolver) => setTimeout(resolver, 600));
        await peticion.fulfill({ json: { zona_horaria: 'Europe/Lisbon' } });
    });

    const guardar = page.getByRole('tabpanel', { name: 'General' }).getByRole('button', { name: 'Guardar' });
    await guardar.dblclick();
    await expect(page.getByText('Zona horaria guardada.').first()).toBeVisible();
    expect(peticiones).toBe(1);
});

test('los textos se miden como en el servidor y no se recortan al pegar (U-31)', async ({ paginaSesion: page }) => {
    // Recorre cinco pantallas
    test.setTimeout(120_000);

    const largo = (campo, maximo) => `${campo} no puede superar los ${maximo} caracteres.`;
    const comprobar = async (dialogo, campo, { cabe, sobra, aviso }) => {
        await pegar(page, dialogo.locator(campo), cabe);
        await expect(dialogo.getByText(aviso)).toBeHidden();
        await pegar(page, dialogo.locator(campo), sobra);
        await expect(dialogo.getByText(aviso)).toBeVisible();
        await expect(guardarDe(dialogo)).toBeDisabled();
        await pegar(page, dialogo.locator(campo), cabe);
    };
    const emojis = (n) => '😀'.repeat(n);

    await abrirAhorros(page);
    const ahorro = await abrirAlta(page, 'Detalle del ahorro');
    await comprobar(ahorro, '#concepto', { cabe: emojis(30), sobra: emojis(31), aviso: largo('El concepto', 30) });
    await comprobar(ahorro, '#descripcion', { cabe: emojis(255), sobra: emojis(256), aviso: largo('La descripción', 255) });
    await expect(guardarDe(ahorro)).toBeEnabled();

    await abrirAnticipos(page);
    const anticipo = await abrirAlta(page, 'Detalle del anticipo');
    await comprobar(anticipo, '#concepto', { cabe: emojis(30), sobra: emojis(31), aviso: largo('El concepto', 30) });
    await comprobar(anticipo, '#descripcion', { cabe: emojis(255), sobra: emojis(256), aviso: largo('La descripción', 255) });

    await abrirRecibos(page);
    const recibo = await abrirAlta(page, 'Detalle del recibo');
    await comprobar(recibo, '#concepto', { cabe: emojis(30), sobra: emojis(31), aviso: largo('El concepto', 30) });
    await comprobar(recibo, '#comentario', { cabe: 'ñ'.repeat(32767), sobra: 'ñ'.repeat(32768), aviso: 'El comentario es demasiado largo.' });

    await abrirCategorias(page);
    await page.getByRole('button', { name: 'Nueva' }).click();
    await comprobar(dialogoCategoria(page), '#nombre', { cabe: emojis(30), sobra: emojis(31), aviso: largo('El nombre', 30) });
    await comprobar(dialogoCategoria(page), '#descripcion', { cabe: emojis(255), sobra: emojis(256), aviso: largo('La descripción', 255) });

    await abrirCuentas(page);
    const cuenta = await abrirAlta(page, 'Detalle de la cuenta', 'Nueva');
    await elegir(page, cuenta, '#tipo');
    await comprobar(cuenta, '#nombre', { cabe: emojis(50), sobra: emojis(51), aviso: largo('El nombre', 50) });
    await comprobar(cuenta, '#iban', { cabe: 'A'.repeat(34), sobra: 'A'.repeat(35), aviso: largo('El IBAN', 34) });
    await comprobar(cuenta, '#descripcion', { cabe: 'ñ'.repeat(32767), sobra: 'ñ'.repeat(32768), aviso: 'La descripción es demasiado larga.' });
    await expect(guardarDe(cuenta)).toBeEnabled();
});

test('editar una cuenta que empieza por «ß» no le cambia el nombre, aunque su descripción pase de 255 caracteres (U-31, U-32)', async ({ paginaSesion: page }) => {
    const cuenta = `ß${await nombre('e2e_cuenta', LIMITES.cuentas)}`;
    registro.cuenta(cuenta);
    await crear(page, '/api/cuentas', { nombre: cuenta, tipo: 'corriente', saldo_actual: 1, descripcion: 'd'.repeat(300) });
    await abrirCuentas(page);

    const dialogo = await abrirFila(filaCuenta(page, cuenta.slice(1)), { page, titulo: 'Detalle de la cuenta' });
    await dialogo.locator('#saldo_actual').fill('2');
    await dialogo.locator('#saldo_actual').press('Tab');
    await guardarDe(dialogo).click();
    await expect(dialogo).toBeHidden();

    const guardadas = (await listadoApi(page, api, '/api/cuentas')).filter((c) => c.nombre.endsWith(cuenta.slice(1)));
    expect(guardadas.map((c) => [c.nombre, Number(c.saldo_actual), c.descripcion.length])).toEqual([[cuenta, 2, 300]]);
});

test('el CSV deja vacío un importe sin valor (U-47)', async ({ paginaSesion: page }) => {
    const exportar = async () => {
        await page.evaluate(() => {
            window.csvDePrueba = null;
            HTMLAnchorElement.prototype.click = () => {}; // sin descarga
            URL.createObjectURL = (blob) => {
                blob.text().then((texto) => (window.csvDePrueba = texto));
                return 'blob:prueba';
            };
        });
        await page.getByRole('button', { name: 'Exportar' }).click();
        return (await page.waitForFunction(() => window.csvDePrueba)).jsonValue();
    };
    const lineaDe = (csv, texto) => csv.split('\n').find((linea) => linea.toLowerCase().includes(texto));

    const ahorro = await nombre('e2e_dc30_aho', LIMITES.ahorros);
    registro.ahorro(ahorro);
    await crear(page, '/api/ahorros', { concepto: ahorro, descripcion: 'x', ahorrado: null, importe_periodico: null });
    await abrirAhorros(page);
    await expect(fila(page, ahorro)).toBeVisible();
    expect(lineaDe(await exportar(), ahorro).toLowerCase()).toBe(`${ahorro};x;;;;`);

    const { concepto } = await crearAnticipo(page, { pago_sugerido: null });
    await abrirAnticipos(page);
    await expect(fila(page, concepto)).toBeVisible();
    expect(lineaDe(await exportar(), concepto)).toMatch(/;100,00;100,00;.*;$/);

    const cuenta = await nombre('e2e_cuenta', LIMITES.cuentas);
    registro.cuenta(cuenta);
    await crear(page, '/api/cuentas', { nombre: cuenta, tipo: 'corriente', saldo_actual: null, descripcion: 'x' });
    await abrirCuentas(page);
    await expect(filaCuenta(page, cuenta)).toBeVisible();
    expect(lineaDe(await exportar(), cuenta).toLowerCase()).toBe(`${cuenta};corriente;;;x`);
});
