// F-69: validación Unicode, tipo estricto y normalización del concepto en recibos sin base de datos.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    LONGITUD_MAXIMA_CONCEPTO_RECIBO,
    normalizarConceptoRecibo,
    validarRecibo
} from '../src/utils/validacionRecibos.mjs';

function rechaza(datos, mensaje) {
    assert.throws(() => validarRecibo(datos), (error) => {
        assert.equal(error.name, 'ErrorDeNegocio');
        assert.equal(error.status, 400);
        assert.equal(error.message, mensaje);
        return true;
    });
}

describe('F-69: concepto de recibo', () => {
    test('rechaza ausencia de argumentos, vacío, espacios/NBSP y valores no texto', () => {
        assert.equal(LONGITUD_MAXIMA_CONCEPTO_RECIBO, 30);
        assert.throws(() => validarRecibo(), (error) => {
            assert.equal(error.name, 'ErrorDeNegocio');
            assert.equal(error.status, 400);
            assert.equal(error.message, 'El concepto del recibo es obligatorio.');
            return true;
        });
        for (const concepto of [undefined, null, '', '   ', '\u00A0']) {
            rechaza({ concepto }, 'El concepto del recibo es obligatorio.');
        }
        for (const concepto of [12345, 0, false, true, {}, ['a']]) {
            rechaza({ concepto }, 'El concepto del recibo debe ser texto.');
        }
    });

    test('mide puntos de código Unicode sobre el valor normalizado DC-31 y rechaza sustitutos sueltos', () => {
        assert.equal(normalizarConceptoRecibo('  Luz Hogar  '), 'luz hogar');
        assert.equal(normalizarConceptoRecibo('\u00A0Agua\u00A0'), 'agua');
        assert.equal(normalizarConceptoRecibo(null), null);
        assert.equal(normalizarConceptoRecibo(undefined), undefined);

        assert.doesNotThrow(() => validarRecibo({ concepto: 'a'.repeat(30) }));
        assert.doesNotThrow(() => validarRecibo({ concepto: '  ' + 'a'.repeat(30) + '  ' }));
        rechaza({ concepto: 'a'.repeat(31) }, 'El concepto del recibo no puede superar los 30 caracteres.');

        // 'İ' pasa de 1 a 2 puntos de código en minúsculas (U+0069 + U+0307)
        assert.doesNotThrow(() => validarRecibo({ concepto: '  ' + 'İ'.repeat(15) + '  ' }));
        rechaza({ concepto: 'İ'.repeat(16) }, 'El concepto del recibo no puede superar los 30 caracteres.');

        // Emojis, ZWJ y secuencias combinantes dentro del límite en puntos de código
        assert.doesNotThrow(() => validarRecibo({ concepto: '😀'.repeat(16) }));
        assert.doesNotThrow(() => validarRecibo({ concepto: '😀'.repeat(30) }));
        rechaza({ concepto: '😀'.repeat(31) }, 'El concepto del recibo no puede superar los 30 caracteres.');
        assert.doesNotThrow(() => validarRecibo({ concepto: '👨‍👩‍👧‍👦' }));
        assert.doesNotThrow(() => validarRecibo({ concepto: 'e\u0301'.repeat(15) }));
        assert.doesNotThrow(() => validarRecibo({ concepto: 'a\u0000b' }));
        assert.doesNotThrow(() => validarRecibo({ concepto: '\uFFFD' }));

        for (const concepto of ['\ud83d', 'a\ud83db', '\udc00']) {
            rechaza({ concepto }, 'El concepto del recibo contiene caracteres no válidos.');
        }
    });
});

describe('C4 y C8: idempotencia y diferencial de Recibos', () => {
    const corpus = [
        ['undefined', undefined],
        ['null', null],
        ['empty', ''],
        ['spaces', '   '],
        ['nbsp_only', '\u00A0'],
        ['nbsp_wrap', '\u00A0Recibo\u00A0'],
        ['number', 12345],
        ['zero', 0],
        ['bool_false', false],
        ['bool_true', true],
        ['obj', { a: 1 }],
        ['arr', ['a']],
        ['lone_surr', '\ud83d'],
        ['lone_surr_mid', 'a\ud83db'],
        ['nul', 'a\u0000b'],
        ['fffd', '\uFFFD'],
        ['zwj', '👨‍👩‍👧‍👦'],
        ['combining_15', 'e\u0301'.repeat(15)],
        ['I_dot_15', 'İ'.repeat(15)],
        ['I_dot_16', 'İ'.repeat(16)],
        ['emoji_16', '😀'.repeat(16)],
        ['emoji_30', '😀'.repeat(30)],
        ['emoji_31', '😀'.repeat(31)],
        ['padded_30', '  ' + 'a'.repeat(30) + '  '],
        ['ascii_30', 'a'.repeat(30)],
        ['ascii_31', 'a'.repeat(31)]
    ];

    test('C4: normalizarConceptoRecibo es idempotente en todo el corpus', () => {
        for (const [caso, valor] of corpus) {
            assert.deepEqual(normalizarConceptoRecibo(normalizarConceptoRecibo(valor)), normalizarConceptoRecibo(valor), caso);
        }
    });

    test('C8: diferencial frente a la validación previa de Recibos (UTF-16 antes de normalizar)', () => {
        const estadoPrevio = (v) => {
            if (!v) return 'rechaza_400';
            if (typeof v !== 'string' || v.length > 30) return 'rechaza_400';
            const norm = v.trim().toLowerCase();
            if (Array.from(norm).length > 30) return 'error_500_bd';
            return 'acepta';
        };
        const estadoNuevo = (v) => {
            try {
                validarRecibo({ concepto: v });
                return 'acepta';
            } catch (e) {
                return e.status === 400 ? 'rechaza_400' : 'otro';
            }
        };

        const diffs = corpus
            .filter(([, v]) => estadoPrevio(v) !== estadoNuevo(v))
            .map(([caso, v]) => `${caso}:${estadoPrevio(v)}->${estadoNuevo(v)}`);

        assert.deepEqual(diffs, [
            'spaces:acepta->rechaza_400',
            'nbsp_only:acepta->rechaza_400',
            'lone_surr:acepta->rechaza_400',
            'lone_surr_mid:acepta->rechaza_400',
            'I_dot_16:error_500_bd->rechaza_400',
            'emoji_16:rechaza_400->acepta',
            'emoji_30:rechaza_400->acepta',
            'padded_30:rechaza_400->acepta'
        ]);
    });
});
