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
            ['25,5', 25.5],
            ['-25', -25],
            ['1.000', 1000],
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

    test('interpretarImporte rechaza formatos mixtos y cadenas no numéricas', () => {
        for (const entrada of ['1,234.56', '1.23.45', '1,2,3', '1.2345', '1.000.', ',', '.', '-', '€', '  €  ', 'abc', '+25', '25..5', '12-3', NaN, Infinity]) {
            const res = interpretarImporte(entrada);
            assert.equal(res.ok, false, `debe rechazar ${String(entrada)}`);
            assert.equal(res.codigo, 'formato', `código para ${String(entrada)}`);
            assert.equal(res.mensaje, MENSAJE_FORMATO_IMPORTE);
        }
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
