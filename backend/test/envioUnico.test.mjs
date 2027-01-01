// U-49: un segundo envío no sale mientras dura el primero. Sin navegador ni base de datos.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { useEnvioUnico } from '../../src/composables/useEnvioUnico.js';

describe('useEnvioUnico (U-49)', () => {
    test('ignora los envíos mientras dura el primero y después admite otro', async () => {
        let terminar;
        let envios = 0;
        const [enviando, enviar] = useEnvioUnico(() => {
            envios += 1;
            return new Promise((resolver) => (terminar = resolver));
        });

        const primero = enviar();
        await Promise.all([enviar(), enviar()]);
        assert.deepEqual([envios, enviando.value], [1, true]);

        terminar();
        await primero;
        assert.equal(enviando.value, false);

        const segundo = enviar();
        terminar();
        await segundo;
        assert.equal(envios, 2);
    });

    test('si falla, se puede reintentar', async () => {
        const [enviando, enviar] = useEnvioUnico(() => Promise.reject(new Error('fallo')));

        await assert.rejects(enviar(), /fallo/);
        assert.equal(enviando.value, false);
    });
});
