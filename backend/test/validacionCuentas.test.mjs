// F-69: validación Unicode, tipo estricto y normalización de nombre e IBAN en cuentas sin base de datos.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    LONGITUD_MAXIMA_IBAN_CUENTA,
    LONGITUD_MAXIMA_NOMBRE_CUENTA,
    normalizarIbanCuenta,
    normalizarNombreCuenta,
    validarCuenta
} from '../src/utils/validacionCuentas.mjs';

function rechaza(datos, mensaje) {
    assert.throws(() => validarCuenta(datos), (error) => {
        assert.equal(error.name, 'ErrorDeNegocio');
        assert.equal(error.status, 400);
        assert.equal(error.message, mensaje);
        return true;
    });
}

describe('F-69: nombre de cuenta', () => {
    test('rechaza ausencia de argumentos, vacío, espacios/NBSP y valores no texto', () => {
        assert.equal(LONGITUD_MAXIMA_NOMBRE_CUENTA, 50);
        assert.throws(() => validarCuenta(), (error) => {
            assert.equal(error.name, 'ErrorDeNegocio');
            assert.equal(error.status, 400);
            assert.equal(error.message, 'El nombre de la cuenta es obligatorio.');
            return true;
        });
        for (const nombre of [undefined, null, '', '   ', '\u00A0']) {
            rechaza({ nombre }, 'El nombre de la cuenta es obligatorio.');
        }
        for (const nombre of [12345, 0, true, false, {}, ['a']]) {
            rechaza({ nombre }, 'El nombre de la cuenta debe ser texto.');
        }
    });

    test('mide puntos de código Unicode sobre el valor normalizado DC-31 y rechaza sustitutos sueltos', () => {
        assert.equal(normalizarNombreCuenta('  Cuenta Nómina  '), 'cuenta nómina');
        assert.equal(normalizarNombreCuenta('\u00A0Cuenta\u00A0'), 'cuenta');
        assert.equal(normalizarNombreCuenta(null), null);
        assert.equal(normalizarNombreCuenta(undefined), undefined);

        assert.doesNotThrow(() => validarCuenta({ nombre: 'a'.repeat(50) }));
        rechaza({ nombre: 'a'.repeat(51) }, 'El nombre de la cuenta no puede superar los 50 caracteres.');

        // 'İ' pasa de 1 a 2 puntos de código en minúsculas (U+0069 + U+0307)
        assert.doesNotThrow(() => validarCuenta({ nombre: '  ' + 'İ'.repeat(25) + '  ' }));
        rechaza({ nombre: 'İ'.repeat(26) }, 'El nombre de la cuenta no puede superar los 50 caracteres.');

        // Emojis, ZWJ y secuencias combinantes dentro del límite en puntos de código
        assert.doesNotThrow(() => validarCuenta({ nombre: '😀'.repeat(50) }));
        rechaza({ nombre: '😀'.repeat(51) }, 'El nombre de la cuenta no puede superar los 50 caracteres.');
        assert.doesNotThrow(() => validarCuenta({ nombre: '👨‍👩‍👧‍👦' }));
        assert.doesNotThrow(() => validarCuenta({ nombre: 'e\u0301'.repeat(25) }));
        assert.doesNotThrow(() => validarCuenta({ nombre: 'a\u0000b' }));
        assert.doesNotThrow(() => validarCuenta({ nombre: '\uFFFD' }));

        for (const nombre of ['\ud83d', 'a\ud83db', '\udc00']) {
            rechaza({ nombre }, 'El nombre de la cuenta contiene caracteres no válidos.');
        }
    });
});

describe('F-69: IBAN de cuenta (opción b: tipo estricto + vacío/espacios a null)', () => {
    test('acepta undefined, null, vacío o solo espacios normalizados a null y rechaza no texto', () => {
        assert.equal(LONGITUD_MAXIMA_IBAN_CUENTA, 34);
        for (const iban of [undefined, null, '', '   ', '\u00A0']) {
            assert.equal(normalizarIbanCuenta(iban), null);
            assert.doesNotThrow(() => validarCuenta({ nombre: 'Corriente', iban }));
        }
        assert.equal(normalizarIbanCuenta('  ES91  '), 'ES91');
        assert.equal(normalizarIbanCuenta('\u00A0ES91\u00A0'), 'ES91');

        for (const iban of [12345, 0, false, true, {}, ['ES91']]) {
            rechaza({ nombre: 'Corriente', iban }, 'El IBAN de la cuenta debe ser texto.');
        }
    });

    test('mide puntos de código sobre el valor recortado sin cambiar mayúsculas y rechaza sustitutos sueltos', () => {
        // El IBAN no pasa a minúsculas, pero 'İ'x34 <= 34 y 'İ'x35 > 34
        assert.doesNotThrow(() => validarCuenta({ nombre: 'Corriente', iban: 'İ'.repeat(34) }));
        rechaza({ nombre: 'Corriente', iban: 'İ'.repeat(35) }, 'El IBAN de la cuenta no puede superar los 34 caracteres.');

        assert.doesNotThrow(() => validarCuenta({ nombre: 'Corriente', iban: '😀'.repeat(34) }));
        rechaza({ nombre: 'Corriente', iban: '😀'.repeat(35) }, 'El IBAN de la cuenta no puede superar los 34 caracteres.');

        assert.doesNotThrow(() => validarCuenta({ nombre: 'Corriente', iban: '  ' + 'B'.repeat(34) + '  ' }));
        rechaza({ nombre: 'Corriente', iban: '  ' + 'B'.repeat(35) + '  ' }, 'El IBAN de la cuenta no puede superar los 34 caracteres.');

        for (const iban of ['\ud83d', 'ES\ud83d', '\ud83e']) {
            rechaza({ nombre: 'Corriente', iban }, 'El IBAN de la cuenta contiene caracteres no válidos.');
        }
    });
});

describe('C4 y C8: idempotencia y diferencial de Cuentas', () => {
    const corpus = [
        ['undefined', undefined],
        ['null', null],
        ['empty', ''],
        ['spaces', '   '],
        ['nbsp_only', '\u00A0'],
        ['nbsp_wrap', '\u00A0ES12\u00A0'],
        ['number', 12345],
        ['zero', 0],
        ['bool_false', false],
        ['obj', { a: 1 }],
        ['arr', ['ES91']],
        ['lone_surr', '\ud83d'],
        ['lone_surr_mid', 'a\ud83db'],
        ['nul', 'a\u0000b'],
        ['fffd', '\uFFFD'],
        ['zwj', '👨‍👩‍👧‍👦'],
        ['combining_25', 'e\u0301'.repeat(25)],
        ['I_dot_25', 'İ'.repeat(25)],
        ['I_dot_26', 'İ'.repeat(26)],
        ['I_dot_34', 'İ'.repeat(34)],
        ['I_dot_35', 'İ'.repeat(35)],
        ['emoji_34', '😀'.repeat(34)],
        ['emoji_35', '😀'.repeat(35)],
        ['emoji_50', '😀'.repeat(50)],
        ['emoji_51', '😀'.repeat(51)],
        ['ascii_34', 'B'.repeat(34)],
        ['ascii_35', 'B'.repeat(35)],
        ['ascii_50', 'a'.repeat(50)],
        ['ascii_51', 'a'.repeat(51)]
    ];

    test('C4: normalizarNombreCuenta y normalizarIbanCuenta son idempotentes en todo el corpus', () => {
        for (const [caso, valor] of corpus) {
            assert.deepEqual(normalizarNombreCuenta(normalizarNombreCuenta(valor)), normalizarNombreCuenta(valor), `nombre idempotente: ${caso}`);
            assert.deepEqual(normalizarIbanCuenta(normalizarIbanCuenta(valor)), normalizarIbanCuenta(valor), `iban idempotente: ${caso}`);
        }
    });

    test('C8: diferencial en nombre frente al comportamiento previo (sin validación previa)', () => {
        const estadoPrevioNombre = (v) => {
            if (v === undefined || v === null) return 'error_500_bd';
            const norm = typeof v === 'string' ? v.trim().toLowerCase() : v;
            if (typeof norm === 'string' && Array.from(norm).length > 50) return 'error_500_bd';
            return 'acepta';
        };
        const estadoNuevoNombre = (v) => {
            try {
                validarCuenta({ nombre: v, iban: null });
                return 'acepta';
            } catch (e) {
                return e.status === 400 ? 'rechaza_400' : 'otro';
            }
        };

        const diffs = corpus
            .filter(([, v]) => estadoPrevioNombre(v) !== estadoNuevoNombre(v))
            .map(([caso, v]) => `${caso}:${estadoPrevioNombre(v)}->${estadoNuevoNombre(v)}`);

        assert.deepEqual(diffs, [
            'undefined:error_500_bd->rechaza_400',
            'null:error_500_bd->rechaza_400',
            'empty:acepta->rechaza_400',
            'spaces:acepta->rechaza_400',
            'nbsp_only:acepta->rechaza_400',
            'number:acepta->rechaza_400',
            'zero:acepta->rechaza_400',
            'bool_false:acepta->rechaza_400',
            'obj:acepta->rechaza_400',
            'arr:acepta->rechaza_400',
            'lone_surr:acepta->rechaza_400',
            'lone_surr_mid:acepta->rechaza_400',
            'I_dot_26:error_500_bd->rechaza_400',
            'I_dot_34:error_500_bd->rechaza_400',
            'I_dot_35:error_500_bd->rechaza_400',
            'emoji_51:error_500_bd->rechaza_400',
            'ascii_51:error_500_bd->rechaza_400'
        ]);
    });

    test('C8: diferencial en IBAN frente al comportamiento previo (String + trim + sin validación)', () => {
        const estadoPrevioIban = (v) => {
            const norm = String(v ?? '').trim() || null;
            if (norm !== null && Array.from(norm).length > 34) return 'error_500_bd';
            return 'acepta';
        };
        const estadoNuevoIban = (v) => {
            try {
                validarCuenta({ nombre: 'Corriente', iban: v });
                return 'acepta';
            } catch (e) {
                return e.status === 400 ? 'rechaza_400' : 'otro';
            }
        };

        const diffs = corpus
            .filter(([, v]) => estadoPrevioIban(v) !== estadoNuevoIban(v))
            .map(([caso, v]) => `${caso}:${estadoPrevioIban(v)}->${estadoNuevoIban(v)}`);

        assert.deepEqual(diffs, [
            'number:acepta->rechaza_400',
            'zero:acepta->rechaza_400',
            'bool_false:acepta->rechaza_400',
            'obj:acepta->rechaza_400',
            'arr:acepta->rechaza_400',
            'lone_surr:acepta->rechaza_400',
            'lone_surr_mid:acepta->rechaza_400',
            'combining_25:error_500_bd->rechaza_400',
            'I_dot_35:error_500_bd->rechaza_400',
            'emoji_35:error_500_bd->rechaza_400',
            'emoji_50:error_500_bd->rechaza_400',
            'emoji_51:error_500_bd->rechaza_400',
            'ascii_35:error_500_bd->rechaza_400',
            'ascii_50:error_500_bd->rechaza_400',
            'ascii_51:error_500_bd->rechaza_400'
        ]);
    });
});
