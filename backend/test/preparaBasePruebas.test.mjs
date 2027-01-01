// Seguridad del script de preparación de las E2E: solo puede tocar bases *_test.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));

// O-60: nombres inventados, nunca el de la base real. Leer un fichero de entorno aborta el script: demuestra que la
// guarda va antes y, si algún día fallara, esta prueba seguiría sin credenciales con las que conectar.
const SIN_ENTORNO = `data:text/javascript,${encodeURIComponent(
    "import fs from 'node:fs'; const leer = fs.readFileSync; fs.readFileSync = (ruta, ...resto) => { if (String(ruta).includes('.env')) throw new Error('INTENTA LEER CREDENCIALES'); return leer(ruta, ...resto); };"
)}`;

const preparar = (base) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', SIN_ENTORNO, 'e2e/scripts/prepara-base-pruebas.mjs'], {
        cwd: RAIZ,
        env: { ...process.env, E2E_TEST_DB_NAME: base },
        encoding: 'utf8',
        timeout: 30_000
    });
    return { status, salida: stdout + stderr };
};

describe('e2e/scripts/prepara-base-pruebas.mjs', () => {
    for (const base of ['timon_inventada', 'timon_inventada_test2', 'timon_inventada_test_copia', 'timon_inventada_TEST']) {
        test(`se niega a usar «${base}», que no termina en _test, sin leer credenciales`, () => {
            const { status, salida } = preparar(base);

            assert.equal(status, 1, 'debe terminar con error');
            assert.match(salida, /La base debe terminar en _test/, 'el mensaje debe explicar la regla');
            assert.doesNotMatch(salida, /INTENTA LEER CREDENCIALES/);
        });
    }

    test('con un nombre que termina en _test pasa la guarda', () => {
        const { status, salida } = preparar('timon_inventada_test');

        assert.equal(status, 1);
        assert.match(salida, /INTENTA LEER CREDENCIALES/);
    });
});
