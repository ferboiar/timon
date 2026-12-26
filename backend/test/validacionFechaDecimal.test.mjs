// O-40, F-78, F-72, DC-96: primitivas compartidas de fecha y decimal, sin base de datos.
// El diferencial compara con copias literales de las funciones anteriores a O-40 (commit 3cf7443): no las actualices.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ErrorDeNegocio } from '../src/utils/errorDeNegocio.mjs';
import { validarAhorro, validarMovimientoAhorro } from '../src/utils/validacionAhorros.mjs';
import { validarAnticipo, validarPago, validarSustitucionPago } from '../src/utils/validacionAnticipos.mjs';
import { validarCuenta } from '../src/utils/validacionCuentas.mjs';
import { esFechaCalendarioISO, validarDecimal } from '../src/utils/validacionFechaDecimal.mjs';
import { MENSAJE_MAS_DE_DOS_DECIMALES } from '../../src/utils/importeFormato.js';

// --- Copias literales anteriores a O-40 ---
const PATRON_DECIMAL = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const PATRON_FECHA_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DIAS_POR_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const IMPORTE_MAXIMO_AHORRO = 99999999.99;
const IMPORTE_MAXIMO_CUENTA = 9999999999.99;

function fechaAhorrosAnterior(valor) {
    if (typeof valor !== 'string') return false;
    const coincidencia = PATRON_FECHA_ISO.exec(valor);
    if (!coincidencia) return false;
    const anio = Number(coincidencia[1]);
    const mes = Number(coincidencia[2]);
    const dia = Number(coincidencia[3]);
    if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return false;
    const fecha = new Date(Date.UTC(anio, mes - 1, dia));
    return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

function fechaAnticiposAnterior(valor) {
    if (typeof valor !== 'string') return false;
    const coincidencia = PATRON_FECHA_ISO.exec(valor);
    if (!coincidencia) return false;
    const anio = Number(coincidencia[1]);
    const mes = Number(coincidencia[2]);
    const dia = Number(coincidencia[3]);
    if (mes < 1 || mes > 12 || dia < 1) return false;
    const bisiesto = anio !== 0 && ((anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0);
    const diaMaximo = mes === 2 ? (bisiesto ? 29 : 28) : DIAS_POR_MES[mes - 1];
    return dia <= diaMaximo;
}

function validarDecimal10_2(valor, { obligatorio, mensajeInvalido, mensajeRango, permitirNegativo = true, mensajeNegativo }) {
    if (valor === undefined || valor === null) {
        if (obligatorio) throw new ErrorDeNegocio(mensajeInvalido, 400);
        return;
    }
    let numero;
    if (typeof valor === 'number') {
        numero = valor;
    } else if (typeof valor === 'string') {
        const texto = valor.trim();
        if (!PATRON_DECIMAL.test(texto)) throw new ErrorDeNegocio(mensajeInvalido, 400);
        numero = Number(texto);
    } else {
        throw new ErrorDeNegocio(mensajeInvalido, 400);
    }
    if (!Number.isFinite(numero)) throw new ErrorDeNegocio(mensajeInvalido, 400);
    if (Math.abs(numero) > IMPORTE_MAXIMO_AHORRO) throw new ErrorDeNegocio(mensajeRango, 400);
    if (!permitirNegativo && numero < 0) throw new ErrorDeNegocio(mensajeNegativo, 400);
}

function validarSaldoActual(saldo_actual) {
    if (saldo_actual === undefined || saldo_actual === null) return;
    let numero;
    if (typeof saldo_actual === 'number') {
        numero = saldo_actual;
    } else if (typeof saldo_actual === 'string') {
        const texto = saldo_actual.trim();
        if (!PATRON_DECIMAL.test(texto)) throw new ErrorDeNegocio('El saldo actual no es válido', 400);
        numero = Number(texto);
    } else {
        throw new ErrorDeNegocio('El saldo actual no es válido', 400);
    }
    if (!Number.isFinite(numero)) throw new ErrorDeNegocio('El saldo actual no es válido', 400);
    if (Math.abs(numero) > IMPORTE_MAXIMO_CUENTA) throw new ErrorDeNegocio('El saldo actual supera el límite permitido.', 400);
}
// --- Fin de las copias literales ---

/** Resultado observable de un validador: 'acepta' o nombre, código y mensaje del error. */
function resultado(accion) {
    try {
        accion();
        return 'acepta';
    } catch (error) {
        return `${error.name}|${error.status}|${error.codigo}|${error.message}`;
    }
}

const dos = (n) => String(n).padStart(2, '0');
/** Meses 00-13 y días 00-32. */
const MESES_Y_DIAS = Array.from({ length: 14 * 33 }, (_, i) => '-' + dos(Math.floor(i / 33)) + '-' + dos(i % 33));
const fechasDelAnio = (anio) => MESES_Y_DIAS.map((resto) => String(anio).padStart(4, '0') + resto);

const FECHAS_MAL_FORMADAS = ['', '   ', '2026-2-1', '2026-02-1', '2026/02/01', '20260201', ' 2026-02-01', '2026-02-01 ', '2026-02-01T00:00:00Z', '2026-02-01T10:00', 'Feb 1 2026', '2026-02-01\n', '\n2026-02-01', '+2026-02-01', '-2026-02-01', '2026-02-01x', '10000-01-01', '999-12-31', '24-02-29', '２０２６-02-01'];
const NO_CADENAS = [undefined, null, 0, 1, 20260201, NaN, true, false, {}, [], ['2026-02-01'], new Date(0), 5n, new String('2026-02-01')];

describe('esFechaCalendarioISO (F-72, F-78, DC-96)', () => {
    test('acepta fechas reales de 1000 a 9999, con bisiestos gregorianos', () => {
        for (const fecha of ['1000-01-01', '1000-02-28', '1200-02-29', '1900-03-01', '2000-02-29', '2024-02-29', '2026-02-28', '2026-12-31', '9999-12-31']) {
            assert.equal(esFechaCalendarioISO(fecha), true, fecha);
        }
    });

    test('rechaza años fuera de 1000-9999, fechas inexistentes y fechas cero', () => {
        for (const fecha of ['0000-00-00', '0000-01-01', '0001-01-01', '0099-12-31', '0100-01-01', '0400-02-29', '0999-12-31', '1000-02-29', '1900-02-29', '2100-02-29', '2026-02-29', '2026-02-30', '2026-02-31', '2026-04-31', '2026-06-31', '2026-00-10', '2026-02-00', '2026-13-01']) {
            assert.equal(esFechaCalendarioISO(fecha), false, fecha);
        }
    });

    test('rechaza formatos no exactos y valores que no son texto', () => {
        for (const valor of [...FECHAS_MAL_FORMADAS, ...NO_CADENAS]) assert.equal(esFechaCalendarioISO(valor), false, String(valor));
    });
});

describe('diferencial de fechas frente a las copias anteriores', () => {
    test('años 0000-9999, meses 00-13 y días 00-32: solo cambian las fechas anteriores a 1000', () => {
        let ahorros = 0;
        let anticipos = 0;
        const inesperadas = [];
        for (let anio = 0; anio <= 9999; anio += 1) {
            for (const fecha of fechasDelAnio(anio)) {
                const nueva = esFechaCalendarioISO(fecha);
                const anteriorAhorros = fechaAhorrosAnterior(fecha);
                const anteriorAnticipos = fechaAnticiposAnterior(fecha);
                if (nueva !== anteriorAhorros) {
                    ahorros += 1;
                    if (nueva || anio < 100 || anio > 999) inesperadas.push('ahorros ' + fecha);
                }
                if (nueva !== anteriorAnticipos) {
                    anticipos += 1;
                    if (nueva || anio > 999) inesperadas.push('anticipos ' + fecha);
                }
            }
        }
        assert.deepEqual(inesperadas.slice(0, 10), []);
        assert.equal(ahorros, 328718, 'fechas 0100-0999 que Ahorros aceptaba');
        assert.equal(anticipos, 365242, 'fechas 0000-0999 que Anticipos aceptaba');
    });

    test('entradas mal formadas y no cadena: sin diferencias', () => {
        for (const valor of [...FECHAS_MAL_FORMADAS, ...NO_CADENAS]) {
            assert.equal(esFechaCalendarioISO(valor), fechaAhorrosAnterior(valor), String(valor));
            assert.equal(esFechaCalendarioISO(valor), fechaAnticiposAnterior(valor), String(valor));
        }
    });

    test('Ahorros conserva código y mensaje: el rechazo por año usa el de fecha no válida', () => {
        const OBJETIVO = 'ErrorDeNegocio|400|null|La fecha objetivo debe ser una fecha válida (YYYY-MM-DD).';
        const MOVIMIENTO = 'ErrorDeNegocio|400|null|La fecha del movimiento debe ser una fecha válida (YYYY-MM-DD).';
        const objetivo = (fecha) => resultado(() => validarAhorro({ concepto: 'x', fecha_objetivo: fecha }));
        const movimiento = (fecha) => resultado(() => validarMovimientoAhorro({ importe: 1, fecha, tipo: 'regular' }));
        for (const anio of [0, 99, 100, 400, 999, 1000, 1900, 2000, 2024, 2026, 9999]) {
            for (const fecha of fechasDelAnio(anio)) {
                const valida = anio >= 1000 && fechaAhorrosAnterior(fecha);
                assert.equal(objetivo(fecha), valida ? 'acepta' : OBJETIVO, fecha);
                assert.equal(movimiento(fecha), valida ? 'acepta' : MOVIMIENTO, fecha);
            }
        }
        for (const valor of [...FECHAS_MAL_FORMADAS, ...NO_CADENAS]) {
            assert.equal(objetivo(valor), valor === undefined || valor === null ? 'acepta' : OBJETIVO, String(valor));
            assert.equal(movimiento(valor), valor ? MOVIMIENTO : 'ErrorDeNegocio|400|null|Faltan campos obligatorios: fecha y tipo', String(valor));
        }
    });
});

const NUMEROS = [0, 0.001, 0.005, 0.01, 0.5, 5, 12.345, 1e3, 1e-7, 1e21, 99999999.98, 99999999.99, 99999999.991, 100000000, 9999999999.98, 9999999999.99, 9999999999.995, 10000000000, Number.MAX_VALUE, Number.MIN_VALUE, Infinity];
const TEXTOS = ['', '0', '00', '007', '0.00', '0.001', '.5', '5.', '.', '5', '12.345', '1.2.3', '1,5', '1 000', '1_000', '1e3', '1E-3', '0x10', 'abc', 'NaN', 'Infinity', '99999999.98', '99999999.99', '99999999.991', '100000000.00', '100000000', '9999999999.98', '9999999999.99', '9999999999.991', '10000000000.00', '10000000000', '9'.repeat(400), '５'];
const ESPACIOS = ['', ' ', '\t', '\n', '\r', '\v', '\f', '\u00A0', '\u2003', '\u2028', '\uFEFF'];
const CORPUS_DECIMAL = [
    ...NUMEROS.flatMap((n) => [n, -n]),
    NaN,
    ...['', '+', '-', '--', '+-', '- '].flatMap((signo) => TEXTOS.flatMap((texto) => ESPACIOS.flatMap((antes) => ESPACIOS.map((despues) => antes + signo + texto + despues)))),
    undefined, null, true, false, {}, [], [5], ['5'], 5n, Symbol('5'), new Number(5), new String('5'), new Date(0), () => 5
];

describe('validarDecimal (O-40)', () => {
    const TEXTOS_DE_ERROR = { mensajeInvalido: 'formato', mensajeRango: 'rango', mensajeSigno: 'signo' };
    const error = (mensaje) => 'ErrorDeNegocio|400|null|' + mensaje;
    const probar = (valor, opciones) => resultado(() => validarDecimal(valor, { maximo: 100, ...TEXTOS_DE_ERROR, ...opciones }));

    test('ausencia: opcional por defecto y rechazada con el mensaje de formato si es obligatorio', () => {
        for (const valor of [undefined, null]) {
            assert.equal(probar(valor), 'acepta');
            assert.equal(probar(valor, { obligatorio: true }), error('formato'));
        }
    });

    test('signo: libre, noNegativo (>= 0) y positivo (> 0)', () => {
        for (const [signo, negativo, cero] of [['libre', 'acepta', 'acepta'], ['noNegativo', error('signo'), 'acepta'], ['positivo', error('signo'), error('signo')]]) {
            for (const valor of [-0.01, '-0.01', -100, '-0.001']) assert.equal(probar(valor, { signo }), negativo, signo + ' ' + valor);
            for (const valor of [0, -0, '0', '-0', '-0.00']) assert.equal(probar(valor, { signo }), cero, signo + ' ' + valor);
            for (const valor of [0.001, '0.01', 100]) assert.equal(probar(valor, { signo }), 'acepta', signo + ' ' + valor);
        }
        assert.equal(probar(-1), 'acepta', 'libre por defecto');
    });

    test('orden: formato, finitud y rango preceden al signo; el máximo es inclusivo', () => {
        for (const signo of ['noNegativo', 'positivo']) {
            assert.equal(probar('-abc', { signo }), error('formato'));
            assert.equal(probar(-Infinity, { signo }), error('formato'));
            assert.equal(probar('-100.01', { signo }), error('rango'));
        }
        assert.equal(probar(100), 'acepta');
        assert.equal(probar(-100), 'acepta');
        assert.equal(probar(100.01), error('rango'));
    });
});

describe('validarDecimal: mensajeDecimales rechaza más de dos decimales (F-76, DC-97)', () => {
    const opciones = { maximo: 99999999.99, signo: 'positivo', mensajeInvalido: 'formato', mensajeRango: 'rango', mensajeSigno: 'signo' };
    const conRegla = (valor) => resultado(() => validarDecimal(valor, { ...opciones, mensajeDecimales: 'decimales' }));
    const DECIMALES = 'ErrorDeNegocio|400|null|decimales';

    test('sin la opción se siguen aceptando; con ella se rechazan después de formato, rango y signo', () => {
        for (const valor of [0.001, '0.001', 12.345, '12.345', 0.1 + 0.2, 1e-7, 99999998.999]) {
            assert.equal(resultado(() => validarDecimal(valor, opciones)), 'acepta', String(valor));
            assert.equal(conRegla(valor), DECIMALES, String(valor));
        }
        for (const valor of ['12.340', '12.34', '12.3', '12', 12.34, ' 5.10 ', '.5']) assert.equal(conRegla(valor), 'acepta', valor);
        assert.equal(conRegla('1,234'), 'ErrorDeNegocio|400|null|formato');
        assert.equal(conRegla(99999999.991), 'ErrorDeNegocio|400|null|rango');
        assert.equal(conRegla(-0.001), 'ErrorDeNegocio|400|null|signo');
    });

    test('ningún importe de dos decimales se rechaza: céntimos de 0,01 a 50 000,00 y de 99 999 000,00 a 99 999 999,99', () => {
        // Sin envolver cada llamada: un solo rechazo lanza y hace fallar la prueba con su mensaje
        const conDecimales = { ...opciones, mensajeDecimales: 'decimales' };
        let probados = 0;
        const probar = (centimos) => {
            const resto = centimos % 100;
            validarDecimal(centimos / 100, conDecimales);
            validarDecimal((centimos - resto) / 100 + (resto < 10 ? '.0' : '.') + resto, conDecimales);
            probados += 1;
        };
        for (let c = 1; c <= 5000000; c += 1) probar(c);
        for (let c = 9999900000; c <= 9999999999; c += 1) probar(c);
        for (let c = 5000001; c < 9999900000; c += 99991) probar(c);
        assert.ok(probados > 5100000, String(probados));
    });

    test('toda milésima se rechaza en los dos extremos del rango', () => {
        const limite = Error.stackTraceLimit;
        Error.stackTraceLimit = 0; // 360 000 errores: sin pila tardan una fracción
        try {
            const fallos = [];
            for (const base of [0, 99999000]) for (let m = 1; m < 100000; m += 1) {
                if (m % 10 === 0) continue;
                const texto = (base + m / 1000).toFixed(3);
                for (const valor of [texto, Number(texto)]) if (conRegla(valor) !== DECIMALES) fallos.push(valor);
            }
            assert.deepEqual(fallos.slice(0, 5), []);
        } finally {
            Error.stackTraceLimit = limite;
        }
    });
});

/** Más de dos decimales significativos, contados sobre el texto: no usa la fórmula de `validarDecimal`. */
const tieneMasDeDosDecimales = (valor) => /\.\d\d\d*[1-9]|e-/.test(String(valor));

/** Espacio que `trim()` quita y que no es uno de los cuatro admitidos: no usa el patrón de `validarDecimal`. */
const tieneEspacioNoAdmitido = (valor) => typeof valor === 'string' && /[^\S \t\n\r]/.test(valor);

// Diferencias declaradas frente a las copias anteriores a O-40; todo lo demás conserva resultado, código y mensaje:
// - F-83 (DC-97): lo que aceptaban con más de dos decimales es ahora un 400 con el mensaje de la pantalla.
// - F-84 (DC-97): cualquier texto con un espacio distinto de los cuatro ASCII admitidos da el 400 de formato, también
//   si antes fallaba por rango o signo. Por HTTP, los no ASCII daban 500; \v y \f, 201.
describe('diferencial de decimales con las opciones de cada consumidor (diferencias declaradas: F-83 y F-84)', () => {
    const FORMATO_F84 = {
        ahorrado: 'El importe ahorrado no es válido',
        importe_periodico: 'El ahorro sugerido no es válido.',
        'importe del movimiento': 'El importe del movimiento no es válido',
        saldo_actual: 'El saldo actual no es válido'
    };
    const RECHAZO_F83 = 'ErrorDeNegocio|400|null|El importe admite como máximo 2 decimales.';
    const NUMEROS_F83 = ['0.001', '0.005', '12.345', '1e-7', '5e-324'];
    const conSignos = (valores, signos) => signos.flatMap((s) => valores.map((v) => s + v));
    const CAMBIAN = {
        ahorrado: conSignos([...NUMEROS_F83, '+0.001', '+12.345'], ['']).concat(conSignos(NUMEROS_F83, ['-'])),
        importe_periodico: [...NUMEROS_F83, '+0.001', '+12.345'],
        saldo_actual: [...NUMEROS_F83, '99999999.991', '+0.001', '+12.345', '+99999999.991', ...conSignos([...NUMEROS_F83, '99999999.991'], ['-'])]
    };
    CAMBIAN['importe del movimiento'] = CAMBIAN.ahorrado;
    const consumidores = [
        ['ahorrado',
            (v) => validarAhorro({ concepto: 'x', ahorrado: v }),
            (v) => validarDecimal10_2(v, { obligatorio: false, mensajeInvalido: 'El importe ahorrado no es válido', mensajeRango: 'El importe ahorrado supera el límite permitido.' })],
        ['importe_periodico',
            (v) => validarAhorro({ concepto: 'x', importe_periodico: v }),
            (v) => validarDecimal10_2(v, { obligatorio: false, mensajeInvalido: 'El ahorro sugerido no es válido.', mensajeRango: 'El ahorro sugerido supera el límite permitido.', permitirNegativo: false, mensajeNegativo: 'El ahorro sugerido no puede ser negativo.' })],
        ['importe del movimiento',
            (v) => validarMovimientoAhorro({ importe: v, fecha: '2026-01-01', tipo: 'regular' }),
            (v) => validarDecimal10_2(v, { obligatorio: true, mensajeInvalido: 'El importe del movimiento no es válido', mensajeRango: 'El importe del movimiento supera el límite permitido.' })],
        ['saldo_actual',
            (v) => validarCuenta({ nombre: 'x', tipo: 'corriente', saldo_actual: v }),
            (v) => validarSaldoActual(v)]
    ];
    for (const [nombre, actual, anterior] of consumidores) {
        test(`${nombre}: solo cambian los decimales (F-83) y los espacios (F-84); el resto, mismo resultado, código y mensaje`, () => {
            const vistos = new Set();
            const cambian = new Set();
            const espacios = new Set();
            for (const valor of CORPUS_DECIMAL) {
                const previo = resultado(() => anterior(valor));
                const porEspacio = tieneEspacioNoAdmitido(valor);
                const cambia = !porEspacio && previo === 'acepta' && tieneMasDeDosDecimales(valor);
                const esperado = porEspacio ? 'ErrorDeNegocio|400|null|' + FORMATO_F84[nombre] : cambia ? RECHAZO_F83 : previo;
                if (porEspacio && previo === 'acepta') for (const c of valor.match(/[^\S \t\n\r]/g)) espacios.add(c);
                if (cambia) cambian.add(String(valor).trim());
                vistos.add(previo);
                assert.equal(resultado(() => actual(valor)), esperado, `${typeof valor} ${JSON.stringify(String(valor))}`);
            }
            assert.equal(vistos.size, nombre === 'importe_periodico' ? 4 : 3, 'el corpus alcanza todos los resultados');
            assert.deepEqual([...cambian].sort(), [...CAMBIAN[nombre]].sort(), 'F-83: lista exacta de valores que cambian');
            assert.deepEqual([...espacios].sort(), ['\v', '\f', '\u00A0', '\u2003', '\u2028', '\uFEFF'].sort(), 'F-84: lista exacta de espacios que se aceptaban');
        });
    }

    test('el mensaje es el de la pantalla (DC-93)', () => {
        assert.equal(RECHAZO_F83, 'ErrorDeNegocio|400|null|' + MENSAJE_MAS_DE_DOS_DECIMALES);
    });
});

// Copia literal de `validarImporte` y `validarDecimal` tal como quedaron en F-76 (commit 3a96a42): no la actualices.
function importeAnticiposAnterior(valor, nombre, mensaje, { signo = 'noNegativo', obligatorio = true } = {}) {
    const fallo = (texto) => { throw new ErrorDeNegocio(texto, 400); };
    if (typeof valor === 'string' && /[^\t\n\r -~]/.test(valor)) fallo(mensaje);
    if (valor === undefined || valor === null) {
        if (obligatorio) fallo(mensaje);
        return;
    }
    let numero;
    if (typeof valor === 'number') {
        numero = valor;
    } else if (typeof valor === 'string') {
        const texto = valor.trim();
        if (!PATRON_DECIMAL.test(texto)) fallo(mensaje);
        numero = Number(texto);
    } else {
        fallo(mensaje);
    }
    if (!Number.isFinite(numero)) fallo(mensaje);
    if (Math.abs(numero) > 99999999.99) fallo(nombre + ' supera el límite permitido.');
    if ((signo === 'noNegativo' && numero < 0) || (signo === 'positivo' && numero <= 0)) fallo(mensaje);
    if (Math.round(numero * 100) / 100 !== numero) fallo(nombre + ' admite como máximo 2 decimales.');
}

describe('F-83: Anticipos y Pagos no cambian', () => {
    const anticipo = (extra) => validarAnticipo({ concepto: 'x', importe_original: 1, fecha_inicio: '2026-01-01', cuenta_origen_id: 1, ...extra });
    const pago = { importe: 1, fecha: '2026-01-01', tipo: 'regular', cuenta_destino_id: 1 };
    for (const [nombre, actual, anterior] of [
        ['importe_original', (v) => anticipo({ importe_original: v }), (v) => importeAnticiposAnterior(v, 'El importe del anticipo', 'El importe del anticipo debe ser un número mayor o igual que 0')],
        ['pago_sugerido', (v) => anticipo({ pago_sugerido: v }), (v) => importeAnticiposAnterior(v, 'El pago sugerido', 'El pago sugerido debe ser un número mayor o igual que 0', { obligatorio: false })],
        ['importe del pago', (v) => validarPago({ ...pago, importe: v }), (v) => importeAnticiposAnterior(v, 'El importe del pago', 'El importe del pago debe ser un número mayor que 0', { signo: 'positivo' })],
        ['importe de la sustitución', (v) => validarSustitucionPago({ ...pago, importe: v }), (v) => importeAnticiposAnterior(v, 'El importe del pago nuevo', 'El importe del pago nuevo debe ser un número mayor que 0', { signo: 'positivo' })]
    ]) {
        test(nombre + ': 0 diferencias en todo el corpus', () => {
            for (const valor of CORPUS_DECIMAL) assert.equal(resultado(() => actual(valor)), resultado(() => anterior(valor)), typeof valor + ' ' + JSON.stringify(String(valor)));
        });
    }
});

describe('F-83: decimales de Ahorros y Cuentas en todo el rango', () => {
    const cuenta = { nombre: 'x', tipo: 'corriente', saldo_actual: 0 };
    const ahorro = { concepto: 'x', ahorrado: 0, importe_periodico: 0 };
    const movimiento = { importe: 0, fecha: '2026-01-01', tipo: 'regular' };
    const ponerCuenta = (v) => { cuenta.saldo_actual = v; validarCuenta(cuenta); };
    const ponerAhorro = (v, positivo) => {
        ahorro.ahorrado = v;
        ahorro.importe_periodico = positivo;
        validarAhorro(ahorro);
        movimiento.importe = v;
        validarMovimientoAhorro(movimiento);
    };
    const texto = (c) => Math.floor(c / 100) + '.' + String(c % 100).padStart(2, '0');

    // Un rechazo lanza y hace fallar la prueba con su mensaje: no hace falta envolver cada llamada
    test('ningún importe de dos decimales se rechaza: hasta 50 000 €, los últimos 1 000 € de cada máximo y una muestra intermedia', () => {
        for (let c = 0; c <= 5000000; c += 1) {
            const n = c / 100;
            ponerAhorro(c % 2 ? -n : n, n);
            ponerCuenta(c % 2 ? n : -n);
        }
        for (let i = 0; i < 100000; i += 1) {
            const a = 9999999999 - i;
            const c = 999999999999 - i;
            for (const signo of [1, -1]) {
                ponerAhorro((signo * a) / 100, a / 100);
                ponerCuenta((signo * c) / 100);
            }
            ponerAhorro('-' + texto(a), texto(a));
            ponerCuenta('-' + texto(c));
            ponerCuenta(texto(c));
        }
        for (let c = 5000001; c < 9999900000; c += 99991) ponerAhorro(-c / 100, texto(c));
        for (let c = 5000001; c < 999999900000; c += 9999991) ponerCuenta(texto(c));
    });

    test('toda milésima se rechaza en los dos extremos de cada rango', () => {
        const limite = Error.stackTraceLimit;
        Error.stackTraceLimit = 0;
        try {
            const aceptadas = [];
            const probar = (validar, v) => { try { validar(v); aceptadas.push(v); } catch (e) { if (e.message !== MENSAJE_MAS_DE_DOS_DECIMALES) aceptadas.push(e.message); } };
            const mov = (v) => validarMovimientoAhorro({ ...movimiento, importe: v });
            for (const [validar, bases] of [[mov, [0, 99999989]], [ponerCuenta, [0, 9999999989]]]) for (const base of bases) for (let m = 1; m < 10000; m += 1) {
                if (m % 10 === 0) continue;
                const t = (base + m / 1000).toFixed(3);
                for (const v of [t, Number(t), '-' + t]) probar(validar, v);
            }
            assert.deepEqual(aceptadas.slice(0, 5), []);
        } finally {
            Error.stackTraceLimit = limite;
        }
    });

    test('casos sueltos: residuos de coma flotante, exponentes y ceros finales', () => {
        const mensaje = 'ErrorDeNegocio|400|null|' + MENSAJE_MAS_DE_DOS_DECIMALES;
        for (const v of [0.1 + 0.2, '0.30000000000000004', 1e-7, '0.0000001']) {
            assert.equal(resultado(() => ponerCuenta(v)), mensaje, String(v));
            assert.equal(resultado(() => ponerAhorro(v, 0)), mensaje, String(v));
            assert.equal(resultado(() => ponerAhorro(0, v)), mensaje, String(v));
        }
        for (const v of ['12.340', '12.3400', 12.34, ' 5.10 ']) {
            ponerCuenta(v);
            ponerAhorro(v, v);
        }
        // Límite conocido (DC-97): cerca del máximo, JavaScript no distingue un exceso tan pequeño; se guarda el mismo importe
        assert.equal(Number('9999999999.9800001'), 9999999999.98);
        assert.equal(resultado(() => ponerCuenta('9999999999.9800001')), 'acepta');
        assert.equal(resultado(() => ponerCuenta('9999999999.980001')), mensaje);
    });
});

describe('F-84: espacios alrededor de un importe', () => {
    const ADMITIDOS = [' ', '\t', '\n', '\r'];
    const acepta = (valor) => resultado(() => validarDecimal(valor, { maximo: 100000, mensajeInvalido: 'formato', mensajeRango: 'rango' }));

    test('los 65 536 códigos UTF-16 delante, detrás y en medio: solo se admiten cuatro espacios ASCII y solo por fuera', () => {
        const limite = Error.stackTraceLimit;
        Error.stackTraceLimit = 0;
        try {
            const vistos = { delante: [], detras: [], medio: [] };
            for (let c = 0; c <= 0xffff; c += 1) {
                const s = String.fromCharCode(c);
                for (const [lugar, valor] of [['delante', s + '5.25'], ['detras', '5.25' + s], ['medio', '5' + s + '25']]) {
                    const r = acepta(valor);
                    if (r === 'acepta') vistos[lugar].push(s);
                    else assert.equal(r, 'ErrorDeNegocio|400|null|formato', lugar + ' U+' + c.toString(16));
                }
            }
            const cifras = [...'0123456789'];
            assert.deepEqual(vistos.delante.sort(), [...ADMITIDOS, '+', '-', ...cifras].sort());
            assert.deepEqual(vistos.detras.sort(), [...ADMITIDOS, ...cifras].sort());
            assert.deepEqual(vistos.medio.sort(), ['.', ...cifras].sort());
        } finally {
            Error.stackTraceLimit = limite;
        }
    });

    test('se admiten varios espacios seguidos por fuera, no un texto solo de espacios ni tras el signo', () => {
        assert.equal(acepta(' \t\r\n5.25\n '), 'acepta');
        for (const valor of ['', ' ', '\t\n', '- 5', '5 .25', '\u00a0', ' \u00a05']) assert.equal(acepta(valor), 'ErrorDeNegocio|400|null|formato', JSON.stringify(valor));
    });
});
