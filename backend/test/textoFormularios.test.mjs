// U-31 y U-32: textos de los formularios. Sin navegador ni base de datos.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';

import { capitalizar, errorBytes, errorIdentificativo, errorLongitud, longitudCaracteres } from '../../src/utils/texto.js';
import { LONGITUD_MAXIMA_CONCEPTO_AHORRO, LONGITUD_MAXIMA_DESCRIPCION_AHORRO } from '../src/utils/validacionAhorros.mjs';
import { LONGITUD_MAXIMA_CONCEPTO_ANTICIPO, LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO, LONGITUD_MAXIMA_DESCRIPCION_PAGO } from '../src/utils/validacionAnticipos.mjs';
import { LONGITUD_MAXIMA_DESCRIPCION_CATEGORIA, LONGITUD_MAXIMA_NOMBRE_CATEGORIA } from '../src/utils/validacionCategorias.mjs';
import { BYTES_MAXIMOS_DESCRIPCION_CUENTA, LONGITUD_MAXIMA_IBAN_CUENTA, LONGITUD_MAXIMA_NOMBRE_CUENTA } from '../src/utils/validacionCuentas.mjs';
import { BYTES_MAXIMOS_COMENTARIO_CARGO, LONGITUD_MAXIMA_CONCEPTO_RECIBO } from '../src/utils/validacionRecibos.mjs';

const vista = (nombre) => fs.readFileSync(new URL(`../../src/views/pages/${nombre}.vue`, import.meta.url), 'utf8');

describe('capitalizar (U-32)', () => {
    test('pone la inicial en mayúscula y respeta lo que no la tiene', () => {
        for (const [texto, esperado] of [['casa', 'Casa'], ['Casa', 'Casa'], ['ñu', 'Ñu'], ['élite', 'Élite'], ['1 mes', '1 mes'], ['😀 viaje', '😀 viaje'], ['', ''], [null, '']]) assert.equal(capitalizar(texto), esperado);
        assert.equal(capitalizar('ßeta'), 'ßeta');
    });

    test('ninguna inicial de Unicode guarda otro texto al volver a minúsculas', () => {
        const malas = [];

        for (let codigo = 0; codigo <= 0x10ffff; codigo += 1) {
            const texto = String.fromCodePoint(codigo) + 'eta';
            if ((codigo < 0xd800 || codigo > 0xdfff) && texto === texto.toLowerCase() && capitalizar(texto).toLowerCase() !== texto) malas.push(codigo.toString(16));
        }
        assert.deepEqual(malas, []);
    });
});

describe('límites de texto (U-31)', () => {
    test('un emoji cuenta como un carácter', () => {
        assert.equal(longitudCaracteres('😀'.repeat(30)), 30);
        assert.equal(longitudCaracteres(null), 0);
        assert.equal(errorLongitud('La descripción', '😀'.repeat(255), 255), null);
        assert.equal(errorLongitud('La descripción', 'a'.repeat(256), 255), 'La descripción no puede superar los 255 caracteres.');
    });

    test('los nombres se miden como se guardan: recortados y en minúsculas', () => {
        assert.equal(errorIdentificativo('El concepto', ` ${'a'.repeat(30)} `, 30), null);
        assert.equal(errorIdentificativo('El concepto', 'İ'.repeat(15), 30), null);
        assert.equal(errorIdentificativo('El concepto', 'İ'.repeat(16), 30), 'El concepto no puede superar los 30 caracteres.');
    });

    test('las columnas TEXT se miden en bytes', () => {
        assert.equal(errorBytes('largo', 'a'.repeat(65535)), null);
        assert.equal(errorBytes('largo', 'a'.repeat(65536)), 'largo');
        assert.equal(errorBytes('largo', 'ñ'.repeat(32768)), 'largo');
        assert.deepEqual([BYTES_MAXIMOS_DESCRIPCION_CUENTA, BYTES_MAXIMOS_COMENTARIO_CARGO], [65535, 65535]);
    });

    test('las pantallas usan los límites del servidor y no llevan maxlength', () => {
        const limites = [
            ['Savings', 'saving.value.concepto', LONGITUD_MAXIMA_CONCEPTO_AHORRO],
            ['Savings', 'saving.value.descripcion', LONGITUD_MAXIMA_DESCRIPCION_AHORRO],
            ['Savings', 'movimiento.value.descripcion', LONGITUD_MAXIMA_DESCRIPCION_AHORRO],
            ['Advances', 'advance.value.concepto', LONGITUD_MAXIMA_CONCEPTO_ANTICIPO],
            ['Advances', 'advance.value.descripcion', LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO],
            ['Advances', 'pago.value.descripcion', LONGITUD_MAXIMA_DESCRIPCION_PAGO],
            ['Accounts', 'account.value.nombre', LONGITUD_MAXIMA_NOMBRE_CUENTA],
            ['Accounts', 'account.value.iban?.trim()', LONGITUD_MAXIMA_IBAN_CUENTA],
            ['ListBills', 'bill.value.concepto', LONGITUD_MAXIMA_CONCEPTO_RECIBO]
        ];

        for (const [nombre, campo, maximo] of limites) assert.ok(vista(nombre).includes(`${campo}, ${maximo})`), `${nombre}: ${campo}`);
        assert.match(vista('Categories'), new RegExp(`LONGITUD_MAXIMA_NOMBRE = ${LONGITUD_MAXIMA_NOMBRE_CATEGORIA};`));
        assert.match(vista('Categories'), new RegExp(`LONGITUD_MAXIMA_DESCRIPCION = ${LONGITUD_MAXIMA_DESCRIPCION_CATEGORIA};`));
        for (const nombre of ['Savings', 'Advances', 'Accounts', 'Categories', 'ListBills', 'ProfileSettings']) assert.doesNotMatch(vista(nombre), /maxlength=/, nombre);
    });
});
