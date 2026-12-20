// F-66: pruebas unitarias puras de validación de ahorros y movimientos (sin base de datos).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    IMPORTE_MAXIMO_AHORRO,
    LONGITUD_MAXIMA_CONCEPTO_AHORRO,
    LONGITUD_MAXIMA_DESCRIPCION_AHORRO,
    MENSAJE_SALDO_DESBORDADO,
    TIPOS_MOVIMIENTO_AHORRO,
    normalizarConceptoAhorro,
    validarAhorro,
    validarMovimientoAhorro,
    validarPeriodicidad
} from '../src/utils/validacionAhorros.mjs';

function rechaza(fn, mensaje) {
    assert.throws(fn, (error) => {
        assert.equal(error.name, 'ErrorDeNegocio');
        assert.equal(error.status, 400);
        if (mensaje instanceof RegExp) {
            assert.match(error.message, mensaje);
        } else {
            assert.equal(error.message, mensaje);
        }
        return true;
    });
}

describe('F-66: constantes y mensajes de longitud de ahorros', () => {
    test('fija los límites del esquema y los tipos de movimiento', () => {
        assert.equal(LONGITUD_MAXIMA_CONCEPTO_AHORRO, 30);
        assert.equal(LONGITUD_MAXIMA_DESCRIPCION_AHORRO, 255);
        assert.equal(IMPORTE_MAXIMO_AHORRO, 99999999.99);
        assert.deepEqual(TIPOS_MOVIMIENTO_AHORRO, ['regular', 'extraordinario']);
        assert.equal(MENSAJE_SALDO_DESBORDADO, 'La operación hace que el saldo ahorrado supere el límite permitido.');
    });
});

describe('F-66: validarAhorro', () => {
    test('acepta valores válidos, límites exactos, emojis por puntos de código y negativos en importe_periodico', () => {
        assert.doesNotThrow(() => validarAhorro({ concepto: 'Vacaciones' }));
        assert.doesNotThrow(() => validarAhorro({ concepto: '  ' + 'x'.repeat(30) + '  ', descripcion: 'd'.repeat(255) }));
        assert.doesNotThrow(() => validarAhorro({ concepto: '😀'.repeat(30), descripcion: '😀'.repeat(255) }));
        assert.doesNotThrow(() =>
            validarAhorro({
                concepto: 'Meta',
                descripcion: '',
                ahorrado: -50,
                fecha_objetivo: '2028-02-29',
                periodicidad: 'MENSUAL',
                importe_periodico: -10,
                activo: '0'
            })
        );
        assert.doesNotThrow(() =>
            validarAhorro({
                concepto: 'Meta',
                descripcion: null,
                ahorrado: '99999999.99',
                fecha_objetivo: null,
                periodicidad: null,
                importe_periodico: '25.50',
                activo: 1
            })
        );
        assert.doesNotThrow(() => validarAhorro({ concepto: 'Meta', ahorrado: '-99999999.99', importe_periodico: 0, activo: '1' }));
        assert.doesNotThrow(() => validarAhorro({ concepto: 'Meta', ahorrado: null, importe_periodico: null, activo: 0 }));
    });

    test('rechaza concepto ausente, vacío, no texto o mayor de 30 puntos de código', () => {
        for (const entrada of [undefined, {}, { concepto: undefined }, { concepto: null }, { concepto: '' }, { concepto: '   ' }]) {
            rechaza(() => validarAhorro(entrada), 'El concepto del ahorro es obligatorio.');
        }
        for (const concepto of [123, {}, []]) {
            rechaza(() => validarAhorro({ concepto }), 'El concepto del ahorro debe ser texto.');
        }
        rechaza(() => validarAhorro({ concepto: 'x'.repeat(31) }), 'El concepto del ahorro no puede superar los 30 caracteres.');
        rechaza(() => validarAhorro({ concepto: '  ' + 'x'.repeat(31) + '  ' }), 'El concepto del ahorro no puede superar los 30 caracteres.');
        rechaza(() => validarAhorro({ concepto: '😀'.repeat(31) }), 'El concepto del ahorro no puede superar los 30 caracteres.');
    });

    test('F-68: normalizarConceptoAhorro y validarAhorro miden el concepto normalizado (U+0130)', () => {
        assert.equal(normalizarConceptoAhorro('  Café  '), 'café');
        assert.equal(Array.from(normalizarConceptoAhorro('İ'.repeat(15))).length, 30);
        assert.equal(Array.from(normalizarConceptoAhorro('İ'.repeat(16))).length, 32);
        assert.equal(normalizarConceptoAhorro(123), 123);
        assert.equal(normalizarConceptoAhorro(null), null);

        assert.doesNotThrow(() => validarAhorro({ concepto: 'İ'.repeat(15) }));
        assert.doesNotThrow(() => validarAhorro({ concepto: '  ' + 'İ'.repeat(15) + '  ' }));
        rechaza(() => validarAhorro({ concepto: 'İ'.repeat(16) }), 'El concepto del ahorro no puede superar los 30 caracteres.');
    });

    test('rechaza descripcion no texto o mayor de 255 puntos de código', () => {
        rechaza(() => validarAhorro({ concepto: 'Meta', descripcion: 123 }), 'La descripción debe ser texto.');
        rechaza(() => validarAhorro({ concepto: 'Meta', descripcion: 'd'.repeat(256) }), 'La descripción no puede superar los 255 caracteres.');
        rechaza(() => validarAhorro({ concepto: 'Meta', descripcion: '😀'.repeat(256) }), 'La descripción no puede superar los 255 caracteres.');
    });

    test('rechaza ahorrado e importe_periodico no válidos o fuera de DECIMAL(10,2)', () => {
        for (const malo of ['abc', '', ' ', true, false, [], [5], '1e3', 'Infinity', '-Infinity']) {
            rechaza(() => validarAhorro({ concepto: 'Meta', ahorrado: malo }), 'El importe ahorrado no es válido');
            rechaza(() => validarAhorro({ concepto: 'Meta', importe_periodico: malo }), 'El ahorro sugerido no es válido.');
        }
        for (const desbordado of [100000000, -100000000, '100000000.00']) {
            rechaza(() => validarAhorro({ concepto: 'Meta', ahorrado: desbordado }), 'El importe ahorrado supera el límite permitido.');
            rechaza(() => validarAhorro({ concepto: 'Meta', importe_periodico: desbordado }), 'El ahorro sugerido supera el límite permitido.');
        }
    });

    test('rechaza fecha_objetivo mal formada o inexistente en calendario', () => {
        for (const fecha of ['no-es-fecha', '', '   ', '2026-02-31', '2026-02-29', '2026-13-01', '2026-00-10', '2026-01-31T00:00:00Z', 20260131]) {
            rechaza(() => validarAhorro({ concepto: 'Meta', fecha_objetivo: fecha }), 'La fecha objetivo debe ser una fecha válida (YYYY-MM-DD).');
        }
    });

    test('rechaza activo distinto de 0/1/"0"/"1"/undefined y periodicidad vacía o no texto', () => {
        for (const activo of [null, '', true, false, 2, -1, 'abc', 200]) {
            rechaza(() => validarAhorro({ concepto: 'Meta', activo }), 'El campo activo debe ser 0 o 1.');
        }
        for (const periodicidad of ['', '   ', 123, {}]) {
            rechaza(() => validarAhorro({ concepto: 'Meta', periodicidad }), /periodicidad/i);
        }
    });
});

describe('F-66: validarPeriodicidad', () => {
    const PERMITIDAS = ['mensual', 'bimestral', 'trimestral', 'anual'];

    test('acepta null, undefined y valores del ENUM sin distinguir mayúsculas', () => {
        for (const valor of [null, undefined, 'mensual', 'MENSUAL', 'Anual', 'Trimestral']) {
            assert.doesNotThrow(() => validarPeriodicidad(valor, PERMITIDAS));
        }
    });

    test('rechaza valores fuera del ENUM, vacíos o no texto', () => {
        for (const valor of ['semanal', '', '   ', ' mensual ', 123]) {
            rechaza(() => validarPeriodicidad(valor, PERMITIDAS), /periodicidad/i);
        }
    });
});

describe('F-66: validarMovimientoAhorro', () => {
    test('acepta importes decimales (positivos, negativos, cero), fechas reales, tipos sin distinguir mayúsculas y descripción hasta 255 puntos de código', () => {
        assert.doesNotThrow(() => validarMovimientoAhorro({ importe: 0, fecha: '2028-02-29', tipo: 'regular', descripcion: '' }));
        assert.doesNotThrow(() => validarMovimientoAhorro({ importe: '-5.25', fecha: '2026-05-01', tipo: 'EXTRAORDINARIO', descripcion: null }));
        assert.doesNotThrow(() => validarMovimientoAhorro({ importe: '25.50', fecha: '2026-05-01', tipo: 'Regular', descripcion: '😀'.repeat(255) }));
        assert.doesNotThrow(() => validarMovimientoAhorro({ importe: 99999999.99, fecha: '2026-05-01', tipo: 'regular' }));
        assert.doesNotThrow(() => validarMovimientoAhorro({ importe: -99999999.99, fecha: '2026-05-01', tipo: 'regular' }));
    });

    test('conserva el mensaje literal cuando faltan fecha o tipo', () => {
        rechaza(() => validarMovimientoAhorro({ importe: 10, tipo: 'regular' }), 'Faltan campos obligatorios: fecha y tipo');
        rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-05-01' }), 'Faltan campos obligatorios: fecha y tipo');
        rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '', tipo: 'regular' }), 'Faltan campos obligatorios: fecha y tipo');
        rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-05-01', tipo: '' }), 'Faltan campos obligatorios: fecha y tipo');
    });

    test('rechaza importes inválidos o desbordados', () => {
        for (const malo of [undefined, null, '', ' ', 'abc', true, false, [], [5], '1e3', 'Infinity', '-Infinity']) {
            rechaza(() => validarMovimientoAhorro({ importe: malo, fecha: '2026-05-01', tipo: 'regular' }), 'El importe del movimiento no es válido');
        }
        for (const desbordado of [100000000, -100000000, '100000000.00']) {
            rechaza(() => validarMovimientoAhorro({ importe: desbordado, fecha: '2026-05-01', tipo: 'regular' }), 'El importe del movimiento supera el límite permitido.');
        }
    });

    test('rechaza fechas inválidas, tipos fuera del ENUM y descripciones inválidas', () => {
        for (const fecha of ['no-es-fecha', '   ', '2026-02-31', '2026-02-29', '2026-13-01', '2026-05-01T10:00:00Z', 123]) {
            rechaza(() => validarMovimientoAhorro({ importe: 10, fecha, tipo: 'regular' }), 'La fecha del movimiento debe ser una fecha válida (YYYY-MM-DD).');
        }
        for (const tipo of ['otro', '   ', 123]) {
            rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-05-01', tipo }), 'El tipo de movimiento debe ser regular o extraordinario.');
        }
        rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-05-01', tipo: 'regular', descripcion: 123 }), 'La descripción debe ser texto.');
        rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-05-01', tipo: 'regular', descripcion: 'd'.repeat(256) }), 'La descripción no puede superar los 255 caracteres.');
        rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-05-01', tipo: 'regular', descripcion: '😀'.repeat(256) }), 'La descripción no puede superar los 255 caracteres.');
    });
});
