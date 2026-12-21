// F-69, DC-91: pruebas unitarias puras de validacionTexto.mjs y diferencial temporal con validacionAhorros.mjs.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    esTextoBienFormado,
    longitudCaracteres,
    normalizarTextoIdentificativo
} from '../src/utils/validacionTexto.mjs';
import {
    normalizarConceptoAhorro,
    validarAhorro
} from '../src/utils/validacionAhorros.mjs';

const CORPUS_C4 = [
    '',
    '   ',
    '\u00A0\u00A0',
    '\u2003',
    'General',
    '  Café  ',
    '\u00A0' + 'a'.repeat(30) + '\u00A0',
    'a'.repeat(30),
    'a'.repeat(31),
    'İ'.repeat(15),
    'İ'.repeat(16),
    '  ' + 'İ'.repeat(15) + '  ',
    '😀'.repeat(15),
    '😀'.repeat(16),
    '😀'.repeat(30),
    '😀'.repeat(31),
    '👨‍👩‍👧‍👦',
    '👨‍👩‍👧‍👦'.repeat(4), // 28 puntos de código, 44 unidades UTF-16
    '👨‍👩‍👧‍👦'.repeat(5), // 35 puntos de código
    'e\u0301'.repeat(15), // 30 puntos de código
    'e\u0301'.repeat(16), // 32 puntos de código
    'a\u0000b',
    '\uFFFD'.repeat(30),
    '\uFFFD'.repeat(31),
    '\ud83d',
    '\udc00',
    'a\ud83db',
    '\udc00\ud83d',
    null,
    undefined,
    123,
    {}
];

describe('F-69, DC-91: premisa Unicode (Node/ICU)', () => {
    test('U+0130 (İ) es la letra que alarga al pasar a minúsculas (2 puntos de código)', () => {
        const lower = 'İ'.toLowerCase();
        assert.equal(
            Array.from(lower).length,
            2,
            `Cambio inesperado de ICU/Node (${process.version}, ICU ${process.versions.icu}): 'İ'.toLowerCase() ahora mide ${Array.from(lower).length} puntos de código`
        );
        assert.equal(lower, 'i\u0307');
    });
});

describe('F-69, DC-91: esTextoBienFormado', () => {
    test('acepta textos bien formados incluyendo emojis, ZWJ, combinantes, U+0000, U+FFFD y espacios Unicode', () => {
        for (const texto of [
            '',
            '   ',
            '\u00A0',
            'Café',
            'İ'.repeat(15),
            '😀'.repeat(30),
            '👨‍👩‍👧‍👦'.repeat(4),
            'e\u0301'.repeat(15),
            'a\u0000b',
            '\uFFFD'.repeat(30)
        ]) {
            assert.equal(esTextoBienFormado(texto), true, `debía estar bien formado: ${JSON.stringify(texto)}`);
        }
    });

    test('rechaza sustitutos sueltos y valores que no son texto', () => {
        for (const malo of ['\ud83d', '\udc00', 'a\ud83db', '\udc00\ud83d', null, undefined, 123, {}]) {
            assert.equal(esTextoBienFormado(malo), false, `debía rechazarse: ${JSON.stringify(malo)}`);
        }
    });
});

describe('F-69, DC-91: longitudCaracteres y normalizarTextoIdentificativo', () => {
    test('mide puntos de código Unicode y coincide con CHAR_LENGTH en utf8mb4', () => {
        assert.equal(longitudCaracteres(''), 0);
        assert.equal(longitudCaracteres('😀'.repeat(30)), 30);
        assert.equal(longitudCaracteres('👨‍👩‍👧‍👦'), 7);
        assert.equal(longitudCaracteres('👨‍👩‍👧‍👦'.repeat(4)), 28);
        assert.equal(longitudCaracteres('e\u0301'.repeat(15)), 30);
        assert.equal(longitudCaracteres('İ'.toLowerCase()), 2);
        assert.equal(longitudCaracteres('a\u0000b'), 3);
        assert.equal(longitudCaracteres('\uFFFD'.repeat(30)), 30);
    });

    test('normalizarTextoIdentificativo recorta espacios ASCII/Unicode y pasa a minúsculas sin tocar no-strings', () => {
        assert.equal(normalizarTextoIdentificativo('  Café  '), 'café');
        assert.equal(normalizarTextoIdentificativo('\u00A0Hola\u00A0'), 'hola');
        assert.equal(normalizarTextoIdentificativo(null), null);
        assert.equal(normalizarTextoIdentificativo(undefined), undefined);
        assert.equal(normalizarTextoIdentificativo(123), 123);
    });

    test('propiedad de idempotencia sobre todo el corpus C4 (incluidos mal formados y no-strings)', () => {
        for (const entrada of CORPUS_C4) {
            const una = normalizarTextoIdentificativo(entrada);
            const dos = normalizarTextoIdentificativo(una);
            assert.deepEqual(dos, una, `no idempotente para ${JSON.stringify(entrada)}`);
        }
    });
});

describe('F-69: prueba diferencial temporal con validacionAhorros.mjs (hasta O-44)', () => {
    test('normalizarConceptoAhorro coincide con normalizarTextoIdentificativo en todo el corpus C4', () => {
        for (const entrada of CORPUS_C4) {
            assert.deepEqual(
                normalizarConceptoAhorro(entrada),
                normalizarTextoIdentificativo(entrada),
                `divergencia en ${JSON.stringify(entrada)}`
            );
        }
    });

    test('longitudCaracteres coincide con la medida privada de validacionAhorros.mjs en el umbral 30/31', () => {
        const pares = [
            ['a'.repeat(30), 'a'.repeat(31)],
            ['😀'.repeat(30), '😀'.repeat(31)],
            ['👨‍👩‍👧‍👦'.repeat(4), '👨‍👩‍👧‍👦'.repeat(5)],
            ['e\u0301'.repeat(15), 'e\u0301'.repeat(16)],
            ['İ'.repeat(15), 'İ'.repeat(16)],
            ['\uFFFD'.repeat(30), '\uFFFD'.repeat(31)],
            ['\u00A0' + 'a'.repeat(30) + '\u00A0', '\u00A0' + 'a'.repeat(31) + '\u00A0'],
            ['a\u0000' + 'b'.repeat(28), 'a\u0000' + 'b'.repeat(29)]
        ];
        for (const [valido, invalido] of pares) {
            assert.equal(longitudCaracteres(normalizarTextoIdentificativo(valido)) <= 30, true);
            assert.doesNotThrow(() => validarAhorro({ concepto: valido }));
            assert.equal(longitudCaracteres(normalizarTextoIdentificativo(invalido)) > 30, true);
            assert.throws(() => validarAhorro({ concepto: invalido }), { status: 400 });
        }
    });
});
