// F-69: validación Unicode, tipo estricto y normalización de nombre e IBAN en cuentas sin base de datos.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';

import {
    IMPORTE_MAXIMO_CUENTA,
    LONGITUD_MAXIMA_IBAN_CUENTA,
    LONGITUD_MAXIMA_NOMBRE_CUENTA,
    TIPOS_CUENTA,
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

        const tipo = 'corriente';
        assert.doesNotThrow(() => validarCuenta({ nombre: 'a'.repeat(50), tipo }));
        rechaza({ nombre: 'a'.repeat(51), tipo }, 'El nombre de la cuenta no puede superar los 50 caracteres.');

        // 'İ' pasa de 1 a 2 puntos de código en minúsculas (U+0069 + U+0307)
        assert.doesNotThrow(() => validarCuenta({ nombre: '  ' + 'İ'.repeat(25) + '  ', tipo }));
        rechaza({ nombre: 'İ'.repeat(26), tipo }, 'El nombre de la cuenta no puede superar los 50 caracteres.');

        // Emojis, ZWJ y secuencias combinantes dentro del límite en puntos de código
        assert.doesNotThrow(() => validarCuenta({ nombre: '😀'.repeat(50), tipo }));
        rechaza({ nombre: '😀'.repeat(51), tipo }, 'El nombre de la cuenta no puede superar los 50 caracteres.');
        assert.doesNotThrow(() => validarCuenta({ nombre: '👨‍👩‍👧‍👦', tipo }));
        assert.doesNotThrow(() => validarCuenta({ nombre: 'e\u0301'.repeat(25), tipo }));
        assert.doesNotThrow(() => validarCuenta({ nombre: 'a\u0000b', tipo }));
        assert.doesNotThrow(() => validarCuenta({ nombre: '\uFFFD', tipo }));

        for (const nombre of ['\ud83d', 'a\ud83db', '\udc00']) {
            rechaza({ nombre }, 'El nombre de la cuenta contiene caracteres no válidos.');
        }
    });
});

describe('F-69: IBAN de cuenta (opción b: tipo estricto + vacío/espacios a null)', () => {
    const tipo = 'corriente';
    test('acepta undefined, null, vacío o solo espacios normalizados a null y rechaza no texto', () => {
        assert.equal(LONGITUD_MAXIMA_IBAN_CUENTA, 34);
        for (const iban of [undefined, null, '', '   ', '\u00A0']) {
            assert.equal(normalizarIbanCuenta(iban), null);
            assert.doesNotThrow(() => validarCuenta({ nombre: 'Corriente', tipo, iban }));
        }
        assert.equal(normalizarIbanCuenta('  ES91  '), 'ES91');
        assert.equal(normalizarIbanCuenta('\u00A0ES91\u00A0'), 'ES91');

        for (const iban of [12345, 0, false, true, {}, ['ES91']]) {
            rechaza({ nombre: 'Corriente', tipo, iban }, 'El IBAN de la cuenta debe ser texto.');
        }
    });

    test('mide puntos de código sobre el valor recortado sin cambiar mayúsculas y rechaza sustitutos sueltos', () => {
        // El IBAN no pasa a minúsculas, pero 'İ'x34 <= 34 y 'İ'x35 > 34
        assert.doesNotThrow(() => validarCuenta({ nombre: 'Corriente', tipo, iban: 'İ'.repeat(34) }));
        rechaza({ nombre: 'Corriente', tipo, iban: 'İ'.repeat(35) }, 'El IBAN de la cuenta no puede superar los 34 caracteres.');

        assert.doesNotThrow(() => validarCuenta({ nombre: 'Corriente', tipo, iban: '😀'.repeat(34) }));
        rechaza({ nombre: 'Corriente', tipo, iban: '😀'.repeat(35) }, 'El IBAN de la cuenta no puede superar los 34 caracteres.');

        assert.doesNotThrow(() => validarCuenta({ nombre: 'Corriente', tipo, iban: '  ' + 'B'.repeat(34) + '  ' }));
        rechaza({ nombre: 'Corriente', tipo, iban: '  ' + 'B'.repeat(35) + '  ' }, 'El IBAN de la cuenta no puede superar los 34 caracteres.');

        for (const iban of ['\ud83d', 'ES\ud83d', '\ud83e']) {
            rechaza({ nombre: 'Corriente', tipo, iban }, 'El IBAN de la cuenta contiene caracteres no válidos.');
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
                validarCuenta({ nombre: v, tipo: 'corriente', iban: null });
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
                validarCuenta({ nombre: 'Corriente', tipo: 'corriente', iban: v });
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

describe('F-74: tipo, saldo_actual, activa y descripcion de cuenta', () => {
    const base = { nombre: 'Cta', tipo: 'corriente' };
    const mensajeTipo = 'El tipo de la cuenta debe ser uno de: ' + TIPOS_CUENTA.join(', ') + '.';

    test('tipo: obligatorio, texto estricto y uno de TIPOS_CUENTA sin distinguir mayúsculas', () => {
        assert.deepEqual(TIPOS_CUENTA, ['corriente', 'ahorro', 'inversión', 'conjunta', 'efectivo', 'tja crédito', 'otros']);

        for (const tipo of TIPOS_CUENTA) assert.doesNotThrow(() => validarCuenta({ nombre: 'Cta', tipo }));
        for (const tipo of ['CORRIENTE', 'Ahorro', 'INVERSIÓN', 'TJA CRÉDITO']) assert.doesNotThrow(() => validarCuenta({ nombre: 'Cta', tipo }));

        for (const tipo of [undefined, null, '']) rechaza({ nombre: 'Cta', tipo }, 'El tipo de la cuenta es obligatorio.');
        for (const tipo of [5, true, false, { a: 1 }, ['corriente']]) rechaza({ nombre: 'Cta', tipo }, 'El tipo de la cuenta debe ser texto.');
        for (const tipo of ['invalido', 'corriente ', ' corriente', 'inversion', 'tja credito', 'otros.']) rechaza({ nombre: 'Cta', tipo }, mensajeTipo);
    });

    test('saldo_actual: opcional, null, número o cadena decimal, finitud y rango DECIMAL(12,2)', () => {
        assert.equal(IMPORTE_MAXIMO_CUENTA, 9999999999.99);

        for (const saldo_actual of [undefined, null, 0, -0, -50, 12.34, 9999999999.99, -9999999999.99, '12.34', '12.340', '.5', '+5', ' 10 ', '9999999999.99']) {
            assert.doesNotThrow(() => validarCuenta({ ...base, saldo_actual }), String(saldo_actual));
        }
        for (const saldo_actual of ['1e3', '1e-7', '1E3', '1e21', '1,5', '', 'abc', '0x10', 'Infinity', true, false, { a: 1 }, ['1'], Infinity, NaN]) {
            rechaza({ ...base, saldo_actual }, 'El saldo actual no es válido');
        }
        // F-83 (DC-97): estos siete valores se aceptaban y MariaDB los redondeaba
        for (const saldo_actual of [12.345, 0.005, -12.345, 0.0000001, 1e-7, '12.345', '0.0000001']) {
            rechaza({ ...base, saldo_actual }, 'El importe admite como máximo 2 decimales.');
        }
        for (const saldo_actual of [1e21, 9999999999.995, 10000000000, 99999999999.99, -10000000000]) {
            rechaza({ ...base, saldo_actual }, 'El saldo actual supera el límite permitido.');
        }
    });

    test('activa: 0/1 o texto 0/1; null y los demás valores rechazados', () => {
        for (const activa of [undefined, 0, 1, '0', '1']) assert.doesNotThrow(() => validarCuenta({ ...base, activa }));
        for (const activa of [null, true, false, 2, -1, 0.5, 'abc', '']) {
            rechaza({ ...base, activa }, 'El campo activa debe ser 0 o 1.');
        }
    });

    test('descripcion: opcional, texto estricto, bien formado y de hasta 65 535 bytes UTF-8 (F-71)', () => {
        for (const descripcion of [undefined, null, '', 'texto', '😀'.repeat(255), 'a'.repeat(65535), 'a\u0000b', '\uFFFD', 'İ']) {
            assert.doesNotThrow(() => validarCuenta({ ...base, descripcion }));
        }
        for (const descripcion of [0, false, true, 12345, { a: 1 }, [1]]) {
            rechaza({ ...base, descripcion }, 'La descripción de la cuenta debe ser texto.');
        }
        for (const descripcion of ['ok\ud83d', '\ud83d', 'a\ud83db']) {
            rechaza({ ...base, descripcion }, 'La descripción de la cuenta contiene caracteres no válidos.');
        }
        // Se mide en bytes, no en caracteres: la columna es TEXT
        for (const [caracter, bytes] of [['a', 1], ['ñ', 2], ['€', 3], ['😀', 4]]) {
            const caben = Math.floor(65535 / bytes);
            assert.doesNotThrow(() => validarCuenta({ ...base, descripcion: caracter.repeat(caben) }), caracter);
            rechaza({ ...base, descripcion: caracter.repeat(caben + 1) }, 'La descripción de la cuenta es demasiado larga.');
        }
    });

    test('orden: nombre e iban antes que tipo, y tipo antes que saldo, activa y descripcion', () => {
        rechaza({ nombre: '', tipo: 'invalido' }, 'El nombre de la cuenta es obligatorio.');
        rechaza({ nombre: 'Cta', iban: 123, tipo: 'invalido' }, 'El IBAN de la cuenta debe ser texto.');
        rechaza({ nombre: 'Cta', tipo: 'invalido', saldo_actual: 'abc' }, mensajeTipo);
        rechaza({ nombre: 'Cta', tipo: 'corriente', saldo_actual: 'abc', activa: 2 }, 'El saldo actual no es válido');
        rechaza({ nombre: 'Cta', tipo: 'corriente', activa: 2, descripcion: 12345 }, 'El campo activa debe ser 0 o 1.');
    });
});


// estadoPrevio es una instantánea del comportamiento anterior a F-74 medida sobre conta_hogar_http_test
// el 2026-12-22 (alta de Cuentas): no es un modelo vivo de MariaDB y no se actualiza si cambia el esquema.
describe('C8: diferencial de F-74 frente al comportamiento previo (medido sobre conta_hogar_http_test)', () => {
    const corpus = [
        ['tipo_undefined', 'tipo', undefined],
        ['tipo_null', 'tipo', null],
        ['tipo_empty', 'tipo', ''],
        ['tipo_valido', 'tipo', 'corriente'],
        ['tipo_MAYUS', 'tipo', 'INVERSIÓN'],
        ['tipo_trailing', 'tipo', 'corriente '],
        ['tipo_leading', 'tipo', ' corriente'],
        ['tipo_sin_acento', 'tipo', 'inversion'],
        ['tipo_numero', 'tipo', 5],
        ['tipo_bool', 'tipo', true],
        ['tipo_invalido', 'tipo', 'invalido'],
        ['saldo_undefined', 'saldo_actual', undefined],
        ['saldo_null', 'saldo_actual', null],
        ['saldo_rounded', 'saldo_actual', 12.345],
        ['saldo_small', 'saldo_actual', 0.0000001],
        ['saldo_exp_num', 'saldo_actual', 1e-7],
        ['saldo_exp_str', 'saldo_actual', '1e-7'],
        ['saldo_1e3_str', 'saldo_actual', '1e3'],
        ['saldo_1e21', 'saldo_actual', 1e21],
        ['saldo_max', 'saldo_actual', 9999999999.99],
        ['saldo_over', 'saldo_actual', 10000000000],
        ['saldo_bool', 'saldo_actual', true],
        ['saldo_comma', 'saldo_actual', '1,5'],
        ['saldo_abc', 'saldo_actual', 'abc'],
        ['activa_undefined', 'activa', undefined],
        ['activa_null', 'activa', null],
        ['activa_2', 'activa', 2],
        ['activa_minus', 'activa', -1],
        ['activa_half', 'activa', 0.5],
        ['activa_bool', 'activa', true],
        ['activa_str', 'activa', '1'],
        ['activa_abc', 'activa', 'abc'],
        ['desc_null', 'descripcion', null],
        ['desc_empty', 'descripcion', ''],
        ['desc_text', 'descripcion', 'texto'],
        ['desc_number', 'descripcion', 12345],
        ['desc_bool', 'descripcion', false],
        ['desc_lone', 'descripcion', 'ok\ud83d'],
        ['desc_fffd', 'descripcion', '\uFFFD'],
        ['desc_65535', 'descripcion', 'a'.repeat(65535)],
        ['desc_65536', 'descripcion', 'a'.repeat(65536)]
    ];

    // Comportamiento medido antes de F-74 (sin validación: lo que aceptaba MariaDB o devolvía 500)
    const sinAcentos = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const estadoPrevio = {
        tipo: (v) => {
            if (v === undefined || v === null || v === '') return 'error_500_bd';
            if (typeof v === 'number' || typeof v === 'boolean') return v >= 1 && v <= 7 ? 'acepta' : 'error_500_bd';
            if (typeof v !== 'string') return 'error_500_bd';
            if (v !== v.replace(/^ +/, '')) return 'error_500_bd';
            return TIPOS_CUENTA.some((t) => sinAcentos(t) === sinAcentos(v.replace(/ +$/, ''))) ? 'acepta' : 'error_500_bd';
        },
        saldo_actual: (v) => {
            if (v === undefined || v === null) return 'acepta';
            let n;
            if (typeof v === 'boolean') n = v ? 1 : 0;
            else if (typeof v === 'number') n = v;
            else if (typeof v === 'string') {
                const t = v.trim();
                if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t)) return 'error_500_bd';
                n = Number(t);
            } else return 'error_500_bd';
            return Number.isFinite(n) && Math.abs(n) <= 9999999999.99 ? 'acepta' : 'error_500_bd';
        },
        activa: (v) => {
            if (v === undefined || v === null || typeof v === 'number' || typeof v === 'boolean') return 'acepta';
            if (typeof v === 'string') return /^[+-]?\d+$/.test(v.trim()) ? 'acepta' : 'error_500_bd';
            return 'error_500_bd';
        },
        descripcion: (v) => (typeof v === 'string' && Buffer.byteLength(v, 'utf8') > 65535 ? 'error_500_bd' : 'acepta')
    };

    // F-83 (DC-97): cambio posterior a F-74, con grupo propio para que no quede oculto en 'acepta->rechaza_400'
    const MENSAJE_F83 = 'El importe admite como máximo 2 decimales.';

    const estadoNuevo = (campo, valor) => {
        const datos = { nombre: 'Cta', tipo: 'corriente', iban: null, saldo_actual: 0, activa: 1, descripcion: '', [campo]: valor };
        if (valor === undefined) delete datos[campo];
        try {
            validarCuenta(datos);
            return 'acepta';
        } catch (e) {
            if (e.message === MENSAJE_F83) return 'rechaza_400_decimales_f83';
            return e.status === 400 ? 'rechaza_400' : 'otro';
        }
    };

    test('cada diferencia frente al comportamiento previo pertenece a un grupo declarado', () => {
        const declarados = new Set([
            'tipo:acepta->rechaza_400', // 'corriente ', 'inversion', 5, true (grupo 201→400)
            'tipo:error_500_bd->rechaza_400', // undefined, null, '', ' corriente', 'invalido'
            'saldo_actual:acepta->rechaza_400', // booleanos y cadenas no decimales o con exponente
            'saldo_actual:acepta->rechaza_400_decimales_f83', // más de dos decimales
            'saldo_actual:error_500_bd->rechaza_400', // fuera de rango o no convertibles
            'activa:acepta->rechaza_400', // null, booleanos, 2, -1, 0.5
            'activa:error_500_bd->rechaza_400', // 'abc'
            'descripcion:acepta->rechaza_400', // no texto y sustitutos sueltos
            'descripcion:error_500_bd->rechaza_400' // más de 65 535 bytes (F-71)
        ]);

        const noDeclaradas = corpus
            .map(([caso, campo, valor]) => ({ caso, campo, antes: estadoPrevio[campo](valor), despues: estadoNuevo(campo, valor) }))
            .filter((d) => d.antes !== d.despues && !declarados.has(`${d.campo}:${d.antes}->${d.despues}`));

        assert.deepEqual(noDeclaradas, []);
        assert.deepEqual(corpus.filter(([, campo, valor]) => estadoNuevo(campo, valor) === 'rechaza_400_decimales_f83').map(([caso]) => caso), ['saldo_rounded', 'saldo_small', 'saldo_exp_num']);

        // Sin cambio de comportamiento en los casos legítimos medidos
        assert.equal(estadoNuevo('tipo', 'CORRIENTE'), 'acepta');
        assert.equal(estadoNuevo('saldo_actual', 12.34), 'acepta');
        assert.equal(estadoNuevo('saldo_actual', '12.340'), 'acepta');
        assert.equal(estadoNuevo('activa', 0), 'acepta');
        assert.equal(estadoNuevo('activa', '1'), 'acepta');
        assert.equal(estadoNuevo('descripcion', 'a'.repeat(65535)), 'acepta');
        assert.equal(estadoNuevo('descripcion', 'a'.repeat(65536)), 'rechaza_400');
    });
});

describe('U-33: paridad del límite de saldo_actual con Accounts.vue', () => {
    test('IMPORTE_MAXIMO_CUENTA en Accounts.vue coincide con validacionCuentas.mjs', () => {
        const fuente = fs.readFileSync(new URL('../../src/views/pages/Accounts.vue', import.meta.url), 'utf8');
        const coincidencia = fuente.match(/const\s+IMPORTE_MAXIMO_CUENTA\s*=\s*([0-9_]+(?:\.[0-9_]+)?)\s*;/);

        assert.ok(coincidencia, 'Accounts.vue debe declarar const IMPORTE_MAXIMO_CUENTA = ...;');
        assert.equal(Number(coincidencia[1].replaceAll('_', '')), IMPORTE_MAXIMO_CUENTA);
    });
});
