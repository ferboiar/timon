// Pruebas de fechas ancladas de Anticipos (F-46, DC-41): no necesitan base de datos.
// Se pueden ejecutar solas: node --test backend/test/fechasAnticipos.test.mjs
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { fechaAnclada, fechaISO, siguienteFechaAnclada, sumarMesesAnclado } from '../src/utils/fechasAnticipos.mjs';
import { mesesDePeriodicidad, sumarMesAnclado } from '../../src/utils/fechasAnticipos.js';

const tzOriginal = process.env.TZ;

/** Fecha local en YYYY-MM-DD, sin toISOString (que dependería de la zona horaria). */
const isoLocal = (fecha) => [fecha.getFullYear(), String(fecha.getMonth() + 1).padStart(2, '0'), String(fecha.getDate()).padStart(2, '0')].join('-');

afterEach(() => {
    if (tzOriginal === undefined) delete process.env.TZ;
    else process.env.TZ = tzOriginal;
});

describe('fechas ancladas de Anticipos (F-46, DC-41)', () => {
    test('mensual desde el día 31 ajusta al último día de cada mes sin arrastrar desvíos', () => {
        const esperado = ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31'];
        const obtenido = esperado.map((_, k) => fechaAnclada('2026-01-31', k, 1));
        assert.deepEqual(obtenido, esperado);
    });

    test('mensual desde el día 31 en año bisiesto da el 29 de febrero', () => {
        assert.equal(fechaAnclada('2028-01-31', 1, 1), '2028-02-29');
        assert.equal(fechaAnclada('2028-01-31', 2, 1), '2028-03-31');
    });

    test('mensual desde los días 29 y 30', () => {
        assert.deepEqual(
            [0, 1, 2].map((k) => fechaAnclada('2026-01-29', k, 1)),
            ['2026-01-29', '2026-02-28', '2026-03-29']
        );
        assert.deepEqual(
            [0, 1, 2].map((k) => fechaAnclada('2026-01-30', k, 1)),
            ['2026-01-30', '2026-02-28', '2026-03-30']
        );
    });

    test('bimestral, trimestral y anual desde el día 31 o el 29 de febrero', () => {
        assert.deepEqual(
            [0, 1, 2, 3, 4, 5].map((k) => fechaAnclada('2026-01-31', k, 2)),
            ['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31', '2026-09-30', '2026-11-30']
        );
        assert.deepEqual(
            [0, 1, 2, 3].map((k) => fechaAnclada('2026-01-31', k, 3)),
            ['2026-01-31', '2026-04-30', '2026-07-31', '2026-10-31']
        );
        assert.deepEqual(
            [0, 1, 2, 3, 4].map((k) => fechaAnclada('2024-02-29', k, 12)),
            ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']
        );
    });

    test('la serie puede cruzar de año', () => {
        assert.deepEqual(
            [0, 1, 2, 3].map((k) => fechaAnclada('2026-11-30', k, 1)),
            ['2026-11-30', '2026-12-30', '2027-01-30', '2027-02-28']
        );
    });

    test('siguienteFechaAnclada continúa desde el último pago sin arrastrar desvíos', () => {
        assert.equal(siguienteFechaAnclada('2026-02-28', '2026-01-31', 1), '2026-03-31');
        assert.equal(siguienteFechaAnclada('2026-03-03', '2026-01-31', 1), '2026-03-31');
        assert.equal(siguienteFechaAnclada('2026-04-30', '2026-01-31', 3), '2026-07-31');
        assert.equal(siguienteFechaAnclada('2026-01-31', '2026-01-31', 1), '2026-02-28');
    });

    test('sumarMesesAnclado conserva el día de anclaje aunque la fecha de partida esté recortada', () => {
        assert.equal(sumarMesesAnclado('2026-02-28', 1, 31), '2026-03-31');
        assert.equal(sumarMesesAnclado('2026-04-30', 1, 31), '2026-05-31');
        assert.equal(sumarMesesAnclado('2026-02-28', 1, 29), '2026-03-29');
    });

    test('fechaISO acepta texto y Date y rechaza formatos no válidos', () => {
        assert.equal(fechaISO('2026-01-31'), '2026-01-31');
        assert.equal(fechaISO(new Date(Date.UTC(2026, 0, 31))), '2026-01-31');
        assert.throws(() => fechaISO('no-es-fecha'), /YYYY-MM-DD/);
    });

    test('rechaza periodicidades, periodos o días de anclaje no válidos', () => {
        assert.throws(() => fechaAnclada('2026-01-31', 1, 0), /meses por periodo/);
        assert.throws(() => siguienteFechaAnclada('2026-02-28', '2026-01-31', 0), /meses por periodo/);
        assert.throws(() => sumarMesesAnclado('2026-01-31', 1, 0), /día de anclaje/);
        assert.throws(() => sumarMesesAnclado('2026-01-31', 0, 31), /meses a sumar/);
    });

    test('el resultado no depende de la zona horaria del proceso', () => {
        const esperado = [0, 1, 2, 3].map((k) => fechaAnclada('2026-01-31', k, 1));
        for (const tz of ['UTC', 'Pacific/Auckland', 'America/Los_Angeles', 'Asia/Kolkata']) {
            process.env.TZ = tz;
            const obtenido = [0, 1, 2, 3].map((k) => fechaAnclada('2026-01-31', k, 1));
            assert.deepEqual(obtenido, esperado, `zona ${tz}`);
        }
    });
});

describe('fecha propuesta manual de Anticipos (F-40)', () => {
    // `getMonthsFromPeriodicidad` de `db_utilsAdv.mjs` no está exportada, así que la tabla
    // equivalente se fija aquí a partir del enum de `anticipos.periodicidad` (migración 0001).
    test('mesesDePeriodicidad usa la tabla del servidor', () => {
        assert.deepEqual(['mensual', 'bimestral', 'trimestral', 'anual'].map(mesesDePeriodicidad), [1, 2, 3, 12]);
    });

    test('sin periodicidad se mantiene el +1 mes anterior', () => {
        for (const vacia of [null, undefined, '']) assert.equal(mesesDePeriodicidad(vacia), 1);
    });

    test('una periodicidad no prevista es un error explícito', () => {
        assert.throws(() => mesesDePeriodicidad('semestral'), /Periodicidad no válida: semestral/);
        assert.throws(() => mesesDePeriodicidad(2), /Periodicidad no válida: 2/);
    });

    test('la propuesta de la pantalla respeta la cadencia, el fin de mes y el bisiesto', () => {
        // Caso de la E2E: trimestral desde 2027-01-31 con último pago el 2027-03-31
        assert.equal(isoLocal(sumarMesAnclado(new Date(2027, 2, 31), 31, mesesDePeriodicidad('trimestral'))), '2027-06-30');
        assert.equal(isoLocal(sumarMesAnclado(new Date(2026, 0, 31), 31, mesesDePeriodicidad('bimestral'))), '2026-03-31');
        assert.equal(isoLocal(sumarMesAnclado(new Date(2026, 0, 31), 31, mesesDePeriodicidad('mensual'))), '2026-02-28');
        assert.equal(isoLocal(sumarMesAnclado(new Date(2026, 0, 31), 31, mesesDePeriodicidad('anual'))), '2027-01-31');
        assert.equal(isoLocal(sumarMesAnclado(new Date(2026, 0, 31), 31, mesesDePeriodicidad(null))), '2026-02-28');
        assert.equal(isoLocal(sumarMesAnclado(new Date(2024, 1, 29), 29, mesesDePeriodicidad('anual'))), '2025-02-28');
        assert.equal(isoLocal(sumarMesAnclado(new Date(2026, 11, 31), 31, mesesDePeriodicidad('mensual'))), '2027-01-31');
        // El día recortado del último pago no arrastra el anclaje al mes siguiente
        assert.equal(isoLocal(sumarMesAnclado(new Date(2026, 1, 28), 31, mesesDePeriodicidad('mensual'))), '2026-03-31');
    });
});

describe('F-85: siguienteFechaAnclada cerca del año 9999', () => {
    test('devuelve la primera fecha posterior aunque pase de 9999, sin recorrer miles de años', () => {
        // Comparaba textos: '10000-01-15' <= '9999-12-15' es cierto y el bucle llegaba a 99990-01-15 (unos 2 s)
        assert.equal(siguienteFechaAnclada('9999-12-15', '9999-12-15', 1), '10000-01-15');
        assert.equal(siguienteFechaAnclada('9999-12-15', '9999-09-15', 1), '10000-01-15');
        assert.equal(siguienteFechaAnclada('9999-11-15', '9999-11-15', 1), '9999-12-15');
        assert.equal(siguienteFechaAnclada('9999-12-15', '9999-01-31', 1), '9999-12-31');
        assert.equal(Number(siguienteFechaAnclada('9999-12-31', '9999-01-31', 12).split('-')[0]) > 9999, true);
    });

    test('en fechas normales coincide con la copia literal del bucle anterior', () => {
        // Copia literal de la función en ecdfa28: no la actualices
        const anterior = (ultima, inicio, meses) => {
            const [anioUltima, mesUltima] = ultima.split('-').map(Number);
            const [anioInicio, mesInicio] = inicio.split('-').map(Number);
            const mesesEntre = (anioUltima - anioInicio) * 12 + (mesUltima - mesInicio);
            let k = Math.max(0, Math.ceil(mesesEntre / meses));
            while (fechaAnclada(inicio, k, meses) <= ultima) k++;
            return fechaAnclada(inicio, k, meses);
        };
        let casos = 0;
        for (const inicio of ['2026-01-31', '2026-06-15', '2028-02-29', '2024-12-30', '2026-02-01']) for (const meses of [1, 2, 3, 12]) {
            for (let dia = Date.UTC(2023, 0, 1); dia < Date.UTC(2034, 0, 1); dia += 86400000) {
                const ultima = new Date(dia).toISOString().slice(0, 10);
                assert.equal(siguienteFechaAnclada(ultima, inicio, meses), anterior(ultima, inicio, meses), [ultima, inicio, meses].join(' '));
                casos += 1;
            }
        }
        assert.ok(casos > 80000);
    });
});
