// F-69, F-71, F-75: validación de recibos y sus cargos sin base de datos.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';

import {
    BYTES_MAXIMOS_COMENTARIO_CARGO,
    IMPORTE_MAXIMO_RECIBO,
    LONGITUD_MAXIMA_CONCEPTO_RECIBO,
    cambiaCargoPagado,
    cambiaDatosRecibo,
    fechasInformadas,
    normalizarConceptoRecibo,
    validarBorradoRecibo,
    validarLimpieza,
    validarRecibo
} from '../src/utils/validacionRecibos.mjs';

const CARGO = { fecha: '2026-04-10', estado: 'pendiente', comentario: '', activo: 1 };
const VALIDO = { concepto: 'luz', periodicidad: 'anual', importe: 50, categoria: 'hogar', cuenta_id: 1, modoFechas: 'manual', cargo: [CARGO] };
const acepta = (datos, etiqueta) => assert.doesNotThrow(() => validarRecibo({ ...VALIDO, ...datos }), etiqueta);

function rechaza(datos, mensaje) {
    assert.throws(() => validarRecibo({ ...VALIDO, ...datos }), (error) => {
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

        acepta({ concepto: 'a'.repeat(30) });
        acepta({ concepto: '  ' + 'a'.repeat(30) + '  ' });
        rechaza({ concepto: 'a'.repeat(31) }, 'El concepto del recibo no puede superar los 30 caracteres.');

        // 'İ' pasa de 1 a 2 puntos de código en minúsculas (U+0069 + U+0307)
        acepta({ concepto: '  ' + 'İ'.repeat(15) + '  ' });
        rechaza({ concepto: 'İ'.repeat(16) }, 'El concepto del recibo no puede superar los 30 caracteres.');

        // Emojis, ZWJ y secuencias combinantes dentro del límite en puntos de código
        acepta({ concepto: '😀'.repeat(16) });
        acepta({ concepto: '😀'.repeat(30) });
        rechaza({ concepto: '😀'.repeat(31) }, 'El concepto del recibo no puede superar los 30 caracteres.');
        acepta({ concepto: '👨‍👩‍👧‍👦' });
        acepta({ concepto: 'e\u0301'.repeat(15) });
        acepta({ concepto: 'a\u0000b' });
        acepta({ concepto: '\uFFFD' });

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
                validarRecibo({ ...VALIDO, concepto: v });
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

describe('F-75, F-71: importes, fechas, cuenta y cargos', () => {
    const cargo = (extra) => ({ cargo: [{ ...CARGO, ...extra }] });
    const IMPORTE = 'El importe debe ser un número positivo.';
    const IMPORTE_CARGO = 'El importe del cargo debe ser un número mayor o igual que 0.';

    test('importe: mayor que 0, hasta el máximo, con dos decimales y texto con la regla común de espacios', () => {
        assert.equal(IMPORTE_MAXIMO_RECIBO, 99999999.99);
        for (const v of [0.01, 12.34, 99999999.99, '10', '10.00', '12.340', ' 5 ', '\t5\n']) acepta({ importe: v }, JSON.stringify(v));
        for (const v of [undefined, null, '', 0, false, NaN]) rechaza({ importe: v }, 'Faltan campos obligatorios: importe (vacío o 0).');
        for (const v of [-1, '-1', '0', '0.00', ' ', '\u00a0', '\u00a05', '5\v', '1e3', '0x10', '5,5', 'abc', true, [], [5], {}, Infinity]) rechaza({ importe: v }, IMPORTE);
        for (const v of [99999999.994, 100000000, '100000000']) rechaza({ importe: v }, 'El importe supera el límite permitido.');
        for (const v of [0.001, 12.345, '12.345', 0.1 + 0.2]) rechaza({ importe: v }, 'El importe admite como máximo 2 decimales.');
    });

    test('cargo[].importe: 0 es válido, omitido, null y vacío no se convierten, y el texto inválido no es ni 0 ni ausencia', () => {
        for (const v of [undefined, null, '', 0, '0', '0.00', 12.34, '12.340', ' 5 ', 99999999.99]) acepta(cargo({ importe: v }), JSON.stringify(v));
        for (const v of [' ', '\u00a0', '\u00a05', '5\v', '5.', '1e3', '0x10', 'abc', true, false, [], [5], {}, -0.01, '-1', NaN]) rechaza(cargo({ importe: v }), IMPORTE_CARGO);
        rechaza(cargo({ importe: 100000000 }), 'El importe del cargo supera el límite permitido.');
        for (const v of [0.001, 12.345]) rechaza(cargo({ importe: v }), 'El importe del cargo admite como máximo 2 decimales.');
    });

    test('fechas de calendario AAAA-MM-DD entre 1000 y 9999; vacía o 1970-01-01 no cuenta como informada', () => {
        for (const v of ['1000-01-01', '2028-02-29', '9999-12-31']) {
            acepta({ fecha_inicial: v }, v);
            acepta(cargo({ fecha: v }), v);
        }
        for (const v of ['0999-12-31', '2026-02-29', '2026-2-1', '2026/02/01', ' 2026-02-01', '2026-02-01T00:00:00Z', 20260201, true]) {
            rechaza({ fecha_inicial: v }, 'La fecha inicial debe ser una fecha válida con el formato AAAA-MM-DD.');
            rechaza(cargo({ fecha: v }), 'La fecha del cargo debe ser una fecha válida con el formato AAAA-MM-DD.');
        }
        for (const v of [undefined, null, '', 0, false, '1970-01-01']) rechaza(cargo({ fecha: v }), 'Indica al menos una fecha de cargo.');
        assert.deepEqual(fechasInformadas([{ fecha: null }, { fecha: '1970-01-01' }, { fecha: '2026-09-09' }, {}, { fecha: '2026-02-02' }]), ['2026-09-09', '2026-02-02']);
    });

    test('comentario: el tope se mide en bytes UTF-8 del texto tal como se guarda', () => {
        assert.equal(BYTES_MAXIMOS_COMENTARIO_CARGO, 65535);
        for (const v of [undefined, null, '', ' x ', 'a\0b', 'a'.repeat(65535), 'ñ'.repeat(32767) + 'a', '€'.repeat(21845), '😀'.repeat(16383) + 'abc']) acepta(cargo({ comentario: v }));
        for (const v of ['a'.repeat(65536), ' '.repeat(65536), 'ñ'.repeat(32768), '€'.repeat(21845) + 'a', '😀'.repeat(16384)]) rechaza(cargo({ comentario: v }), 'El comentario del cargo es demasiado largo.');
        for (const v of [0, false, 5, [], {}]) rechaza(cargo({ comentario: v }), 'El comentario del cargo debe ser texto.');
        rechaza(cargo({ comentario: '\udc00' }), 'El comentario del cargo contiene caracteres no válidos.');
    });

    test('solo se valida lo que la operación usa', () => {
        const malo = { fecha: 'x', importe: 'x', comentario: 5, estado: 'otro', activo: '0', id: 'x' };
        for (const lista of [undefined, null, 'x', 5, {}, [null], ['x'], [{ ...malo, activo: 0 }], [CARGO, malo]]) acepta({ modoFechas: 'auto', cargo: lista }, 'alta auto ' + JSON.stringify(lista));
        for (const lista of [undefined, null, 'x', 5, {}, [null], ['x'], [{ ...malo, activo: 0 }], [CARGO, malo]]) acepta({ id: 1, modoFechas: 'auto', cargo: lista }, 'edición auto ' + JSON.stringify(lista));
        for (const id of [undefined, 1]) rechaza({ id, modoFechas: 'auto', cargo: [malo] }, 'El campo activo del cargo debe ser 0 o 1.');
        acepta(cargo({ id: 'x' }), 'el alta no usa cargo[].id');
        rechaza({ id: 1, ...cargo({ id: 'x' }) }, 'El parámetro cargo.id debe ser un número entero positivo');
        acepta({ cargo: [CARGO, { ...malo, fecha: null }] }, 'un cargo sin fecha no se guarda en el alta');
        acepta({ id: 1, cargo: [CARGO, { ...malo, fecha: null, id: null }] }, 'ni en la edición si tampoco tiene id');
        rechaza({ id: 1, cargo: [{ ...malo, fecha: null, id: null }] }, 'El campo activo del cargo debe ser 0 o 1.');
        acepta({ id: 1, cargo: [{ id: null, fecha: null }] }, 'la edición no exige fechas');
    });

    test('un alta que no es automática necesita al menos una fecha de cargo (F-86, DC-105)', () => {
        for (const modoFechas of [undefined, null, '', 'manual']) for (const lista of [undefined, null, '', [], [{ activo: 0 }]]) rechaza({ modoFechas, fecha_inicial: '2026-05-05', cargo: lista }, 'Indica al menos una fecha de cargo.');
        acepta({ modoFechas: undefined });
        for (const lista of [undefined, null, '']) rechaza({ id: 1, modoFechas: undefined, cargo: lista }, 'Para editar un recibo en modo manual hay que indicar cargo.');
        acepta({ id: 1, modoFechas: undefined, cargo: [] }, 'la edición no exige fechas');
    });

    test('un segundo cargo no válido se rechaza aunque el primero lo sea', () => {
        rechaza({ cargo: [CARGO, { ...CARGO, importe: 'x' }] }, IMPORTE_CARGO);
    });
});

describe('U-35: paridad del límite de importes con ListBills.vue', () => {
    test('IMPORTE_MAXIMO_RECIBO en ListBills.vue coincide con validacionRecibos.mjs', () => {
        const fuente = fs.readFileSync(new URL('../../src/views/pages/ListBills.vue', import.meta.url), 'utf8');
        const coincidencia = fuente.match(/const\s+IMPORTE_MAXIMO_RECIBO\s*=\s*([0-9_]+(?:\.[0-9_]+)?)\s*;/);

        assert.ok(coincidencia, 'ListBills.vue debe declarar const IMPORTE_MAXIMO_RECIBO = ...;');
        assert.equal(Number(coincidencia[1].replaceAll('_', '')), IMPORTE_MAXIMO_RECIBO);
    });
});

describe('F-87: borrado de un recibo o de una fecha', () => {
    test('el id es obligatorio y entero; sin fecha se borra entero, y vacía no es lo mismo que sin fecha', () => {
        for (const datos of [{ id: 1 }, { id: '12', fecha: null }, { id: 12, fecha: undefined }, { id: 12, fecha: '2028-02-29' }]) assert.doesNotThrow(() => validarBorradoRecibo(datos));
        const falla = (datos, message) => assert.throws(() => validarBorradoRecibo(datos), { name: 'ErrorDeNegocio', status: 400, message });
        for (const id of [undefined, null, '', 0, '12x', '012', 1.5, [1]]) falla({ id }, 'El parámetro id debe ser un número entero positivo');
        for (const fecha of ['', ' ', 0, false, '2026-02-31', '2026-02-29', '2026-3-1', '2026-03-01T00:00:00Z', ['2026-03-01'], {}, new Date()]) falla({ id: 1, fecha }, 'La fecha del cargo debe ser una fecha válida con el formato AAAA-MM-DD.');
    });
});

// F-91, DC-100: tabla de normalización con la que se decide si un cargo pagado cambia
describe('F-91: cambiaCargoPagado', () => {
    const GUARDADO = { estado: 'cargado', fecha: '2026-03-10', comentario: 'orig', importe: '42.00' };
    const cambia = (nuevo, guardado = {}, importeRecibo = '50.00') => cambiaCargoPagado({ ...GUARDADO, ...guardado }, { ...GUARDADO, ...guardado, importe: undefined, ...nuevo }, importeRecibo);

    test('importe: ausente, null o vacío no cambia; número y texto se comparan por su valor', () => {
        for (const importe of [undefined, null, '', 42, '42', '42.0', '42.00']) assert.equal(cambia({ importe }), false, String(importe));
        for (const importe of [0, '0', 42.01, '42.01', '41.99', 50]) assert.equal(cambia({ importe }), true, String(importe));
        assert.equal(cambia({ importe: 10 }, { importe: '10.00' }), false);
        assert.equal(cambia({ importe: 0 }, { importe: '0.00' }), false);
        assert.equal(cambia({ importe: 0.3 }, { importe: '0.30' }), false);
    });

    test('importe guardado vacío: equivale al del recibo antes de la edición', () => {
        for (const importe of [undefined, null, '', 50, '50.00']) assert.equal(cambia({ importe }, { importe: null }), false, String(importe));
        for (const importe of [0, 49.99, 99]) assert.equal(cambia({ importe }, { importe: null }), true, String(importe));
    });

    test('comentario: ausente y null equivalen a vacío; el resto se compara tal cual', () => {
        for (const comentario of [undefined, null, '', 'Orig', 'orig ', ' ']) assert.equal(cambia({ comentario }), true, String(comentario));
        for (const comentario of [undefined, null, '']) assert.equal(cambia({ comentario }, { comentario: '' }), false, String(comentario));
        assert.equal(cambia({ comentario: 'orig' }), false);
        assert.equal(cambia({ comentario: 'x' }, { comentario: '' }), true);
    });

    test('estado y fecha: cualquier valor distinto cambia; la fecha con hora no pasa la validación', () => {
        for (const estado of ['pendiente', 'rechazado']) assert.equal(cambia({ estado }), true, estado);
        for (const fecha of ['2026-03-11', '2026-04-10', '2025-03-10']) assert.equal(cambia({ fecha }), true, fecha);
        assert.equal(cambia({}), false);
        for (const fecha of ['2026-03-10T00:00:00Z', '2026-03-10 00:00:00']) rechaza({ id: 1, cargo: [{ ...CARGO, id: 1, fecha }] }, 'La fecha del cargo debe ser una fecha válida con el formato AAAA-MM-DD.');
    });

    test('el activo no es del pago: no cuenta', () => {
        assert.equal(cambia({ activo: 0 }, { activo: 1 }), false);
    });
});

describe('F-89: validarLimpieza', () => {
    const C = { id: 1, estado: 'pendiente', fecha: '2026-03-10' };
    const mensaje = (datos) => {
        try {
            validarLimpieza({ id: 1, cargos: [C], ...datos });
            return null;
        } catch (error) {
            assert.deepEqual([error.name, error.status], ['ErrorDeNegocio', 400]);
            return error.message;
        }
    };

    test('admite los cargos tal como los devuelve la API, también uno antiguo sin fecha', () => {
        for (const cargos of [[C], [{ ...C, id: '1' }], [C, { ...C, id: 2, estado: 'cargado' }], [{ ...C, fecha: null }]]) assert.equal(mensaje({ cargos }), null);
    });

    test('rechaza la lista vacía, los repetidos y cualquier campo no válido', () => {
        for (const cargos of [undefined, null, [], {}, 'x']) assert.match(mensaje({ cargos }), /lista no vacía/);
        for (const c of [null, 1, 'x', [C]]) assert.match(mensaje({ cargos: [c] }), /debe ser un objeto/);
        assert.match(mensaje({ cargos: [C, { ...C, id: '1' }] }), /repetir/);
        for (const id of [0, -1, 1.5, '1x', null, [1]]) assert.match(mensaje({ cargos: [{ ...C, id }] }), /cargos\.id/);
        for (const estado of ['', 'pagado', null, 0]) assert.match(mensaje({ cargos: [{ ...C, estado }] }), /estado del cargo/);
        for (const fecha of ['', undefined, '2026-02-31', '2026-03-10T00:00:00Z', 20260310]) assert.match(mensaje({ cargos: [{ ...C, fecha }] }), /fecha del cargo/);
        assert.match(mensaje({ id: '1x' }), /parámetro id/);
    });
});

describe('F-92, DC-119: qué cuenta como cambio en los datos de un recibo', () => {
    const guardado = { concepto: 'luz', periodicidad: 'mensual', importe: '50.00', categoria_id: 3, cuenta_id: 7, fecha_inicial: '2025-01-10' };
    const enviado = { ...guardado, importe: 50 };

    test('lo mismo escrito de otra forma no es un cambio', () => {
        for (const igual of [{}, { concepto: ' LUZ ' }, { importe: '50.0' }, { cuenta_id: '7' }, { fecha_inicial: undefined }, { fecha_inicial: null }, { fecha_inicial: '' }]) assert.equal(cambiaDatosRecibo(guardado, { ...enviado, ...igual }), false, JSON.stringify(igual));
        assert.equal(cambiaDatosRecibo({ ...guardado, concepto: 'Luz' }, enviado), false, 'guardado antes de DC-31');
    });

    test('cada campo distinto es un cambio', () => {
        for (const otro of [{ concepto: 'gas' }, { periodicidad: 'anual' }, { importe: 50.01 }, { categoria_id: 4 }, { cuenta_id: 8 }, { fecha_inicial: '2025-01-11' }]) assert.equal(cambiaDatosRecibo(guardado, { ...enviado, ...otro }), true, JSON.stringify(otro));
    });

    test('completar lo que estaba vacío no es un cambio', () => {
        for (const campo of Object.keys(guardado)) assert.equal(cambiaDatosRecibo({ ...guardado, [campo]: null }, enviado), false, campo);
    });
});
