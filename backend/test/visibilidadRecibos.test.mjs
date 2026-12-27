// U-40 (DC-99): qué cargos se ven en ListBills.vue y Calendar.vue.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { cargoVisible } from '../../src/views/pages/visibilidadRecibos.js';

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
