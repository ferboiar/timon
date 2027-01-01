// S-27: la guarda de las E2E que guardan o restauran configuración solo acepta bases *_test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { borrarConexion } from '../../e2e/scripts/base-pruebas.mjs';
import { baseDeConfiguracion, baseDeReplica, baseDelTexto, baseEfectiva, baseEsDePrueba, esNumeroDeMigracion, rutaConfiguracionBd } from '../../e2e/tests/helpers/bases.mjs';
import { BASE_REPLICA, basesPermitidas, CONEXION_REPLICA, usarReplicaPorDefecto } from '../../e2e/scripts/entorno.mjs';
import { comprobarBaseEnMarcha } from '../../e2e/scripts/servidores.mjs';
import { pasarAlAnioAnterior } from '../../e2e/tests/helpers/ejercicioCerrado.mjs';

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

describe('réplica por defecto (O-54)', () => {
    /** Ejecuta `fn` con E2E_BASES_PERMITIDAS puesta a `valor` y la deja como estaba. */
    const conPermitidas = (valor, fn) => {
        const previa = process.env.E2E_BASES_PERMITIDAS;

        if (valor === undefined) delete process.env.E2E_BASES_PERMITIDAS;
        else process.env.E2E_BASES_PERMITIDAS = valor;

        try {
            return fn();
        } finally {
            if (previa === undefined) delete process.env.E2E_BASES_PERMITIDAS;
            else process.env.E2E_BASES_PERMITIDAS = previa;
        }
    };

    test('sin indicar base se usa la réplica, que es una base de pruebas', () => {
        const env = {};

        assert.equal(usarReplicaPorDefecto(env), true);
        assert.deepEqual(env, { E2E_BASES_PERMITIDAS: BASE_REPLICA, DB_CONFIG_PATH: CONEXION_REPLICA, E2E_DB_CONFIG: CONEXION_REPLICA });
        assert.equal(baseDeReplica(BASE_REPLICA), true);
    });

    test('no cambia lo que se indica, ni a medias', () => {
        for (const env of [{ E2E_BASES_PERMITIDAS: REAL }, { DB_CONFIG_PATH: '/tmp/otra' }, { E2E_BASES_PERMITIDAS: 'a_test', DB_CONFIG_PATH: '/tmp/a' }]) {
            const copia = { ...env };

            assert.equal(usarReplicaPorDefecto(env), false);
            assert.deepEqual(env, copia);
        }

        const conConexion = { E2E_DB_CONFIG: '/tmp/propia' };

        usarReplicaPorDefecto(conConexion);
        assert.equal(conConexion.E2E_DB_CONFIG, '/tmp/propia');
    });

    test('la base real no está permitida si no se pide', () => {
        conPermitidas(undefined, () => assert.deepEqual(basesPermitidas(), [BASE_REPLICA]));
        conPermitidas(REAL, () => assert.deepEqual(basesPermitidas(), [REAL]));
    });

    test('se detiene si la aplicación en marcha usa otra base o no dice cuál', () => {
        conPermitidas(undefined, () => {
            for (const base of [REAL, REAL + '_test', '']) assert.throws(() => comprobarBaseEnMarcha(base), /La aplicación en marcha usa/, base);
            assert.doesNotThrow(() => comprobarBaseEnMarcha(BASE_REPLICA));
        });
    });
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

// S-44: solo esas dos rutas exactas. Con ficheros inventados en una carpeta temporal.
describe('borrarConexion', () => {
    const enCarpeta = (nombres, comprobar) => {
        const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'timon-conexion-'));
        try {
            for (const nombre of nombres) fs.writeFileSync(path.join(carpeta, nombre), 'inventado');
            comprobar(carpeta);
        } finally {
            fs.rmSync(carpeta, { recursive: true, force: true });
        }
    };

    for (const nombres of [['conexion', 'conexion.backup'], ['conexion'], ['conexion.backup'], []]) {
        test(`no deja nada si había: ${nombres.join(' y ') || 'nada'}`, () => {
            enCarpeta(nombres, (carpeta) => {
                borrarConexion(path.join(carpeta, 'conexion'));
                assert.deepEqual(fs.readdirSync(carpeta), []);
            });
        });
    }

    test('no toca los ficheros con un nombre parecido', () => {
        const parecidos = ['conexion.backup.1', 'conexion.backup2', 'conexion.txt', 'conexion2', 'otra.backup'];
        enCarpeta(['conexion', 'conexion.backup', ...parecidos], (carpeta) => {
            borrarConexion(path.join(carpeta, 'conexion'));
            assert.deepEqual(fs.readdirSync(carpeta).sort(), parecidos);
        });
    });

    test('si la copia es un enlace, borra el enlace y no su destino', () => {
        enCarpeta(['destino'], (carpeta) => {
            fs.symlinkSync(path.join(carpeta, 'destino'), path.join(carpeta, 'conexion.backup'));
            borrarConexion(path.join(carpeta, 'conexion'));
            assert.deepEqual(fs.readdirSync(carpeta), ['destino']);
        });
    });
});

// DC-119: la única escritura directa de las E2E en la base. Con una conexión simulada: aquí no se abre ninguna.
describe('pasarAlAnioAnterior', () => {
    const simular = (affectedRows = 2) => {
        const hecho = [];
        const conectar = async ({ database }) => (hecho.push('conecta ' + database), { execute: async (sql, p) => (hecho.push([sql.split(' ')[0], ...p].join(' ')), [{ affectedRows }]), end: async () => hecho.push('cierra') });
        return { hecho, conectar };
    };

    for (const nombre of [undefined, '', REAL, REAL.toUpperCase(), REAL + ' ', REAL + '_test2', REAL + '_test_copia']) {
        test(`se niega con ${etiqueta(nombre)} sin llegar a conectar`, async () => {
            const { hecho, conectar } = simular();
            await assert.rejects(pasarAlAnioAnterior(1, { DB_DATABASE: nombre }, conectar), /no es una base de pruebas/);
            assert.deepEqual(hecho, []);
        });
    }

    test('en una base _test hace una sola escritura, en ese recibo, y cierra', async () => {
        const { hecho, conectar } = simular();
        await pasarAlAnioAnterior(7, { DB_DATABASE: 'algo_test' }, conectar);
        assert.deepEqual(hecho, ['conecta algo_test', 'UPDATE 7', 'cierra']);
    });

    test('si el recibo no está en esa base, falla y cierra', async () => {
        const { hecho, conectar } = simular(0);
        await assert.rejects(pasarAlAnioAnterior(7, { DB_DATABASE: 'algo_test' }, conectar), /no es la base de la aplicación/);
        assert.equal(hecho.at(-1), 'cierra');
    });
});
