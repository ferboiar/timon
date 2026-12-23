// DC-93, U-34, U-33, U-35: gramática es-ES, formato y guarda estática contra InputNumber de moneda fuera de ImporteInput.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
    MENSAJE_FORMATO_IMPORTE,
    MENSAJE_MAS_DE_DOS_DECIMALES,
    MENSAJE_PUNTO_DECIMAL,
    formatearImporte,
    formatearImporteEditable,
    interpretarImporte,
    validarImporte
} from '../../src/utils/importeFormato.js';

const RAIZ_REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function listarVueRecursivo(dir) {
    const salidas = [];
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
        const ruta = path.join(dir, entrada.name);
        if (entrada.isDirectory()) {
            salidas.push(...listarVueRecursivo(ruta));
        } else if (entrada.isFile() && entrada.name.endsWith('.vue')) {
            salidas.push(ruta);
        }
    }
    return salidas;
}

describe('DC-93 / U-34: gramática es-ES de entrada de importes (D6)', () => {
    test('interpretarImporte acepta vacíos, enteros, miles exactos, coma decimal, 25., 25, y ,5', () => {
        const validos = [
            [null, null],
            [undefined, null],
            ['', null],
            ['   \u00A0  ', null],
            ['0', 0],
            ['-0', 0],
            ['-0,00', 0],
            ['25', 25],
            ['25,', 25],
            ['25.', 25],
            [',5', 0.5],
            [',50', 0.5],
            ['-,5', -0.5],
            ['0,5', 0.5],
            ['0,50', 0.5],
            ['25,5', 25.5],
            ['-25', -25],
            ['1.000', 1000],
            ['1.000,50', 1000.5],
            ['12.345', 12345],
            ['1.234,', 1234],
            ['1.234,56', 1234.56],
            ['1.234,56 €', 1234.56],
            ['1.234,56\u00A0€', 1234.56],
            ['9999999999,99', 9999999999.99],
            ['-9.999.999.999,99 €', -9999999999.99],
            [25.5, 25.5],
            [-0, 0]
        ];

        for (const [entrada, esperado] of validos) {
            const res = interpretarImporte(entrada);
            assert.equal(res.ok, true, `debe aceptar ${JSON.stringify(entrada)}: ${res.mensaje || ''}`);
            assert.equal(res.valor, esperado, `valor esperado para ${JSON.stringify(entrada)}`);
        }
    });

    test('interpretarImporte rechaza punto decimal (.5, 25.5, 25.50, 1.0) con código específico', () => {
        for (const entrada of ['.5', '25.5', '25.50', '1.0', '-25.5']) {
            const res = interpretarImporte(entrada);
            assert.equal(res.ok, false, `debe rechazar ${entrada}`);
            assert.equal(res.codigo, 'punto_decimal', `código para ${entrada}`);
            assert.equal(res.mensaje, MENSAJE_PUNTO_DECIMAL);
        }
    });

    test('interpretarImporte rechaza más de 2 decimales sin recortar en silencio', () => {
        for (const entrada of ['25,555', ',555', '1.234,567']) {
            const res = interpretarImporte(entrada);
            assert.equal(res.ok, false, `debe rechazar ${entrada}`);
            assert.equal(res.codigo, 'mas_de_dos_decimales', `código para ${entrada}`);
            assert.equal(res.mensaje, MENSAJE_MAS_DE_DOS_DECIMALES);
        }
    });

    test('interpretarImporte rechaza formatos mixtos, ceros iniciales en miles y cadenas no numéricas', () => {
        for (const entrada of [
            '0.500',
            '0.125',
            '00.500',
            '000.000',
            '01.000',
            '0.000,50',
            '1,234.56',
            '1.23.45',
            '1,2,3',
            '1.2345',
            '1.000.',
            ',',
            '.',
            '-',
            '€',
            '  €  ',
            'abc',
            '+25',
            '25..5',
            '12-3',
            NaN,
            Infinity
        ]) {
            const res = interpretarImporte(entrada);
            assert.equal(res.ok, false, `debe rechazar ${String(entrada)}`);
            assert.equal(res.codigo, 'formato', `código para ${String(entrada)}`);
            assert.equal(res.mensaje, MENSAJE_FORMATO_IMPORTE);
        }
    });

    test('prueba exhaustiva sobre alfabeto pequeño (longitud 0..7) frente a referencia independiente e invariante de miles', () => {
        const esDigito = (c) => c >= '0' && c <= '9';
        const soloDigitos = (s) => s.length > 0 && [...s].every(esDigito);

        // Implementación de referencia independiente (sin las expresiones regulares de importeFormato.js)
        function referenciaInterpretar(raw) {
            let s = raw.trim();
            if (s === '') return { ok: true, valor: null };
            if (s.endsWith('€')) {
                s = s.slice(0, -1).trim();
                if (s === '') return { ok: false };
            }
            let neg = false;
            if (s.startsWith('-')) {
                neg = true;
                s = s.slice(1).trim();
                if (s === '') return { ok: false };
            }
            for (const ch of s) {
                if (!esDigito(ch) && ch !== '.' && ch !== ',') return { ok: false };
            }
            const comas = [...s].filter((c) => c === ',').length;
            if (comas > 1) return { ok: false };

            const partesComa = s.split(',');
            const parteEnt = partesComa[0];
            const parteDec = comas === 1 ? partesComa[1] : null;
            if (parteDec !== null && (parteDec.length > 2 || !([...parteDec].every(esDigito)))) return { ok: false };

            let enteroCanonico;
            if (parteEnt === '') {
                if (parteDec === null || parteDec.length === 0) return { ok: false };
                enteroCanonico = '0';
            } else if (!parteEnt.includes('.')) {
                if (!soloDigitos(parteEnt)) return { ok: false };
                enteroCanonico = parteEnt;
            } else if (parteEnt.endsWith('.') && parteDec === null) {
                const sinPunto = parteEnt.slice(0, -1);
                if (!soloDigitos(sinPunto)) return { ok: false };
                enteroCanonico = sinPunto;
            } else {
                const grupos = parteEnt.split('.');
                if (grupos.length < 2) return { ok: false };
                const primero = grupos[0];
                if (!soloDigitos(primero) || primero.length > 3 || primero.startsWith('0')) return { ok: false };
                for (let i = 1; i < grupos.length; i++) {
                    if (!soloDigitos(grupos[i]) || grupos[i].length !== 3) return { ok: false };
                }
                enteroCanonico = grupos.join('');
            }

            const num = Number(`${neg ? '-' : ''}${enteroCanonico}${parteDec ? `.${parteDec}` : ''}`);
            return { ok: true, valor: num === 0 ? 0 : num };
        }

        const alfabeto = ['0', '1', '5', '.', ',', '-', ' ', '€'];
        const maxLen = 7;
        let total = 0;

        function comprobar(s) {
            total++;
            const real = interpretarImporte(s);
            const ref = referenciaInterpretar(s);
            assert.equal(real.ok, ref.ok, `discrepancia ok en ${JSON.stringify(s)}: real=${JSON.stringify(real)} ref=${JSON.stringify(ref)}`);
            if (real.ok) {
                assert.equal(Object.is(real.valor, ref.valor), true, `discrepancia valor en ${JSON.stringify(s)}: real=${real.valor} ref=${ref.valor}`);
                if (s.includes('.')) {
                    let limpio = s.trim();
                    if (limpio.endsWith('€')) limpio = limpio.slice(0, -1).trim();
                    if (limpio.startsWith('-')) limpio = limpio.slice(1).trim();
                    const ent = limpio.split(',')[0];
                    if (!(ent.endsWith('.') && !limpio.includes(','))) {
                        const grupos = ent.split('.');
                        assert.ok(grupos.length >= 2, `debe tener >=2 grupos: ${s}`);
                        assert.ok(grupos[0].length >= 1 && grupos[0].length <= 3 && !grupos[0].startsWith('0'), `primer grupo inválido en ${JSON.stringify(s)}`);
                        for (let i = 1; i < grupos.length; i++) {
                            assert.equal(grupos[i].length, 3, `grupo ${i} != 3 dígitos en ${JSON.stringify(s)}`);
                        }
                    }
                }
            }
        }

        // Iteración sin recursión profunda para todas las cadenas de longitud 0..7
        comprobar('');
        let actuales = [''];
        for (let len = 1; len <= maxLen; len++) {
            const siguientes = [];
            for (const pref of actuales) {
                for (const ch of alfabeto) {
                    const cand = pref + ch;
                    comprobar(cand);
                    if (len < maxLen) siguientes.push(cand);
                }
            }
            actuales = siguientes;
        }
        assert.equal(total, 2396745);
    });

    test('ida y vuelta entre formatearImporte / formatearImporteEditable e interpretarImporte', () => {
        const valores = [0, 0.01, 0.5, -0.5, 25, -25, 25.5, 1000, 1234.56, 99999999.99, -99999999.99, 9999999999.99, -9999999999.99];
        for (const n of valores) {
            const fmt = formatearImporte(n);
            const edit = formatearImporteEditable(n);
            assert.equal(interpretarImporte(fmt).valor, n, `ida y vuelta formatearImporte(${n}) -> ${fmt}`);
            assert.equal(interpretarImporte(edit).valor, n, `ida y vuelta formatearImporteEditable(${n}) -> ${edit}`);
        }
        assert.match(formatearImporte('2968.37'), /2\.968,37\s*€$/);
        assert.equal(formatearImporteEditable('2968.37'), '2968,37');
        assert.equal(formatearImporte(null), '');
        assert.equal(formatearImporteEditable(null), '');
    });
});

describe('DC-93 / U-33 / U-35: validación de límites sin clamp', () => {
    test('valida límites simétricos de Cuentas (±9.999.999.999,99)', () => {
        const opts = { min: -9999999999.99, max: 9999999999.99, mensajeRango: 'Rango cuentas' };
        assert.equal(validarImporte('9.999.999.999,99', opts).ok, true);
        assert.equal(validarImporte('-9.999.999.999,99', opts).ok, true);
        assert.equal(validarImporte('', opts).ok, true);

        for (const fuera of ['10000000000', '-10000000000', '99999999999,99']) {
            const res = validarImporte(fuera, opts);
            assert.equal(res.ok, false, `debe rechazar ${fuera}`);
            assert.equal(res.codigo, 'rango');
            assert.equal(res.mensaje, 'Rango cuentas');
        }
    });

    test('valida límites de Ahorros (±99.999.999,99 y min=0 en importe_periodico)', () => {
        const optsAho = { min: -99999999.99, max: 99999999.99, mensajeRango: 'Rango ahorros' };
        assert.equal(validarImporte('99999999,99', optsAho).ok, true);
        assert.equal(validarImporte('-99999999,99', optsAho).ok, true);
        assert.equal(validarImporte('100000000', optsAho).codigo, 'rango');
        assert.equal(validarImporte('-100000000', optsAho).codigo, 'rango');

        const optsSug = { min: 0, max: 99999999.99, mensajeMinimo: 'El ahorro sugerido no puede ser negativo.', mensajeRango: 'Rango sugerido' };
        assert.equal(validarImporte('0', optsSug).ok, true);
        const neg = validarImporte('-0,01', optsSug);
        assert.equal(neg.ok, false);
        assert.equal(neg.codigo, 'rango');
        assert.equal(neg.mensaje, 'El ahorro sugerido no puede ser negativo.');
        assert.equal(validarImporte('-25', optsSug).mensaje, 'El ahorro sugerido no puede ser negativo.');
    });
});

describe('DC-93 (O7): guarda estática contra <InputNumber mode="currency">', () => {
    // Páginas de plantilla excluidas (U-08 / U-03)
    const EXCLUSIONES_PLANTILLA = new Set(['src/views/pages/Crud.vue', 'src/views/uikit/TableDoc.vue']);

    test('ninguna vista o componente de producción usa <InputNumber mode="currency">', () => {
        const archivos = [
            ...listarVueRecursivo(path.join(RAIZ_REPO, 'src', 'views')),
            ...listarVueRecursivo(path.join(RAIZ_REPO, 'src', 'components'))
        ];
        const hallados = [];
        for (const rutaAbs of archivos) {
            const rel = path.relative(RAIZ_REPO, rutaAbs).replaceAll(path.sep, '/');
            if (EXCLUSIONES_PLANTILLA.has(rel)) continue;
            const contenido = fs.readFileSync(rutaAbs, 'utf8');
            const etiquetas = contenido.match(/<InputNumber\b[\s\S]*?>/g) || [];
            if (etiquetas.some((tag) => /mode\s*=\s*["']currency["']/.test(tag))) {
                hallados.push(rel);
            }
        }
        assert.deepEqual(hallados, [], `Uso prohibido de <InputNumber mode="currency"> fuera de exclusiones: ${hallados.join(', ')}`);
    });
});
