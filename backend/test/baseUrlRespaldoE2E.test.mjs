/**
 * Selección de la URL del front con respaldo (O-33, #261).
 * =========================================================
 *
 * Sin red ni navegador: la sonda se inyecta y `elegirBaseUrl` recibe las URLs por parámetro.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { baseUrlRespaldo, elegirBaseUrl } from '../../e2e/scripts/entorno.mjs';

const PRINCIPAL = 'http://principal.invalid:5173';
const RESPALDO = 'http://respaldo.invalid:5173';
const RESPALDO_ORIGINAL = process.env.E2E_BASE_URL_BACKUP;

/** Sonda que responde `true` solo para las URLs indicadas y registra las consultas. */
function sondaQue(...responden) {
    const consultadas = [];
    const sonda = async (url) => {
        consultadas.push(url);
        return responden.includes(url);
    };

    return { sonda, consultadas };
}

afterEach(() => {
    if (RESPALDO_ORIGINAL === undefined) delete process.env.E2E_BASE_URL_BACKUP;
    else process.env.E2E_BASE_URL_BACKUP = RESPALDO_ORIGINAL;
});

test('si la principal responde, no se sondea el respaldo', async () => {
    const { sonda, consultadas } = sondaQue(PRINCIPAL, RESPALDO);

    assert.deepEqual(await elegirBaseUrl(sonda, PRINCIPAL, RESPALDO), { url: PRINCIPAL, conmutada: false });
    assert.deepEqual(consultadas, [PRINCIPAL]);
});

test('si la principal no responde y el respaldo sí, conmuta al respaldo', async () => {
    const { sonda, consultadas } = sondaQue(RESPALDO);

    assert.deepEqual(await elegirBaseUrl(sonda, PRINCIPAL, RESPALDO), { url: RESPALDO, conmutada: true });
    assert.deepEqual(consultadas, [PRINCIPAL, RESPALDO]);
});

test('sin respaldo definido no conmuta: devuelve null si la principal no responde', async () => {
    const { sonda, consultadas } = sondaQue();

    assert.deepEqual(await elegirBaseUrl(sonda, PRINCIPAL, null), { url: null, conmutada: false });
    assert.deepEqual(consultadas, [PRINCIPAL]);
});

test('si ninguna responde, devuelve null sin conmutar', async () => {
    const { sonda, consultadas } = sondaQue();

    assert.deepEqual(await elegirBaseUrl(sonda, PRINCIPAL, RESPALDO), { url: null, conmutada: false });
    assert.deepEqual(consultadas, [PRINCIPAL, RESPALDO]);
});

test('un respaldo igual a la principal no se sondea dos veces', async () => {
    const { sonda, consultadas } = sondaQue();

    assert.deepEqual(await elegirBaseUrl(sonda, PRINCIPAL, PRINCIPAL), { url: null, conmutada: false });
    assert.deepEqual(consultadas, [PRINCIPAL]);
});

test('baseUrlRespaldo lee E2E_BASE_URL_BACKUP y devuelve null si falta o está vacía', () => {
    process.env.E2E_BASE_URL_BACKUP = RESPALDO;
    assert.equal(baseUrlRespaldo(), RESPALDO);

    process.env.E2E_BASE_URL_BACKUP = '';
    assert.equal(baseUrlRespaldo(), null);

    delete process.env.E2E_BASE_URL_BACKUP;
    assert.equal(baseUrlRespaldo(), null);
});
