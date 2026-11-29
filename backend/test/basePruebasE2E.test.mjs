// S-27: la guarda de las E2E que guardan o restauran configuración solo acepta bases *_test.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { baseDeConfiguracion, baseEsDePrueba } from '../../e2e/tests/helpers/bases.mjs';

// `necesitaBd` (scripts/lib/iteracion.mjs) marca como «con base» el fichero que nombre la base
// real; se compone en dos trozos para que esta prueba, que no abre ninguna conexión, no la pida.
const REAL = 'conta' + '_hogar';

/** Etiqueta legible del valor, incluidas las entradas que no son cadenas. */
const etiqueta = (valor) => (typeof valor === 'string' ? `«${valor}»` : String(valor));

describe('baseEsDePrueba (S-27)', () => {
    for (const nombre of [undefined, null, '', '   ', REAL, REAL.toUpperCase(), REAL + ' ', 'test', 42]) {
        test(`rechaza ${etiqueta(nombre)}`, () => {
            assert.equal(baseEsDePrueba(nombre), false);
        });
    }

    // `_test` se acepta: es un nombre de base propio de las pruebas, sin significado en producción.
    for (const nombre of ['algo_test', REAL + '_test', ' algo_test ', '_test']) {
        test(`acepta ${etiqueta(nombre)}`, () => {
            assert.equal(baseEsDePrueba(nombre), true);
        });
    }
});

describe('baseDeConfiguracion (S-27)', () => {
    // Forma real de `GET /api/db-config`: `getDbConfig()` devuelve `{ config, backupExists }` y la
    // ruta responde eso tal cual (`routes/conexionDB.mjs`).
    test('lee la base de config.DB_DATABASE', () => {
        assert.equal(baseDeConfiguracion({ config: { DB_HOST: 'mariadb01', DB_DATABASE: REAL + '_test' }, backupExists: false }), REAL + '_test');
        assert.equal(baseDeConfiguracion({ config: { DB_DATABASE: '  algo_test  ' } }), 'algo_test');
    });

    test('no inventa la base con otra forma o sin ella', () => {
        assert.equal(baseDeConfiguracion({ config: {}, backupExists: true }), '');
        // La forma plana no es la que devuelve la ruta: no se lee.
        assert.equal(baseDeConfiguracion({ DB_DATABASE: REAL + '_test' }), '');
        assert.equal(baseDeConfiguracion({ config: null }), '');
        assert.equal(baseDeConfiguracion({ config: { DB_DATABASE: 42 } }), '');
        assert.equal(baseDeConfiguracion(null), '');
    });
});
