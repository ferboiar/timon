// U-40 (DC-99): qué cargos se ven en ListBills.vue y Calendar.vue. U-37: interruptor de activo.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { cargoVisible, conActivoDelInterruptor } from '../../src/views/pages/visibilidadRecibos.js';

describe('cargoVisible', () => {
    // [estado, activo, se ve sin pulsar «Mostrar inactivos»]
    for (const [estado, activo, visible] of [
        ['pendiente', 1, true],
        ['cargado', 1, true],
        ['rechazado', 1, true],
        ['pendiente', 0, false],
        ['cargado', 0, true],
        ['rechazado', 0, false],
        [null, 0, false]
    ]) {
        test(`${estado}, activo ${activo}`, () => {
            assert.equal(cargoVisible({ estado, activo }), visible);
            assert.equal(cargoVisible({ estado, activo }, true), true);
        });
    }

    test('un pendiente atrasado e inactivo sigue oculto', () => assert.equal(cargoVisible({ estado: 'pendiente', activo: 0, atrasado: true }), false));
});

describe('conActivoDelInterruptor (U-37)', () => {
    const activos = (cargos) => conActivoDelInterruptor(cargos).map((c) => c.activo);

    test('en un alta, todos los cargos toman el del primero, tenga o no fecha', () => {
        assert.deepEqual(activos([{ id: null, fecha: '2026-02-10', activo: 0 }, { id: null, activo: 1 }, { id: null, activo: 1 }]), [0, 0, 0]);
        assert.deepEqual(activos([{ id: null, fecha: null, activo: 0 }, { id: null, fecha: '2026-04-10', activo: 1 }]), [0, 0]);
        assert.deepEqual(activos([{ id: null, activo: 1 }, { id: null, activo: 0 }]), [1, 1]);
    });

    test('un cargo guardado conserva el suyo', () => assert.deepEqual(activos([{ id: 7, activo: 0 }, { id: 8, activo: 1 }, { id: null, activo: 1 }]), [0, 1, 0]));

    test('no cambia los demás campos ni la lista recibida', () => {
        const cargos = [{ id: null, activo: 0 }, { id: null, fecha: '2026-04-10', estado: 'pendiente', activo: 1 }];
        assert.deepEqual(conActivoDelInterruptor(cargos)[1], { id: null, fecha: '2026-04-10', estado: 'pendiente', activo: 0 });
        assert.equal(cargos[1].activo, 1);
    });
});
