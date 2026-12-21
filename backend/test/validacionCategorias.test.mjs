// F-41 y F-55: límites de nombre y descripción de categorías sin base de datos.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
    LONGITUD_MAXIMA_DESCRIPCION_CATEGORIA,
    LONGITUD_MAXIMA_NOMBRE_CATEGORIA,
    normalizarNombreCategoria,
    validarCategoria
} from '../src/utils/validacionCategorias.mjs';

function rechaza(datos, mensaje) {
    assert.throws(() => validarCategoria(datos), (error) => {
        assert.equal(error.name, 'ErrorDeNegocio');
        assert.equal(error.status, 400);
        assert.equal(error.message, mensaje);
        return true;
    });
}

describe('F-41: descripción de categorías', () => {
    test('acepta 255 caracteres y rechaza 256', () => {
        assert.equal(LONGITUD_MAXIMA_DESCRIPCION_CATEGORIA, 255);
        assert.doesNotThrow(() => validarCategoria({ nombre: 'General', descripcion: 'x'.repeat(255) }));
        rechaza(
            { nombre: 'General', descripcion: 'x'.repeat(256) },
            'La descripción de la categoría no puede superar los 255 caracteres.'
        );
    });

    test('acepta descripción nula o ausente', () => {
        assert.doesNotThrow(() => validarCategoria({ nombre: 'General', descripcion: null }));
        assert.doesNotThrow(() => validarCategoria({ nombre: 'General' }));
    });

    test('rechaza nombre vacío y descripción que no es texto', () => {
        rechaza({ nombre: '   ', descripcion: null }, 'El nombre de la categoría es obligatorio.');
        rechaza({ nombre: 'General', descripcion: 12 }, 'La descripción de la categoría debe ser texto.');
    });

    test('rechaza ausencia de argumentos, nombre nulo/vacío y nombre no texto', () => {
        assert.throws(() => validarCategoria(), (error) => {
            assert.equal(error.name, 'ErrorDeNegocio');
            assert.equal(error.status, 400);
            assert.equal(error.message, 'El nombre de la categoría es obligatorio.');
            return true;
        });
        for (const entrada of [{}, { nombre: undefined }, { nombre: null }, { nombre: '' }]) {
            rechaza(entrada, 'El nombre de la categoría es obligatorio.');
        }
        for (const entrada of [{ nombre: 123 }, { nombre: {} }]) {
            rechaza(entrada, 'El nombre de la categoría debe ser texto.');
        }
    });
});

describe('F-55: nombre de categorías', () => {
    test('acepta 30 caracteres y rechaza 31', () => {
        assert.equal(LONGITUD_MAXIMA_NOMBRE_CATEGORIA, 30);
        assert.doesNotThrow(() => validarCategoria({ nombre: 'x'.repeat(30) }));
        rechaza({ nombre: 'x'.repeat(31) }, 'El nombre de la categoría no puede superar los 30 caracteres.');
    });

    test('mide el nombre ya recortado, porque así se guarda', () => {
        assert.doesNotThrow(() => validarCategoria({ nombre: '  ' + 'x'.repeat(30) + '  ' }));
        rechaza({ nombre: '  ' + 'x'.repeat(31) + '  ' }, 'El nombre de la categoría no puede superar los 30 caracteres.');
    });

    test('normalizarNombreCategoria y validarCategoria miden puntos de código sobre el valor normalizado (F-69)', () => {
        assert.equal(normalizarNombreCategoria('  Café  '), 'café');
        assert.equal(normalizarNombreCategoria(null), null);

        assert.doesNotThrow(() => validarCategoria({ nombre: 'İ'.repeat(15) }));
        assert.doesNotThrow(() => validarCategoria({ nombre: '  ' + 'İ'.repeat(15) + '  ' }));
        rechaza({ nombre: 'İ'.repeat(16) }, 'El nombre de la categoría no puede superar los 30 caracteres.');

        assert.doesNotThrow(() => validarCategoria({ nombre: '😀'.repeat(30), descripcion: '😀'.repeat(255) }));
        rechaza({ nombre: '😀'.repeat(31) }, 'El nombre de la categoría no puede superar los 30 caracteres.');
        rechaza({ nombre: 'ok', descripcion: '😀'.repeat(256) }, 'La descripción de la categoría no puede superar los 255 caracteres.');

        assert.doesNotThrow(() => validarCategoria({ nombre: '👨‍👩‍👧‍👦'.repeat(4), descripcion: '👨‍👩‍👧‍👦'.repeat(36) }));
        rechaza({ nombre: '👨‍👩‍👧‍👦'.repeat(5) }, 'El nombre de la categoría no puede superar los 30 caracteres.');
        assert.doesNotThrow(() => validarCategoria({ nombre: 'e\u0301'.repeat(15) }));
        rechaza({ nombre: 'e\u0301'.repeat(16) }, 'El nombre de la categoría no puede superar los 30 caracteres.');
        rechaza({ nombre: '\u00A0\u00A0' }, 'El nombre de la categoría es obligatorio.');
        assert.doesNotThrow(() => validarCategoria({ nombre: '\u00A0' + 'a'.repeat(30) + '\u00A0' }));
    });

    test('rechaza sustitutos sueltos (textos mal formados) en nombre y descripción (DC-91)', () => {
        for (const malo of ['\ud83d', '\udc00', 'a\ud83db', '\udc00\ud83d']) {
            rechaza({ nombre: malo }, 'El nombre de la categoría contiene caracteres no válidos.');
            rechaza({ nombre: 'ok', descripcion: malo }, 'La descripción de la categoría contiene caracteres no válidos.');
        }
    });

    test('prueba diferencial (C8): diferencias exactas entre validación previa UTF-16 y F-69 sobre corpus C4', () => {
        const validarPrevia = ({ nombre, descripcion } = {}) => {
            if (nombre === undefined || nombre === null || (typeof nombre === 'string' && nombre.trim() === '')) return '400:obligatorio';
            if (typeof nombre !== 'string') return '400:tipo_nombre';
            if (nombre.trim().length > 30) return '400:largo_nombre';
            if (descripcion !== undefined && descripcion !== null) {
                if (typeof descripcion !== 'string') return '400:tipo_desc';
                if (descripcion.length > 255) return '400:largo_desc';
            }
            return 'ok';
        };
        const resultadoNuevo = (datos) => {
            try {
                validarCategoria(datos);
                return 'ok';
            } catch (e) {
                return `${e.status}:${e.message}`;
            }
        };

        const casos = [
            { id: 'ascii_30', datos: { nombre: 'a'.repeat(30), descripcion: 'd'.repeat(255) } },
            { id: 'ascii_31', datos: { nombre: 'a'.repeat(31) } },
            { id: 'espacios_vacios', datos: { nombre: '   ' } },
            { id: 'nbsp_vacio', datos: { nombre: '\u00A0\u00A0' } },
            { id: 'nbsp_30', datos: { nombre: '\u00A0' + 'a'.repeat(30) + '\u00A0' } },
            { id: 'u0130_15', datos: { nombre: 'İ'.repeat(15) } },
            { id: 'u0130_16', datos: { nombre: 'İ'.repeat(16) } },
            { id: 'emoji_16', datos: { nombre: '😀'.repeat(16) } },
            { id: 'emoji_30', datos: { nombre: '😀'.repeat(30) } },
            { id: 'emoji_31', datos: { nombre: '😀'.repeat(31) } },
            { id: 'zwj_4', datos: { nombre: '👨‍👩‍👧‍👦'.repeat(4) } },
            { id: 'zwj_5', datos: { nombre: '👨‍👩‍👧‍👦'.repeat(5) } },
            { id: 'comb_15', datos: { nombre: 'e\u0301'.repeat(15) } },
            { id: 'comb_16', datos: { nombre: 'e\u0301'.repeat(16) } },
            { id: 'u0000', datos: { nombre: 'a\u0000b' } },
            { id: 'ufffd_30', datos: { nombre: '\uFFFD'.repeat(30) } },
            { id: 'desc_emoji_128', datos: { nombre: 'ok', descripcion: '😀'.repeat(128) } },
            { id: 'desc_emoji_255', datos: { nombre: 'ok', descripcion: '😀'.repeat(255) } },
            { id: 'desc_emoji_256', datos: { nombre: 'ok', descripcion: '😀'.repeat(256) } },
            { id: 'malformado_nombre', datos: { nombre: '\ud83d' } },
            { id: 'malformado_desc', datos: { nombre: 'ok', descripcion: 'a\ud83db' } }
        ];

        const diferencias = [];
        for (const c of casos) {
            const antes = validarPrevia(c.datos);
            const despues = resultadoNuevo(c.datos);
            const okAntes = antes === 'ok';
            const okDespues = despues === 'ok';
            if (okAntes !== okDespues) {
                diferencias.push(`${c.id}:${okAntes ? 'acepta' : 'rechaza'}->${okDespues ? 'acepta' : 'rechaza'}`);
            }
        }

        assert.deepEqual(diferencias, [
            'u0130_16:acepta->rechaza',
            'emoji_16:rechaza->acepta',
            'emoji_30:rechaza->acepta',
            'zwj_4:rechaza->acepta',
            'desc_emoji_128:rechaza->acepta',
            'desc_emoji_255:rechaza->acepta',
            'malformado_nombre:acepta->rechaza',
            'malformado_desc:acepta->rechaza'
        ]);
    });
});
