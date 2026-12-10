// S-27: la guarda de las E2E que guardan o restauran configuración solo acepta bases *_test.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { baseDeConfiguracion, baseDeReplica, baseDelTexto, baseEfectiva, baseEsDePrueba, esNumeroDeMigracion, rutaConfiguracionBd } from '../../e2e/tests/helpers/bases.mjs';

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

// O-24: el arranque de la suite comprueba la base efectiva de la ejecución, no un fichero fijo.
describe('rutaConfiguracionBd (O-24)', () => {
    const RAIZ = '/repo';
    const DEFECTO = '/repo/backend/src/db/.db_connection';

    test('manda DB_CONFIG_PATH; la relativa se resuelve desde la raíz del repositorio', () => {
        assert.equal(rutaConfiguracionBd('/tmp/conf', RAIZ, DEFECTO), '/tmp/conf');
        assert.equal(rutaConfiguracionBd('conf/db_connection', RAIZ, DEFECTO), '/repo/conf/db_connection');
    });

    test('sin DB_CONFIG_PATH usa el fichero del repositorio', () => {
        assert.equal(rutaConfiguracionBd(undefined, RAIZ, DEFECTO), DEFECTO);
        assert.equal(rutaConfiguracionBd('', RAIZ, DEFECTO), DEFECTO);
    });
});

describe('baseDelTexto (O-24)', () => {
    test('lee la línea DB_DATABASE sin comillas ni espacios', () => {
        assert.equal(baseDelTexto('DB_HOST=x\nDB_DATABASE=algo_test\n'), 'algo_test');
        assert.equal(baseDelTexto('DB_DATABASE="algo_test"'), 'algo_test');
        assert.equal(baseDelTexto('  DB_DATABASE = algo_test  '), 'algo_test');
    });

    test('devuelve vacío si no está o no hay texto', () => {
        assert.equal(baseDelTexto('DB_HOST=x'), '');
        assert.equal(baseDelTexto(''), '');
        assert.equal(baseDelTexto(null), '');
        assert.equal(baseDelTexto(undefined), '');
    });
});

describe('baseEfectiva (O-24)', () => {
    const delFichero = (base) => () => base;
    const noLeer = () => {
        throw new Error('el fichero no se debe leer');
    };

    // La precedencia es la de configuracionEfectiva(): con el entorno definido no se lee el fichero.
    test('el entorno definido manda y el fichero no se lee', () => {
        assert.equal(baseEfectiva('algo_test', noLeer), 'algo_test');
        assert.equal(baseEfectiva('  algo_test  ', delFichero('')), 'algo_test');
    });

    test('el entorno vacío o ausente deja mandar al fichero', () => {
        assert.equal(baseEfectiva('', delFichero('del_fichero_test')), 'del_fichero_test');
        assert.equal(baseEfectiva('   ', delFichero('del_fichero_test')), 'del_fichero_test');
        assert.equal(baseEfectiva(undefined, delFichero('del_fichero_test')), 'del_fichero_test');
    });

    test('si el fichero tampoco la tiene, la base queda vacía', () => {
        assert.equal(baseEfectiva(undefined, delFichero('')), '');
    });
});

// O-25: la réplica solo puede llamarse `*_e2e_test` y `migrar` solo acepta cuatro dígitos.
describe('baseDeReplica (O-25)', () => {
    // Ni espacios alrededor ni mayúsculas: se valida la cadena exacta que se va a usar.
    for (const nombre of [undefined, null, '', '   ', REAL, REAL + '_test', 'algo_test', ' ' + REAL + '_e2e_test', REAL.toUpperCase() + '_E2E_TEST', 'e2e_test', 42]) {
        test(`rechaza ${etiqueta(nombre)}`, () => {
            assert.equal(baseDeReplica(nombre), false);
        });
    }

    for (const nombre of [REAL + '_e2e_test', 'algo_e2e_test']) {
        test(`acepta ${etiqueta(nombre)}`, () => {
            assert.equal(baseDeReplica(nombre), true);
        });
    }
});

describe('esNumeroDeMigracion (O-25)', () => {
    for (const valor of ['0011', '0007', '9999']) {
        test(`acepta ${etiqueta(valor)}`, () => {
            assert.equal(esNumeroDeMigracion(valor), true);
        });
    }

    for (const valor of ['../0011', '11', '001', '00111', '0011\n', '', undefined, null, 11]) {
        test(`rechaza ${etiqueta(valor)}`, () => {
            assert.equal(esNumeroDeMigracion(valor), false);
        });
    }
});
