// F-66: pruebas unitarias puras de validación de ahorros y movimientos (sin base de datos).
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from '../src/utils/validacionTexto.mjs';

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
    test('acepta valores válidos, límites exactos, emojis por puntos de código y negativos en ahorrado (importe_periodico >= 0, U-30)', () => {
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
                importe_periodico: 0,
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

describe('U-30: regla importe_periodico >= 0', () => {
    test('rechaza importe_periodico negativo (número o cadena decimal, incluido -0.001)', () => {
        for (const negativo of [-10, '-10', -0.001, '-0.001', -0.01, '-0.01', -99999999.99, '-99999999.99', ' -10 ']) {
            rechaza(() => validarAhorro({ concepto: 'Meta', importe_periodico: negativo }), 'El ahorro sugerido no puede ser negativo.');
        }
    });

    test('acepta ceros, null, undefined y positivos en importe_periodico', () => {
        for (const valido of [0, -0, '-0', '-0.00', '0.00', null, undefined, 0.01, 5.5, '25.50', 99999999.99, '99999999.99']) {
            assert.doesNotThrow(() => validarAhorro({ concepto: 'Meta', importe_periodico: valido }));
        }
    });

    test('conserva los mensajes previos de formato inválido y rango excedido', () => {
        for (const malo of ['', ' ', 'abc', '-Infinity', '-1e3']) {
            rechaza(() => validarAhorro({ concepto: 'Meta', importe_periodico: malo }), 'El ahorro sugerido no es válido.');
        }
        for (const desbordado of [100000000, -100000000, '-100000000.00']) {
            rechaza(() => validarAhorro({ concepto: 'Meta', importe_periodico: desbordado }), 'El ahorro sugerido supera el límite permitido.');
        }
    });

    test('conserva el orden de validación en validarAhorro frente a otros defectos', () => {
        rechaza(() => validarAhorro({ concepto: '', importe_periodico: -10 }), 'El concepto del ahorro es obligatorio.');
        rechaza(() => validarAhorro({ concepto: 'Meta', descripcion: 'd'.repeat(256), importe_periodico: -10 }), 'La descripción no puede superar los 255 caracteres.');
        rechaza(() => validarAhorro({ concepto: 'Meta', ahorrado: 'abc', importe_periodico: -10 }), 'El importe ahorrado no es válido');
        rechaza(() => validarAhorro({ concepto: 'Meta', fecha_objetivo: '2026-02-31', importe_periodico: -10 }), 'La fecha objetivo debe ser una fecha válida (YYYY-MM-DD).');
        rechaza(() => validarAhorro({ concepto: 'Meta', periodicidad: '', importe_periodico: -10 }), 'La periodicidad no es válida.');
        rechaza(() => validarAhorro({ concepto: 'Meta', importe_periodico: -10, activo: 2 }), 'El ahorro sugerido no puede ser negativo.');
    });

    test('ahorrado y validarMovimientoAhorro siguen aceptando negativos', () => {
        for (const neg of [-50, '-99999999.99', -0.01]) {
            assert.doesNotThrow(() => validarAhorro({ concepto: 'Meta', ahorrado: neg }));
        }
        for (const neg of [-10, '-0.01', '-99999999.99']) {
            assert.doesNotThrow(() => validarMovimientoAhorro({ importe: neg, fecha: '2026-05-01', tipo: 'regular' }));
        }
        // F-83 (DC-97): -0.001 se aceptaba y se guardaba 0.00; se rechaza por los decimales, no por el signo
        rechaza(() => validarAhorro({ concepto: 'Meta', ahorrado: -0.001 }), 'El importe admite como máximo 2 decimales.');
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

describe('O-44, DC-91: validación Unicode y adopción de validacionTexto.mjs', () => {
    const MAL_FORMADOS = ['\ud83d', '\udc00', 'a\ud83db', '\udc00\ud83d'];
    const CORPUS = [
        '',
        '   ',
        '\u00A0\u00A0',
        '\u2003',
        'General',
        '  Café  ',
        'a'.repeat(30),
        'a'.repeat(31),
        'İ'.repeat(15),
        'İ'.repeat(16),
        '😀'.repeat(30),
        '😀'.repeat(31),
        '👨‍👩‍👧‍👦'.repeat(4),
        '👨‍👩‍👧‍👦'.repeat(5),
        'e\u0301'.repeat(15),
        'e\u0301'.repeat(16),
        'a\u0000b',
        '\uFFFD'.repeat(30),
        '\uFFFD'.repeat(31),
        'd'.repeat(255),
        'd'.repeat(256),
        '😀'.repeat(255),
        '😀'.repeat(256),
        ...MAL_FORMADOS,
        '\ud83d'.repeat(31),
        '\ud83d'.repeat(256),
        null,
        undefined,
        123,
        {},
        []
    ];

    test('rechaza sustitutos sueltos en concepto y en las dos descripciones; U+FFFD y U+0000 siguen siendo válidos', () => {
        for (const malo of MAL_FORMADOS) {
            rechaza(() => validarAhorro({ concepto: malo }), 'El concepto del ahorro contiene caracteres no válidos.');
            rechaza(() => validarAhorro({ concepto: 'Meta', descripcion: malo }), 'La descripción contiene caracteres no válidos.');
            rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-05-01', tipo: 'regular', descripcion: malo }), 'La descripción contiene caracteres no válidos.');
        }
        assert.doesNotThrow(() => validarAhorro({ concepto: '\uFFFD'.repeat(30), descripcion: '\uFFFD'.repeat(255) }));
        assert.doesNotThrow(() => validarAhorro({ concepto: 'a\u0000b', descripcion: 'a\u0000b' }));
        assert.doesNotThrow(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-05-01', tipo: 'regular', descripcion: '\uFFFD'.repeat(255) }));
    });

    test('la comprobación de bien formado precede a la longitud y a los campos posteriores (contrato de O-44)', () => {
        rechaza(() => validarAhorro({ concepto: '\ud83d'.repeat(31) }), 'El concepto del ahorro contiene caracteres no válidos.');
        rechaza(() => validarAhorro({ concepto: 'Meta', descripcion: '\ud83d'.repeat(256) }), 'La descripción contiene caracteres no válidos.');
        rechaza(() => validarAhorro({ concepto: 'Meta', descripcion: '\ud83d', ahorrado: 'abc' }), 'La descripción contiene caracteres no válidos.');
        rechaza(() => validarAhorro({ concepto: '\ud83d', descripcion: '\udc00' }), 'El concepto del ahorro contiene caracteres no válidos.');
        rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-05-01', tipo: 'regular', descripcion: '\ud83d'.repeat(256) }), 'La descripción contiene caracteres no válidos.');
        rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-02-31', tipo: 'regular', descripcion: '\ud83d' }), 'La fecha del movimiento debe ser una fecha válida (YYYY-MM-DD).');
        rechaza(() => validarMovimientoAhorro({ importe: 10, fecha: '2026-05-01', tipo: 'otro', descripcion: '\ud83d' }), 'El tipo de movimiento debe ser regular o extraordinario.');
    });

    test('propiedad de idempotencia de normalizarConceptoAhorro sobre el corpus', () => {
        for (const entrada of CORPUS) {
            const una = normalizarConceptoAhorro(entrada);
            assert.deepEqual(normalizarConceptoAhorro(una), una, 'no idempotente para ' + JSON.stringify(entrada));
        }
    });

    test('diferencial de refactor: normalización y medida coinciden con la réplica literal antigua (diferencias ∅)', () => {
        const normalizarAntiguo = (concepto) => (typeof concepto === 'string' ? concepto.trim().toLowerCase() : concepto);
        const longitudAntigua = (texto) => Array.from(texto).length;
        for (const entrada of CORPUS) {
            assert.deepEqual(normalizarConceptoAhorro(entrada), normalizarAntiguo(entrada), 'normalización distinta en ' + JSON.stringify(entrada));
            assert.deepEqual(normalizarConceptoAhorro(entrada), normalizarTextoIdentificativo(entrada));
            if (typeof entrada === 'string') {
                assert.equal(longitudCaracteres(entrada), longitudAntigua(entrada), 'medida distinta en ' + JSON.stringify(entrada));
            }
        }
    });

    test('diferencial de contrato: las diferencias son las del predicado !esTextoBienFormado y fuera de él el resultado es idéntico', () => {
        const mensajeConceptoAntiguo = (concepto) => {
            if (concepto === undefined || concepto === null || (typeof concepto === 'string' && concepto.trim() === '')) return 'El concepto del ahorro es obligatorio.';
            if (typeof concepto !== 'string') return 'El concepto del ahorro debe ser texto.';
            const normalizado = typeof concepto === 'string' ? concepto.trim().toLowerCase() : concepto;
            if (Array.from(normalizado).length > 30) return 'El concepto del ahorro no puede superar los 30 caracteres.';
            return null;
        };
        const mensajeDescripcionAntiguo = (descripcion) => {
            if (descripcion === undefined || descripcion === null) return null;
            if (typeof descripcion !== 'string') return 'La descripción debe ser texto.';
            if (Array.from(descripcion).length > 255) return 'La descripción no puede superar los 255 caracteres.';
            return null;
        };
        const mensajeDe = (fn) => {
            try {
                fn();
                return null;
            } catch (error) {
                return error.message;
            }
        };
        const malFormado = (entrada) => typeof entrada === 'string' && !esTextoBienFormado(entrada);
        const esperadas = CORPUS.filter(malFormado);
        const diferenciasConcepto = [];
        const diferenciasDescripcion = [];
        for (const entrada of CORPUS) {
            const conceptoNuevo = mensajeDe(() => validarAhorro({ concepto: entrada }));
            const conceptoAntiguo = mensajeConceptoAntiguo(entrada);
            if (conceptoNuevo !== conceptoAntiguo) diferenciasConcepto.push([entrada, conceptoAntiguo, conceptoNuevo]);

            const descripcionNueva = mensajeDe(() => validarAhorro({ concepto: 'Meta', descripcion: entrada }));
            const descripcionAntigua = mensajeDescripcionAntiguo(entrada);
            if (descripcionNueva !== descripcionAntigua) diferenciasDescripcion.push([entrada, descripcionAntigua, descripcionNueva]);
        }
        // Las diferencias son exactamente los valores del predicado; fuera de él, resultado idéntico
        assert.deepEqual(diferenciasConcepto.map(([entrada]) => entrada), esperadas);
        assert.deepEqual(diferenciasDescripcion.map(([entrada]) => entrada), esperadas);
        for (const [, , nuevo] of diferenciasConcepto) assert.equal(nuevo, 'El concepto del ahorro contiene caracteres no válidos.');
        for (const [, , nuevo] of diferenciasDescripcion) assert.equal(nuevo, 'La descripción contiene caracteres no válidos.');
        for (const entrada of CORPUS.filter((valor) => !malFormado(valor))) {
            assert.equal(mensajeDe(() => validarAhorro({ concepto: entrada })), mensajeConceptoAntiguo(entrada), 'concepto idéntico fuera del predicado: ' + JSON.stringify(entrada));
            assert.equal(mensajeDe(() => validarAhorro({ concepto: 'Meta', descripcion: entrada })), mensajeDescripcionAntiguo(entrada), 'descripción idéntica fuera del predicado: ' + JSON.stringify(entrada));
        }
        // Ejemplos del predicado (no excepciones): con longitud excedida cambia el mensaje de longitud por el de caracteres no válidos
        assert.equal(mensajeDe(() => validarAhorro({ concepto: '\ud83d'.repeat(31) })), 'El concepto del ahorro contiene caracteres no válidos.');
        assert.equal(mensajeDe(() => validarAhorro({ concepto: 'Meta', descripcion: '\ud83d'.repeat(256) })), 'La descripción contiene caracteres no válidos.');
    });
});

describe('U-35: paridad del límite de importes con Savings.vue', () => {
    test('IMPORTE_MAXIMO_AHORRO en Savings.vue coincide con validacionAhorros.mjs', () => {
        const fuente = fs.readFileSync(new URL('../../src/views/pages/Savings.vue', import.meta.url), 'utf8');
        const coincidencia = fuente.match(/const\s+IMPORTE_MAXIMO_AHORRO\s*=\s*([0-9_]+(?:\.[0-9_]+)?)\s*;/);

        assert.ok(coincidencia, 'Savings.vue debe declarar const IMPORTE_MAXIMO_AHORRO = ...;');
        assert.equal(Number(coincidencia[1].replaceAll('_', '')), IMPORTE_MAXIMO_AHORRO);
    });
});
