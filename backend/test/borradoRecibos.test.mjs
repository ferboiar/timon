// U-38, U-39, U-41: qué se pregunta, qué se impide, en qué orden se pide y qué se cuenta al borrar en ListBills.vue.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { anioDe, avisoPagados, motivoNoBorrable, porAnios, preguntaBorrado, resumenMultiple, situacionDelRecibo } from '../../src/views/pages/borradoRecibos.js';

const cargo = (extra) => ({ id: 1, recibo_origen_id: null, concepto: 'seguro', fecha_inicial: '2025-03-10', fc_id: 10, fecha: '2025-03-10', estado: 'pendiente', activo: 0, ...extra });
const situacion = (filas, id = 1) => situacionDelRecibo(filas, id);

describe('situacionDelRecibo', () => {
    test('cuenta los cargos del recibo, los activos y los pagados, y encuentra el recibo posterior', () => {
        const filas = [
            cargo(),
            cargo({ fc_id: 11, fecha: '2025-05-10', estado: 'cargado', activo: 1 }),
            cargo({ fc_id: 12, estado: 'rechazado' }),
            cargo({ id: 2, recibo_origen_id: 1, concepto: 'otro nombre', fecha_inicial: '2026-03-10', fecha: '2026-03-10' })
        ];
        assert.deepEqual(situacion(filas), { total: 3, activos: 1, pagados: ['2025-05-10'], anioPosterior: 2026 });
        assert.deepEqual(situacion(filas, 2), { total: 1, activos: 0, pagados: [], anioPosterior: null });
    });

    test('un recibo sin cargos cuenta 0 y uno que ya no está devuelve null', () => {
        assert.deepEqual(situacion([cargo({ fc_id: null, fecha: null, estado: null, activo: null })]), { total: 0, activos: 0, pagados: [], anioPosterior: null });
        assert.equal(situacion([cargo()], 99), null);
    });

    test('el año sale de fecha_inicial y, si falta, del cargo', () => {
        assert.equal(anioDe(cargo({ fecha: '2026-01-01' })), 2025);
        assert.equal(anioDe(cargo({ fecha_inicial: null })), 2025);
        assert.equal(anioDe({ fecha_inicial: null, fecha: null }), null);
    });
});

describe('motivoNoBorrable', () => {
    const recibo = { concepto: 'Seguro', anio: 2025 };
    const base = { total: 3, activos: 0, pagados: [], anioPosterior: null };

    test('cargos activos, recibo posterior y pagados, por ese orden', () => {
        const todo = { ...base, activos: 1, pagados: ['2025-03-10', '2025-05-10'], anioPosterior: 2026 };
        assert.equal(motivoNoBorrable(todo, recibo, false), 'Tiene 1 cargo activo. Edítalo y desactívalo entero antes de borrarlo.');
        assert.equal(motivoNoBorrable({ ...todo, activos: 2 }, recibo, true), 'Tiene 2 cargos activos. Edítalo y desactívalo entero antes de borrarlo.');
        assert.equal(motivoNoBorrable({ ...todo, activos: 0 }, recibo, false), 'No se puede borrar «Seguro» (2025): ya existe el de 2026. Borra antes el de 2026.');
        assert.equal(motivoNoBorrable({ ...todo, activos: 0, anioPosterior: null }, recibo, false), 'No se puede borrar «Seguro» (2025): tiene 2 cargos pagados.');
        assert.equal(motivoNoBorrable({ ...base, pagados: ['2025-03-10'] }, recibo, false), 'No se puede borrar «Seguro» (2025): tiene 1 cargo pagado.');
    });

    test('el interruptor de DC-21 solo levanta el de los pagados', () => {
        assert.equal(motivoNoBorrable({ ...base, pagados: ['2025-03-10'] }, recibo, true), null);
        assert.match(motivoNoBorrable({ ...base, anioPosterior: 2026 }, recibo, true), /Borra antes el de 2026/);
        assert.equal(motivoNoBorrable(base, recibo, false), null);
    });
});

describe('textos', () => {
    test('pregunta por el cargo o por el recibo con su año y su número de cargos', () => {
        assert.equal(preguntaBorrado({ concepto: 'Seguro', fecha: '2026-11-10' }), '¿Seguro que quieres borrar el cargo del 10/11/26 del recibo «Seguro»?');
        assert.equal(preguntaBorrado({ concepto: 'Seguro', anio: 2025, total: 3 }), '¿Seguro que quieres borrar el recibo «Seguro» (2025) con sus 3 cargos?');
        assert.equal(preguntaBorrado({ concepto: 'Seguro', anio: 2025, total: 1 }), '¿Seguro que quieres borrar el recibo «Seguro» (2025) con su único cargo?');
        assert.equal(preguntaBorrado({ concepto: 'Seguro', anio: null, total: 0 }), '¿Seguro que quieres borrar el recibo «Seguro»?');
    });

    test('avisa de los pagados que se perderían, con su rango de meses', () => {
        assert.equal(avisoPagados([]), '');
        assert.equal(avisoPagados(['2025-03-10']), 'Se perderá 1 cargo pagado (mar-25).');
        assert.equal(avisoPagados(['2025-11-10', '2025-03-10']), 'Se perderán 2 cargos pagados (de mar-25 a nov-25).');
        assert.equal(avisoPagados(['2025-03-10', '2025-03-20']), 'Se perderán 2 cargos pagados (mar-25).');
    });

    test('el resultado múltiple cuenta filas y no repite un motivo', () => {
        assert.equal(resumenMultiple(2, []), 'Recibos eliminados');
        assert.equal(resumenMultiple(3, [{ concepto: 'Luz', motivo: 'No.' }]), 'Borrados 2 de 3. «Luz»: No.');
        assert.equal(
            resumenMultiple(3, [
                { concepto: 'Luz', motivo: 'No.' },
                { concepto: 'Luz', motivo: 'No.' },
                { concepto: 'Agua', motivo: 'Sí.' }
            ]),
            'Borrados 0 de 3. «Luz»: No. «Agua»: Sí.'
        );
    });
});

describe('porAnios (U-41)', () => {
    const ids = (filas) => porAnios(filas).map((grupo) => grupo.map((f) => f.id));

    test('agrupa por año del recibo, del más reciente al más antiguo, y conserva el orden dentro del año', () => {
        assert.deepEqual(
            ids([
                { id: 1, fecha_inicial: '2024-01-10' },
                { id: 2, fecha_inicial: '2026-01-10' },
                { id: 3, fecha_inicial: '2025-12-31' },
                { id: 4, fecha_inicial: '2026-12-31' }
            ]),
            [[2, 4], [3], [1]]
        );
    });

    test('sin fecha inicial usa la del cargo o la del primer cargo del grupo; sin ninguna, va al final', () => {
        assert.deepEqual(ids([{ id: 1 }, { id: 2, fecha_inicial: null, fecha: '2025-02-10' }, { id: 3, fecha_inicial: null, bills: [{ fecha: '2026-02-10' }] }]), [[3], [2], [1]]);
    });

    test('sin filas no hay grupos', () => assert.deepEqual(ids([]), []));
});
