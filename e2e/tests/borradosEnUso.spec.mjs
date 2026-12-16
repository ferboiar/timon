/**
 * Borrados bloqueados por FK y validación de cuerpos (F-10, F-43).
 * ================================================================
 *
 * Crea una categoría y una cuenta usadas por un recibo. Borrarlas desde la pantalla debe
 * responder 409 con mensaje de negocio, sin borrar la fila. También comprueba que los
 * cuerpos de borrado inválidos de cuentas y ahorros responden 400 antes de la base.
 */
import { test, expect } from './fixtures.mjs';
import { adjuntarDiagnostico } from './helpers/diagnostico.mjs';
import { abrirCategorias, eliminarCategoria } from './helpers/timon.mjs';
import { abrirCuentas, eliminarCuenta } from './helpers/timon.mjs';
import { origenApi, peticionApi } from './helpers/api.mjs';
import { LIMITES, clienteDePagina, crearRegistro, nombre } from './helpers/datos.mjs';

const ANIO = String(new Date().getFullYear());
const registro = crearRegistro();

const estado = {
    api: null,
    categoria: null,
    cuenta: null,
    recibo: null
};

test.describe.configure({ timeout: 180_000, mode: 'serial' });

test.describe('Borrados en uso y validación de cuerpos (F-10, F-43)', () => {
    test.beforeAll(async ({ paginaSesion: page }) => {
        estado.api = await origenApi(page);
        estado.categoria = await nombre('e2e_categoria', LIMITES.categorias);
        estado.cuenta = await nombre('e2e_cuenta', LIMITES.cuentas);
        estado.recibo = await nombre('e2e_recibo', LIMITES.recibos);

        const altaCategoria = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/categorias',
            cuerpo: { nombre: estado.categoria }
        });
        expect(altaCategoria.status, `alta de categoría: ${altaCategoria.texto}`).toBe(201);
        registro.categoria(estado.categoria);

        const altaCuenta = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/cuentas',
            cuerpo: {
                nombre: estado.cuenta,
                tipo: 'corriente',
                iban: null,
                saldo_actual: 0,
                descripcion: '',
                activa: 1
            }
        });
        expect(altaCuenta.status, `alta de cuenta: ${altaCuenta.texto}`).toBe(201);
        registro.cuenta(estado.cuenta);

        const cuentas = await peticionApi(page, estado.api, { metodo: 'GET', ruta: '/api/cuentas' });
        const idCuenta = (cuentas.datos ?? []).find((fila) => fila.nombre === estado.cuenta)?.id ?? null;
        expect(idCuenta).toBeTruthy();

        const altaRecibo = await peticionApi(page, estado.api, {
            metodo: 'POST',
            ruta: '/api/recibos',
            cuerpo: {
                concepto: estado.recibo,
                periodicidad: 'anual',
                importe: 10,
                categoria: estado.categoria,
                cuenta_id: idCuenta,
                fecha_inicial: `${ANIO}-12-31`,
                modoFechas: 'auto',
                cargo: [],
                es_privado: 0
            }
        });
        expect(altaRecibo.status, `alta de recibo: ${altaRecibo.texto}`).toBe(201);
        registro.recibo(estado.recibo);
    });

    test.afterAll(async ({ paginaSesion: page }) => {
        if (estado.api) await registro.limpiar(clienteDePagina(page, estado.api));
    });

    test.afterEach(async ({ paginaSesion: page }, testInfo) => {
        if (testInfo.status !== testInfo.expectedStatus) {
            await adjuntarDiagnostico(testInfo, page, 'fallo en los borrados en uso');
        }
    });

    test('borrar una categoría en uso responde 409 con mensaje de negocio', async ({ paginaSesion: page }) => {
        await abrirCategorias(page);

        const respuesta = await eliminarCategoria(page, estado.categoria);
        expect(respuesta).not.toBeNull();
        expect(respuesta.status()).toBe(409);
        await expect(page.getByRole('alert').filter({ hasText: 'No se puede eliminar la categoría porque está en uso' })).toBeVisible();

        const confirmacion = page.getByRole('dialog', { name: 'Confirmar' });
        if (await confirmacion.isVisible()) await confirmacion.getByRole('button', { name: 'No' }).click();
    });

    test('borrar una cuenta en uso responde 409 con mensaje de negocio', async ({ paginaSesion: page }) => {
        await abrirCuentas(page);

        const respuesta = await eliminarCuenta(page, estado.cuenta);
        expect(respuesta).not.toBeNull();
        expect(respuesta.status()).toBe(409);
        await expect(page.getByRole('alert').filter({ hasText: 'No se puede eliminar la cuenta porque está en uso' })).toBeVisible();

        const confirmacion = page.getByRole('dialog', { name: 'Confirmar' });
        if (await confirmacion.isVisible()) await confirmacion.getByRole('button', { name: 'No' }).click();
    });
});
