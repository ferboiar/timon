// F-69: validación Unicode, tipo estricto y normalización de concepto y descripciones en Anticipos y Pagos,
// sin base de datos. Corpus C4, idempotencia y diferencial C8 con el conjunto de diferencias esperado explícito.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';

import {
    ESTADOS_ANTICIPO,
    ESTADOS_PAGO,
    IMPORTE_MAXIMO_ANTICIPO,
    LONGITUD_MAXIMA_CONCEPTO_ANTICIPO,
    LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO,
    LONGITUD_MAXIMA_DESCRIPCION_PAGO,
    TIPOS_PAGO,
    normalizarConceptoAnticipo,
    validarAnticipo,
    validarPago,
    validarPeriodicidadAnticipo,
    validarSustitucionPago
} from '../src/utils/validacionAnticipos.mjs';

// F-76: los validadores exigen todos los campos; cada prueba cambia solo el suyo sobre una base válida
const ANTICIPO = { concepto: 'ok', importe_original: 100, pago_sugerido: 0, fecha_inicio: '2026-01-01', fecha_fin_prevista: null, estado: 'activo', cuenta_origen_id: 1 };
const PAGO = { importe: 10, fecha: '2026-01-02', tipo: 'regular', estado: 'pendiente', cuenta_destino_id: 1 };
const anticipo = (datos) => validarAnticipo({ ...ANTICIPO, ...datos });
const pago = (datos) => validarPago({ ...PAGO, ...datos });
const sustitucion = (datos) => validarSustitucionPago({ importe: 10, fecha: '2026-01-02', cuenta_destino_id: 1, ...datos });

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
            rechaza(anticipo, { concepto }, 'El concepto del anticipo es obligatorio.');
        }
        for (const concepto of [12345, 0, false, true, {}, ['a']]) {
            rechaza(anticipo, { concepto }, 'El concepto del anticipo debe ser texto.');
        }
    });

    test('mide puntos de código sobre el normalizado DC-31 y rechaza sustitutos sueltos', () => {
        assert.equal(normalizarConceptoAnticipo('  Luz Hogar  '), 'luz hogar');
        assert.equal(normalizarConceptoAnticipo('\u00A0Agua\u00A0'), 'agua');
        assert.equal(normalizarConceptoAnticipo(null), null);
        assert.equal(normalizarConceptoAnticipo(undefined), undefined);

        assert.doesNotThrow(() => anticipo({ concepto: 'a'.repeat(30) }));
        assert.doesNotThrow(() => anticipo({ concepto: '  ' + 'a'.repeat(30) + '  ' }));
        rechaza(anticipo, { concepto: 'a'.repeat(31) }, 'El concepto del anticipo no puede superar los 30 caracteres.');
        assert.doesNotThrow(() => anticipo({ concepto: 'İ'.repeat(15) }));
        rechaza(anticipo, { concepto: 'İ'.repeat(16) }, 'El concepto del anticipo no puede superar los 30 caracteres.');
        assert.doesNotThrow(() => anticipo({ concepto: '😀'.repeat(30) }));
        rechaza(anticipo, { concepto: '😀'.repeat(31) }, 'El concepto del anticipo no puede superar los 30 caracteres.');
        assert.doesNotThrow(() => anticipo({ concepto: '👨‍👩‍👧‍👦' }));
        assert.doesNotThrow(() => anticipo({ concepto: 'e\u0301'.repeat(15) }));
        rechaza(anticipo, { concepto: 'e\u0301'.repeat(16) }, 'El concepto del anticipo no puede superar los 30 caracteres.');
        assert.doesNotThrow(() => anticipo({ concepto: 'a\u0000b' }));
        assert.doesNotThrow(() => anticipo({ concepto: '\uFFFD' }));
        for (const concepto of ['\ud83d', 'a\ud83db', '\udc00']) {
            rechaza(anticipo, { concepto }, 'El concepto del anticipo contiene caracteres no válidos.');
        }
    });
});

describe('F-69: descripciones de anticipo y pago', () => {
    test('anticipo: opcional (undefined/null pasan), tipo estricto, bien formada y ≤ 255 puntos de código sin transformar', () => {
        assert.doesNotThrow(() => anticipo({ concepto: 'ok', descripcion: undefined }));
        assert.doesNotThrow(() => anticipo({ concepto: 'ok', descripcion: null }));
        assert.doesNotThrow(() => anticipo({ concepto: 'ok', descripcion: '' }));
        assert.doesNotThrow(() => anticipo({ concepto: 'ok', descripcion: '  texto  ' }));
        for (const descripcion of [12345, 0, false, true, {}, ['a']]) {
            rechaza(anticipo, { concepto: 'ok', descripcion }, 'La descripción del anticipo debe ser texto.');
        }
        for (const descripcion of ['\ud83d', 'a\ud83db']) {
            rechaza(anticipo, { concepto: 'ok', descripcion }, 'La descripción del anticipo contiene caracteres no válidos.');
        }
        assert.doesNotThrow(() => anticipo({ concepto: 'ok', descripcion: 'a'.repeat(255) }));
        assert.doesNotThrow(() => anticipo({ concepto: 'ok', descripcion: 'İ'.repeat(255) }));
        assert.doesNotThrow(() => anticipo({ concepto: 'ok', descripcion: '😀'.repeat(255) }));
        for (const descripcion of ['a'.repeat(256), 'İ'.repeat(256), '😀'.repeat(256), '  ' + 'a'.repeat(255) + '  ']) {
            rechaza(anticipo, { concepto: 'ok', descripcion }, 'La descripción del anticipo no puede superar los 255 caracteres.');
        }
    });

    test('pago: opcional (undefined/null pasan), tipo estricto, bien formada y ≤ 255 puntos de código sin transformar', () => {
        assert.doesNotThrow(() => pago());
        assert.doesNotThrow(() => pago({ descripcion: undefined }));
        assert.doesNotThrow(() => pago({ descripcion: null }));
        assert.doesNotThrow(() => pago({ descripcion: '' }));
        assert.doesNotThrow(() => pago({ descripcion: '  texto  ' }));
        for (const descripcion of [12345, 0, false, true, {}, ['a']]) {
            rechaza(pago, { descripcion }, 'La descripción del pago debe ser texto.');
        }
        for (const descripcion of ['\ud83d', 'a\ud83db']) {
            rechaza(pago, { descripcion }, 'La descripción del pago contiene caracteres no válidos.');
        }
        assert.doesNotThrow(() => pago({ descripcion: 'a'.repeat(255) }));
        assert.doesNotThrow(() => pago({ descripcion: 'İ'.repeat(255) }));
        assert.doesNotThrow(() => pago({ descripcion: '😀'.repeat(255) }));
        for (const descripcion of ['a'.repeat(256), 'İ'.repeat(256), '😀'.repeat(256)]) {
            rechaza(pago, { descripcion }, 'La descripción del pago no puede superar los 255 caracteres.');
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
                anticipo({ concepto: v });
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
                validador({ ...(validador === anticipo ? { concepto: 'ok' } : {}), descripcion: v });
                return 'acepta';
            } catch (e) {
                return e.status === 400 ? 'rechaza_400' : 'otro';
            }
        };
        for (const [nombre, validador] of [['anticipo', anticipo], ['pago', pago]]) {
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

describe('F-76: importes de anticipo, pago y sustitución', () => {
    const INICIAL = 'El importe del anticipo debe ser un número mayor o igual que 0';
    const SUGERIDO = 'El pago sugerido debe ser un número mayor o igual que 0';
    const IMPORTE = 'El importe del pago debe ser un número mayor que 0';
    const NUEVO = 'El importe del pago nuevo debe ser un número mayor que 0';
    const campos = [
        ['importe_original', anticipo, 'El importe del anticipo', INICIAL, { ausencia: false, cero: true }],
        ['pago_sugerido', anticipo, 'El pago sugerido', SUGERIDO, { ausencia: true, cero: true }],
        ['importe', pago, 'El importe del pago', IMPORTE, { ausencia: false, cero: false }],
        ['importe', sustitucion, 'El importe del pago nuevo', NUEVO, { ausencia: false, cero: false }]
    ];

    test('formato, ausencia, signo, rango y decimales, con el mensaje de cada campo', () => {
        assert.equal(IMPORTE_MAXIMO_ANTICIPO, 99999999.99);
        for (const [campo, validador, nombre, mensaje, { ausencia, cero }] of campos) {
            const probar = (valor) => () => validador({ [campo]: valor });
            for (const valor of ['abc', '', '   ', -5, '-0.01', true, [5], {}, '1e3', '0x10', NaN, Infinity]) rechaza(probar(valor), undefined, mensaje);
            for (const valor of ['\u00a05', '5\u00a0', '\u20035', '５']) rechaza(probar(valor), undefined, mensaje);
            for (const valor of [1e12, -1e12, 100000000, '100000000.00', 99999999.991]) rechaza(probar(valor), undefined, nombre + ' supera el límite permitido.');
            for (const valor of [12.345, '12.345', 0.001, '0.001', 0.1 + 0.2]) rechaza(probar(valor), undefined, nombre + ' admite como máximo 2 decimales.');
            for (const valor of [0.01, '12.340', ' 25 ', '+5', 99999999.99, '99999999.99']) assert.doesNotThrow(probar(valor), nombre + ' ' + valor);
            for (const valor of [undefined, null]) ausencia ? assert.doesNotThrow(probar(valor)) : rechaza(probar(valor), undefined, mensaje);
            for (const valor of [0, '0.00', -0]) cero ? assert.doesNotThrow(probar(valor)) : rechaza(probar(valor), undefined, mensaje);
        }
    });
});

describe('F-76: fechas, estados, tipos, cuentas y periodicidad', () => {
    const FORMATO = ' debe ser una fecha válida con el formato AAAA-MM-DD';

    test('fechas de calendario real; solo la fecha fin prevista es opcional', () => {
        for (const [campo, validador, nombre] of [['fecha_inicio', anticipo, 'La fecha de inicio'], ['fecha_fin_prevista', anticipo, 'La fecha fin prevista'], ['fecha', pago, 'La fecha del pago'], ['fecha', sustitucion, 'La fecha del pago nuevo']]) {
            for (const valor of ['2026-02-31', '2026-13-01', 'no-fecha', '', '2026-1-2', '20260102', '2026-01-02T00:00:00.000Z', '0999-12-31', 20260102]) rechaza(validador, { [campo]: valor }, nombre + FORMATO);
            for (const valor of ['1000-01-01', '2024-02-29', '9999-12-31']) assert.doesNotThrow(() => validador({ [campo]: valor }));
            for (const valor of [undefined, null]) campo === 'fecha_fin_prevista' ? assert.doesNotThrow(() => validador({ [campo]: valor })) : rechaza(validador, { [campo]: valor }, nombre + FORMATO);
        }
        assert.doesNotThrow(() => anticipo({ fecha_inicio: '2026-06-01', fecha_fin_prevista: '2026-01-01' }), 'DC-97: el orden entre fechas no se valida');
    });

    test('estado y tipo: valores del ENUM sin distinguir mayúsculas; la sustitución exige el tipo en minúsculas', () => {
        for (const [campo, validador, valores, mensaje, omitido] of [
            ['estado', anticipo, ESTADOS_ANTICIPO, 'El estado del anticipo debe ser uno de: activo, pausado, cancelado, completado.', true],
            ['estado', pago, ESTADOS_PAGO, 'El estado del pago debe ser uno de: pendiente, pagado, cancelado.', true],
            ['tipo', pago, TIPOS_PAGO, 'El tipo del pago debe ser regular o extraordinario.', false]
        ]) {
            for (const valor of valores) for (const v of [valor, valor.toUpperCase()]) assert.doesNotThrow(() => validador({ [campo]: v }));
            for (const valor of ['otro', '', null, 1, '1', valores[0] + ' ', true]) rechaza(validador, { [campo]: valor }, mensaje);
            omitido ? assert.doesNotThrow(() => validador({ [campo]: undefined })) : rechaza(validador, { [campo]: undefined }, mensaje);
        }
        for (const tipo of ['REGULAR', 'otro', '', null, 1]) rechaza(sustitucion, { tipo }, 'El tipo del pago nuevo debe ser regular o extraordinario');
        for (const tipo of [undefined, 'regular', 'extraordinario']) assert.doesNotThrow(() => sustitucion({ tipo }));
    });

    test('cuentas: obligatorias, enteras y dentro del rango de INT', () => {
        for (const [campo, validador, falta, inexistente] of [
            ['cuenta_origen_id', anticipo, 'La cuenta de origen es obligatoria', 'La cuenta indicada no existe'],
            ['cuenta_destino_id', pago, 'La cuenta destino es obligatoria', 'La cuenta indicada no existe'],
            ['cuenta_destino_id', sustitucion, 'La cuenta destino del pago nuevo es obligatoria', 'La cuenta destino indicada no existe']
        ]) {
            for (const valor of [undefined, null, '']) rechaza(validador, { [campo]: valor }, falta);
            for (const valor of ['abc', '1x', -1, 1.5, true, [1]]) rechaza(validador, { [campo]: valor }, 'El parámetro ' + campo + ' debe ser un número entero positivo');
            for (const valor of [2147483648, 99999999999]) rechaza(validador, { [campo]: valor }, inexistente);
            for (const valor of [1, '1', 2147483647]) assert.doesNotThrow(() => validador({ [campo]: valor }));
        }
        rechaza(sustitucion, { cuenta_destino_id: 0 }, 'La cuenta destino del pago nuevo es obligatoria');
    });

    test('periodicidad: opcional y contra la lista recibida, sin distinguir mayúsculas', () => {
        const lista = ['mensual', 'anual'];
        for (const valor of [undefined, null, 'mensual', 'MENSUAL', 'Anual']) assert.doesNotThrow(() => validarPeriodicidadAnticipo(valor, lista));
        for (const valor of ['semanal', '', 1, '1', 'mensual ', true]) rechaza((v) => validarPeriodicidadAnticipo(v, lista), valor, 'La periodicidad debe ser una de: mensual, anual.');
    });

    test('orden de la sustitución: descripción, importe, fecha, tipo y cuenta', () => {
        const mal = { descripcion: 5, importe: 0, fecha: 'x', tipo: 'x', cuenta_destino_id: null };
        for (const [campo, mensaje] of [['descripcion', 'La descripción del pago debe ser texto.'], ['importe', 'El importe del pago nuevo debe ser un número mayor que 0'], ['fecha', 'La fecha del pago nuevo debe ser una fecha válida con el formato AAAA-MM-DD'], ['tipo', 'El tipo del pago nuevo debe ser regular o extraordinario'], ['cuenta_destino_id', 'La cuenta destino del pago nuevo es obligatoria']]) {
            rechaza(sustitucion, mal, mensaje);
            delete mal[campo];
        }
        assert.doesNotThrow(() => sustitucion(mal));
    });
});

describe('U-35: paridad del límite de importes con Advances.vue', () => {
    test('IMPORTE_MAXIMO_ANTICIPO en Advances.vue coincide con validacionAnticipos.mjs', () => {
        const fuente = fs.readFileSync(new URL('../../src/views/pages/Advances.vue', import.meta.url), 'utf8');
        const coincidencia = fuente.match(/const\s+IMPORTE_MAXIMO_ANTICIPO\s*=\s*([0-9_]+(?:\.[0-9_]+)?)\s*;/);

        assert.ok(coincidencia, 'Advances.vue debe declarar const IMPORTE_MAXIMO_ANTICIPO = ...;');
        assert.equal(Number(coincidencia[1].replaceAll('_', '')), IMPORTE_MAXIMO_ANTICIPO);
    });
});
