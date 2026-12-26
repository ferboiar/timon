// F-82, U-36, DC-98: texto con el que Advances.vue explica cómo queda el plan tras editar o cancelar un pago.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { resumirPlanPago as original } from '../../src/views/pages/resumenPlanPago.js';

/** `formatearImporte` separa el símbolo con un espacio duro: aquí se compara con el normal. */
function resumirPlanPago(plan, anticipo) {
    const resumen = original(plan, anticipo);

    return resumen && { ...resumen, texto: resumen.texto.replaceAll('\u00a0', ' ') };
}

const PLAN = { conciliado: true, creados: [], modificados: [], eliminados: [], sinPlanificar: 0, sobrante: 0, fechaFinPrevista: '2027-08-03' };
const ANTICIPO = { concepto: 'coche', fecha_fin_prevista: '2027-08-03' };
const resumir = (cambios, anticipo = ANTICIPO) => resumirPlanPago({ ...PLAN, ...cambios }, anticipo);
const texto = (cambios, anticipo) => resumir(cambios, anticipo).texto;
const cuota = (fecha, importe = 100, importeAnterior = 80) => ({ id: 1, fecha, importe, importeAnterior });

describe('resumirPlanPago', () => {
    test('sin nada que contar devuelve null', () => {
        assert.equal(resumirPlanPago(null, ANTICIPO), null);
        assert.equal(resumirPlanPago(undefined, ANTICIPO), null);
        assert.equal(resumirPlanPago({}, ANTICIPO), null);
        assert.equal(resumir({}), null);
    });

    test('una cuota: importe y mes', () => {
        assert.equal(texto({ creados: [cuota('2027-09-03', 34)] }), 'Anticipo «coche»: Se ha creado 1 cuota de 34,00 € (sep-27).');
        assert.equal(texto({ eliminados: [cuota('2027-08-03', 50)] }), 'Anticipo «coche»: Se ha eliminado 1 cuota de 50,00 € (ago-27).');
        assert.equal(texto({ modificados: [cuota('2027-08-03', 1234.5, 50)] }), 'Anticipo «coche»: Se ha ajustado 1 cuota de 50,00 € a 1.234,50 € (ago-27).');
    });

    test('varias cuotas: número y rango, también si cruza de año o llega desordenado', () => {
        assert.equal(texto({ modificados: [cuota('2027-08-03'), cuota('2026-12-03'), cuota('2027-01-03')] }), 'Anticipo «coche»: Se han ajustado 3 cuotas (de dic-26 a ago-27).');
        assert.equal(texto({ creados: [cuota('2027-09-03'), cuota('2027-10-03')] }), 'Anticipo «coche»: Se han creado 2 cuotas (de sep-27 a oct-27).');
        assert.equal(texto({ eliminados: [cuota('2027-07-03'), cuota('2027-08-03')] }), 'Anticipo «coche»: Se han eliminado 2 cuotas (de jul-27 a ago-27).');
    });

    test('varias cuotas del mismo mes: sin rango', () => {
        assert.equal(texto({ eliminados: [cuota('2027-08-03'), cuota('2027-08-20')] }), 'Anticipo «coche»: Se han eliminado 2 cuotas (ago-27).');
    });

    test('las doce abreviaturas son fijas', () => {
        const meses = Array.from({ length: 12 }, (_, i) => texto({ creados: [cuota(`2027-${String(i + 1).padStart(2, '0')}-31`)] }).match(/\((.*)\)/)[1]);

        assert.deepEqual(meses, ['ene-27', 'feb-27', 'mar-27', 'abr-27', 'may-27', 'jun-27', 'jul-27', 'ago-27', 'sep-27', 'oct-27', 'nov-27', 'dic-27']);
    });

    test('la fecha fin solo se menciona si cambia', () => {
        const creados = [cuota('2027-09-03', 34)];

        assert.match(texto({ creados, fechaFinPrevista: '2027-09-03' }), /\(sep-27\)\. Nueva fecha fin prevista: 03\/09\/27\.$/);
        assert.equal(texto({ fechaFinPrevista: '2027-07-03' }), 'Anticipo «coche»: Nueva fecha fin prevista: 03/07/27.');
        assert.match(texto({ creados, fechaFinPrevista: '2027-09-03' }, { concepto: 'coche', fecha_fin_prevista: null }), /03\/09\/27/);
        assert.doesNotMatch(texto({ creados, fechaFinPrevista: null }), /fecha fin/);
        // Advances.vue guarda la fecha del anticipo como Date
        assert.equal(resumir({}, { concepto: 'coche', fecha_fin_prevista: new Date(2027, 7, 3) }), null);
    });

    test('solo advierte si queda importe sin planificar o sobra', () => {
        assert.equal(resumir({ creados: [cuota('2027-09-03')] }).advertencia, false);
        assert.deepEqual(resumir({ conciliado: false, sinPlanificar: 0.01 }), {
            texto: 'Anticipo «coche»: Quedan 0,01 € sin planificar. Añade un pago o revisa el pago sugerido y la periodicidad.',
            advertencia: true
        });
        assert.deepEqual(resumir({ conciliado: false, sobrante: 20 }), {
            texto: 'Anticipo «coche»: Los pagos superan el importe del anticipo en 20,00 €. Revisa los pagos o el importe del anticipo.',
            advertencia: true
        });
    });

    test('un plan incompleto no rompe y cuenta lo que trae', () => {
        assert.deepEqual(resumirPlanPago({ creados: [cuota('2027-09-03', 34)] }, undefined), { texto: 'Se ha creado 1 cuota de 34,00 € (sep-27).', advertencia: false });
        assert.equal(resumirPlanPago({ creados: null, sinPlanificar: 5 }, ANTICIPO).advertencia, true);
    });
});
