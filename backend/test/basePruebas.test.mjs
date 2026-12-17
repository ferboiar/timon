// Pruebas unitarias puras (sin base de datos) de scripts/basePruebas.mjs (O-29).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { leerOpcionConservar, nombreBasePrueba, validarNombreBasePrueba } from '../../scripts/basePruebas.mjs';

describe('scripts/basePruebas.mjs (O-29)', () => {
    test('validarNombreBasePrueba acepta nombres válidos terminados en _test y patrones personalizados', () => {
        assert.doesNotThrow(() => validarNombreBasePrueba('conta_hogar_test'));
        assert.doesNotThrow(() => validarNombreBasePrueba('conta_hogar_s20_test'));
        assert.doesNotThrow(() => validarNombreBasePrueba('conta_hogar_http_test', /^[a-z0-9_]+_http_test$/));
    });

    test('validarNombreBasePrueba rechaza conta_hogar, nombres sin _test, vacíos o con caracteres inválidos', () => {
        for (const invalido of ['conta_hogar', 'conta_hogar_prod', '', null, undefined, 'Conta_Hogar_test', 'conta-hogar_test']) {
            assert.throws(() => validarNombreBasePrueba(invalido), /Destino no permitido/);
        }
        assert.throws(() => validarNombreBasePrueba('conta_hogar_s20_test', /^[a-z0-9_]+_http_test$/), /Destino no permitido/);
    });

    test('nombreBasePrueba deriva <base>_<sufijo>_test desde TEST_DB_NAME y rechaza sufijos inválidos', () => {
        assert.equal(nombreBasePrueba('s20', {}), 'conta_hogar_s20_test');
        assert.equal(nombreBasePrueba('o10', { TEST_DB_NAME: 'mi_base_test' }), 'mi_base_o10_test');
        assert.throws(() => nombreBasePrueba('S20', {}), /Destino no permitido/);
        assert.throws(() => nombreBasePrueba('s20', { TEST_DB_NAME: 'conta_hogar' }), /Destino no permitido/);
    });

    test('leerOpcionConservar devuelve true por defecto (ausente o 1) sin avisar', () => {
        const avisos = [];
        const avisar = (msg) => avisos.push(msg);

        assert.equal(leerOpcionConservar({}, { avisar }), true);
        assert.equal(leerOpcionConservar({ TEST_DB_CONSERVAR: '1' }, { avisar }), true);
        assert.equal(avisos.length, 0);
    });

    test('leerOpcionConservar devuelve false con TEST_DB_CONSERVAR=0 sin avisar', () => {
        const avisos = [];
        const avisar = (msg) => avisos.push(msg);

        assert.equal(leerOpcionConservar({ TEST_DB_CONSERVAR: '0' }, { avisar }), false);
        assert.equal(avisos.length, 0);
    });

    test('leerOpcionConservar trata cualquier valor distinto de 0 y 1 como true y emite aviso', () => {
        const avisos = [];
        const avisar = (msg) => avisos.push(msg);

        assert.equal(leerOpcionConservar({ TEST_DB_CONSERVAR: 'si' }, { avisar, origen: 'prueba' }), true);
        assert.equal(avisos.length, 1);
        assert.match(avisos[0], /TEST_DB_CONSERVAR="si".*por defecto \(1, conservar\)/);
    });

    test('leerOpcionConservar prioriza HTTP_BANCO_CONSERVAR cuando está definida y cae a TEST_DB_CONSERVAR', () => {
        const avisos = [];
        const avisar = (msg) => avisos.push(msg);
        const opts = { variableLegacy: 'HTTP_BANCO_CONSERVAR', avisar, origen: 'bancoHttp' };

        assert.equal(leerOpcionConservar({ TEST_DB_CONSERVAR: '0', HTTP_BANCO_CONSERVAR: '1' }, opts), true);
        assert.equal(leerOpcionConservar({ TEST_DB_CONSERVAR: '1', HTTP_BANCO_CONSERVAR: '0' }, opts), false);
        assert.equal(leerOpcionConservar({ TEST_DB_CONSERVAR: '0' }, opts), false);
        assert.equal(avisos.length, 0);
    });
});
