// F-69: validación Unicode, tipo estricto y normalización de concepto y descripciones en Anticipos y Pagos,
// sin base de datos. Corpus C4, idempotencia y diferencial C8 con el conjunto de diferencias esperado explícito.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    esFechaCalendarioISO,
    LONGITUD_MAXIMA_CONCEPTO_ANTICIPO,
    LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO,
    LONGITUD_MAXIMA_DESCRIPCION_PAGO,
    normalizarConceptoAnticipo,
    validarAnticipo,
    validarPago
} from '../src/utils/validacionAnticipos.mjs';

function rechaza(validador, datos, mensaje) {
    assert.throws(() => validador(datos), (error) => {
        assert.equal(error.name, 'ErrorDeNegocio');
        assert.equal(error.status, 400);
        assert.equal(error.message, mensaje);
        return true;
    });
}

const CORPUS_C4 = [
    ['undefined', undefined],
    ['null', null],
    ['empty', ''],
    ['spaces', '   '],
    ['nbsp_only', '\u00A0'],
    ['nbsp_wrap', '\u00A0Anticipo\u00A0'],
    ['number', 12345],
    ['zero', 0],
    ['bool_false', false],
    ['bool_true', true],
    ['obj', { a: 1 }],
    ['lone_surr', '\ud83d'],
    ['lone_surr_mid', 'a\ud83db'],
    ['nul', 'a\u0000b'],
    ['fffd', '\uFFFD'],
    ['zwj', '👨‍👩‍👧‍👦'],
    ['combining_15', 'e\u0301'.repeat(15)],
    ['combining_16', 'e\u0301'.repeat(16)],
    ['I_dot_15', 'İ'.repeat(15)],
    ['I_dot_16', 'İ'.repeat(16)],
    ['emoji_16', '😀'.repeat(16)],
    ['emoji_30', '😀'.repeat(30)],
    ['emoji_31', '😀'.repeat(31)],
    ['padded_30', '  ' + 'a'.repeat(30) + '  '],
    ['ascii_30', 'a'.repeat(30)],
    ['ascii_31', 'a'.repeat(31)]
];

const CORPUS_DESCRIPCION = [
    ...CORPUS_C4,
    ['padded_255', '  ' + 'a'.repeat(255) + '  '],
    ['ascii_255', 'a'.repeat(255)],
    ['ascii_256', 'a'.repeat(256)],
    ['I_dot_255', 'İ'.repeat(255)],
    ['I_dot_256', 'İ'.repeat(256)],
    ['emoji_255', '😀'.repeat(255)],
    ['emoji_256', '😀'.repeat(256)]
];

describe('F-69: concepto de anticipo', () => {
    test('constantes = columnas y rechaza ausencia, vacío, espacios/NBSP y no texto', () => {
        assert.equal(LONGITUD_MAXIMA_CONCEPTO_ANTICIPO, 30);
        assert.equal(LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO, 255);
        assert.equal(LONGITUD_MAXIMA_DESCRIPCION_PAGO, 255);
        assert.throws(() => validarAnticipo(), (error) => {
            assert.equal(error.name, 'ErrorDeNegocio');
            assert.equal(error.status, 400);
            assert.equal(error.message, 'El concepto del anticipo es obligatorio.');
            return true;
        });
        for (const concepto of [undefined, null, '', '   ', '\u00A0']) {
            rechaza(validarAnticipo, { concepto }, 'El concepto del anticipo es obligatorio.');
        }
        for (const concepto of [12345, 0, false, true, {}, ['a']]) {
            rechaza(validarAnticipo, { concepto }, 'El concepto del anticipo debe ser texto.');
        }
    });

    test('mide puntos de código sobre el normalizado DC-31 y rechaza sustitutos sueltos', () => {
        assert.equal(normalizarConceptoAnticipo('  Luz Hogar  '), 'luz hogar');
        assert.equal(normalizarConceptoAnticipo('\u00A0Agua\u00A0'), 'agua');
        assert.equal(normalizarConceptoAnticipo(null), null);
        assert.equal(normalizarConceptoAnticipo(undefined), undefined);

        assert.doesNotThrow(() => validarAnticipo({ concepto: 'a'.repeat(30) }));
        assert.doesNotThrow(() => validarAnticipo({ concepto: '  ' + 'a'.repeat(30) + '  ' }));
        rechaza(validarAnticipo, { concepto: 'a'.repeat(31) }, 'El concepto del anticipo no puede superar los 30 caracteres.');
        assert.doesNotThrow(() => validarAnticipo({ concepto: 'İ'.repeat(15) }));
        rechaza(validarAnticipo, { concepto: 'İ'.repeat(16) }, 'El concepto del anticipo no puede superar los 30 caracteres.');
        assert.doesNotThrow(() => validarAnticipo({ concepto: '😀'.repeat(30) }));
        rechaza(validarAnticipo, { concepto: '😀'.repeat(31) }, 'El concepto del anticipo no puede superar los 30 caracteres.');
        assert.doesNotThrow(() => validarAnticipo({ concepto: '👨‍👩‍👧‍👦' }));
        assert.doesNotThrow(() => validarAnticipo({ concepto: 'e\u0301'.repeat(15) }));
        rechaza(validarAnticipo, { concepto: 'e\u0301'.repeat(16) }, 'El concepto del anticipo no puede superar los 30 caracteres.');
        assert.doesNotThrow(() => validarAnticipo({ concepto: 'a\u0000b' }));
        assert.doesNotThrow(() => validarAnticipo({ concepto: '\uFFFD' }));
        for (const concepto of ['\ud83d', 'a\ud83db', '\udc00']) {
            rechaza(validarAnticipo, { concepto }, 'El concepto del anticipo contiene caracteres no válidos.');
        }
    });
});

describe('F-69: descripciones de anticipo y pago', () => {
    test('anticipo: opcional (undefined/null pasan), tipo estricto, bien formada y ≤ 255 puntos de código sin transformar', () => {
        assert.doesNotThrow(() => validarAnticipo({ concepto: 'ok', descripcion: undefined }));
        assert.doesNotThrow(() => validarAnticipo({ concepto: 'ok', descripcion: null }));
        assert.doesNotThrow(() => validarAnticipo({ concepto: 'ok', descripcion: '' }));
        assert.doesNotThrow(() => validarAnticipo({ concepto: 'ok', descripcion: '  texto  ' }));
        for (const descripcion of [12345, 0, false, true, {}, ['a']]) {
            rechaza(validarAnticipo, { concepto: 'ok', descripcion }, 'La descripción del anticipo debe ser texto.');
        }
        for (const descripcion of ['\ud83d', 'a\ud83db']) {
            rechaza(validarAnticipo, { concepto: 'ok', descripcion }, 'La descripción del anticipo contiene caracteres no válidos.');
        }
        assert.doesNotThrow(() => validarAnticipo({ concepto: 'ok', descripcion: 'a'.repeat(255) }));
        assert.doesNotThrow(() => validarAnticipo({ concepto: 'ok', descripcion: 'İ'.repeat(255) }));
        assert.doesNotThrow(() => validarAnticipo({ concepto: 'ok', descripcion: '😀'.repeat(255) }));
        for (const descripcion of ['a'.repeat(256), 'İ'.repeat(256), '😀'.repeat(256), '  ' + 'a'.repeat(255) + '  ']) {
            rechaza(validarAnticipo, { concepto: 'ok', descripcion }, 'La descripción del anticipo no puede superar los 255 caracteres.');
        }
    });

    test('pago: opcional (undefined/null pasan), tipo estricto, bien formada y ≤ 255 puntos de código sin transformar', () => {
        assert.doesNotThrow(() => validarPago());
        assert.doesNotThrow(() => validarPago({ descripcion: undefined }));
        assert.doesNotThrow(() => validarPago({ descripcion: null }));
        assert.doesNotThrow(() => validarPago({ descripcion: '' }));
        assert.doesNotThrow(() => validarPago({ descripcion: '  texto  ' }));
        for (const descripcion of [12345, 0, false, true, {}, ['a']]) {
            rechaza(validarPago, { descripcion }, 'La descripción del pago debe ser texto.');
        }
        for (const descripcion of ['\ud83d', 'a\ud83db']) {
            rechaza(validarPago, { descripcion }, 'La descripción del pago contiene caracteres no válidos.');
        }
        assert.doesNotThrow(() => validarPago({ descripcion: 'a'.repeat(255) }));
        assert.doesNotThrow(() => validarPago({ descripcion: 'İ'.repeat(255) }));
        assert.doesNotThrow(() => validarPago({ descripcion: '😀'.repeat(255) }));
        for (const descripcion of ['a'.repeat(256), 'İ'.repeat(256), '😀'.repeat(256)]) {
            rechaza(validarPago, { descripcion }, 'La descripción del pago no puede superar los 255 caracteres.');
        }
    });
});

describe('C4 y C8: idempotencia y diferencial de Anticipos y Pagos', () => {
    test('C4: normalizarConceptoAnticipo coincide con la normalización previa y es idempotente', () => {
        const previa = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v);
        for (const [caso, valor] of CORPUS_C4) {
            assert.deepEqual(normalizarConceptoAnticipo(valor), previa(valor), caso);
            assert.deepEqual(normalizarConceptoAnticipo(normalizarConceptoAnticipo(valor)), normalizarConceptoAnticipo(valor), caso);
        }
    });

    test('C8: diferencial de contrato del concepto (hoy -> nuevo) con el conjunto de diferencias esperado explícito', () => {
        const estadoPrevio = (v) => {
            if (v === undefined || v === null) return 'error_500';
            if (typeof v !== 'string') return 'acepta';
            const norm = v.trim().toLowerCase();
            if (Array.from(norm).length > 30) return 'error_500_bd';
            return 'acepta';
        };
        const estadoNuevo = (v) => {
            try {
                validarAnticipo({ concepto: v });
                return 'acepta';
            } catch (e) {
                return e.status === 400 ? 'rechaza_400' : 'otro';
            }
        };
        const diffs = CORPUS_C4
            .filter(([, v]) => estadoPrevio(v) !== estadoNuevo(v))
            .map(([caso, v]) => `${caso}:${estadoPrevio(v)}->${estadoNuevo(v)}`);
        assert.deepEqual(diffs, [
            'undefined:error_500->rechaza_400',
            'null:error_500->rechaza_400',
            'empty:acepta->rechaza_400',
            'spaces:acepta->rechaza_400',
            'nbsp_only:acepta->rechaza_400',
            'number:acepta->rechaza_400',
            'zero:acepta->rechaza_400',
            'bool_false:acepta->rechaza_400',
            'bool_true:acepta->rechaza_400',
            'obj:acepta->rechaza_400',
            'lone_surr:acepta->rechaza_400',
            'lone_surr_mid:acepta->rechaza_400',
            'combining_16:error_500_bd->rechaza_400',
            'I_dot_16:error_500_bd->rechaza_400',
            'emoji_31:error_500_bd->rechaza_400',
            'ascii_31:error_500_bd->rechaza_400'
        ]);
    });

    test('C8: diferencial de contrato de las descripciones (hoy -> nuevo) con el conjunto de diferencias esperado explícito', () => {
        const estadoPrevio = (v) => {
            if (v === undefined || v === null) return 'acepta';
            if (typeof v !== 'string') return 'acepta';
            if (Array.from(v).length > 255) return 'error_500_bd';
            return 'acepta';
        };
        const estadoNuevo = (validador, v) => {
            try {
                validador({ ...(validador === validarAnticipo ? { concepto: 'ok' } : {}), descripcion: v });
                return 'acepta';
            } catch (e) {
                return e.status === 400 ? 'rechaza_400' : 'otro';
            }
        };
        for (const [nombre, validador] of [['anticipo', validarAnticipo], ['pago', validarPago]]) {
            const diffs = CORPUS_DESCRIPCION
                .filter(([, v]) => estadoPrevio(v) !== estadoNuevo(validador, v))
                .map(([caso, v]) => `${caso}:${estadoPrevio(v)}->${estadoNuevo(validador, v)}`);
            assert.deepEqual(diffs, [
                'number:acepta->rechaza_400',
                'zero:acepta->rechaza_400',
                'bool_false:acepta->rechaza_400',
                'bool_true:acepta->rechaza_400',
                'obj:acepta->rechaza_400',
                'lone_surr:acepta->rechaza_400',
                'lone_surr_mid:acepta->rechaza_400',
                'padded_255:error_500_bd->rechaza_400',
                'ascii_256:error_500_bd->rechaza_400',
                'I_dot_256:error_500_bd->rechaza_400',
                'emoji_256:error_500_bd->rechaza_400'
            ], nombre);
        }
    });
});

describe('F-72: fecha de calendario en sustituirPago', () => {
    test('acepta fechas reales de 0000 a 9999, con bisiestos gregorianos y año 0000 no bisiesto (lo que guarda MariaDB)', () => {
        for (const fecha of ['2026-02-28', '2024-02-29', '2000-02-29', '2026-12-31', '0000-01-01', '0000-02-28', '0001-01-01', '0004-02-29', '0096-02-29', '0099-12-31', '0100-01-01', '0400-02-29', '1900-03-01', '9999-12-31']) {
            assert.equal(esFechaCalendarioISO(fecha), true, fecha);
        }
    });

    test('rechaza fechas de calendario inexistentes, fechas cero y años fuera de rango', () => {
        for (const fecha of ['2026-02-31', '2026-02-29', '2100-02-29', '2026-04-31', '2026-06-31', '2026-02-30', '2026-00-10', '2026-02-00', '2026-13-01', '0000-00-00', '0000-02-29', '0001-02-29', '0100-02-29', '1900-02-29', '10000-01-01', '24-02-29']) {
            assert.equal(esFechaCalendarioISO(fecha), false, fecha);
        }
    });

    test('rechaza formatos no exactos YYYY-MM-DD y valores que no son texto', () => {
        for (const fecha of ['', '   ', '2026-2-1', '2026-02-1', '2026/02/01', '20260201', ' 2026-02-01', '2026-02-01 ', '2026-02-01T00:00:00Z', '2026-02-01T10:00', 'Feb 1 2026', '2026-02-01\n', '+2026-02-01', '2026-02-01x']) {
            assert.equal(esFechaCalendarioISO(fecha), false, JSON.stringify(fecha));
        }
        for (const valor of [undefined, null, 20260201, true, false, {}, ['2026-02-01']]) {
            assert.equal(esFechaCalendarioISO(valor), false, String(valor));
        }
    });
});
