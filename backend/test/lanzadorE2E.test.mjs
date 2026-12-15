// S-34 y O-32: rotación de logs y copia del JSON de resultados del lanzador E2E.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { conservarResultados, rotarLogs } from '../../e2e/lanzador.mjs';

const MARCA = (n) => `servidor-2026-01-01T00-00-${String(n).padStart(2, '0')}-000Z.log`;

function directorioTemporal() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'timon-lanzador-e2e-'));
}

function crearLogs(directorio, cantidad) {
    for (let n = 1; n <= cantidad; n += 1) fs.writeFileSync(path.join(directorio, MARCA(n)), `log ${n}\n`);
}

function restantes(directorio) {
    return fs.readdirSync(directorio).sort();
}

describe('rotarLogs (S-34)', () => {
    test('con 6 logs retira el de nombre más antiguo aunque su mtime sea más nuevo', () => {
        const directorio = directorioTemporal();

        try {
            crearLogs(directorio, 6);
            // El orden es por nombre de creación, no por mtime.
            fs.utimesSync(path.join(directorio, MARCA(1)), new Date('2030-01-01T00:00:00Z'), new Date('2030-01-01T00:00:00Z'));
            fs.utimesSync(path.join(directorio, MARCA(6)), new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'));

            rotarLogs(directorio);

            assert.deepEqual(restantes(directorio), [MARCA(2), MARCA(3), MARCA(4), MARCA(5), MARCA(6)]);
        } finally {
            fs.rmSync(directorio, { recursive: true, force: true });
        }
    });

    test('con 3 logs no borra ninguno y con 5 conserva los 5', () => {
        const directorio = directorioTemporal();

        try {
            crearLogs(directorio, 3);
            rotarLogs(directorio);
            assert.deepEqual(restantes(directorio), [MARCA(1), MARCA(2), MARCA(3)]);

            crearLogs(directorio, 5);
            rotarLogs(directorio);
            assert.deepEqual(restantes(directorio), [MARCA(1), MARCA(2), MARCA(3), MARCA(4), MARCA(5)]);
        } finally {
            fs.rmSync(directorio, { recursive: true, force: true });
        }
    });

    test('no cuenta ni borra ficheros que no son logs del servidor', () => {
        const directorio = directorioTemporal();

        try {
            crearLogs(directorio, 5);
            fs.writeFileSync(path.join(directorio, 'otro.log'), 'ajeno\n');
            fs.writeFileSync(path.join(directorio, 'servidor-x.txt'), 'ajeno\n');

            rotarLogs(directorio);

            assert.deepEqual(restantes(directorio), ['otro.log', MARCA(1), MARCA(2), MARCA(3), MARCA(4), MARCA(5), 'servidor-x.txt']);
        } finally {
            fs.rmSync(directorio, { recursive: true, force: true });
        }
    });

    test('al llegar el séptimo sigue habiendo 5 y retira el siguiente más antiguo', () => {
        const directorio = directorioTemporal();

        try {
            crearLogs(directorio, 6);
            rotarLogs(directorio);
            fs.writeFileSync(path.join(directorio, MARCA(7)), 'log 7\n');

            rotarLogs(directorio);

            assert.deepEqual(restantes(directorio), [MARCA(3), MARCA(4), MARCA(5), MARCA(6), MARCA(7)]);
        } finally {
            fs.rmSync(directorio, { recursive: true, force: true });
        }
    });

    test('un directorio inexistente no falla', () => {
        assert.doesNotThrow(() => rotarLogs(path.join(os.tmpdir(), 'timon-lanzador-e2e-no-existe')));
    });
});

describe('conservarResultados (O-32)', () => {
    test('copia un JSON no vacío con el nombre de la pasada y sin duplicar la extensión', () => {
        const base = directorioTemporal();

        try {
            const origen = path.join(base, 'resultados.json');
            const destino = path.join(base, 'tiempos');
            fs.writeFileSync(origen, '{"stats":{}}\n');

            const ruta = conservarResultados('pasada-control4-f5', origen, destino);

            assert.equal(ruta, path.join(destino, 'pasada-control4-f5.json'));
            assert.equal(fs.readFileSync(ruta, 'utf8'), '{"stats":{}}\n');

            const conExtension = conservarResultados('pasada-control4-f5.json', origen, destino);
            assert.equal(conExtension, path.join(destino, 'pasada-control4-f5.json'));
        } finally {
            fs.rmSync(base, { recursive: true, force: true });
        }
    });

    test('usa E2E_NOMBRE_PASADA si está definida y si no resultados-<marca>', () => {
        const base = directorioTemporal();
        const anterior = process.env.E2E_NOMBRE_PASADA;

        try {
            const origen = path.join(base, 'resultados.json');
            const destino = path.join(base, 'tiempos');
            fs.writeFileSync(origen, '{"stats":{}}\n');

            process.env.E2E_NOMBRE_PASADA = 'pasada-env';
            assert.equal(path.basename(conservarResultados(undefined, origen, destino)), 'pasada-env.json');

            delete process.env.E2E_NOMBRE_PASADA;
            assert.match(path.basename(conservarResultados(undefined, origen, destino)), /^resultados-.*\.json$/);
        } finally {
            if (anterior === undefined) delete process.env.E2E_NOMBRE_PASADA;
            else process.env.E2E_NOMBRE_PASADA = anterior;

            fs.rmSync(base, { recursive: true, force: true });
        }
    });

    test('no copia si el origen no existe o está vacío', () => {
        const base = directorioTemporal();

        try {
            const destino = path.join(base, 'tiempos');
            const vacio = path.join(base, 'vacio.json');
            fs.writeFileSync(vacio, '');

            assert.equal(conservarResultados('pasada', path.join(base, 'no-existe.json'), destino), null);
            assert.equal(conservarResultados('pasada', vacio, destino), null);
            assert.equal(fs.existsSync(destino), false);
        } finally {
            fs.rmSync(base, { recursive: true, force: true });
        }
    });

    test('sanea el nombre con basename y no sale del directorio de destino', () => {
        const base = directorioTemporal();

        try {
            const origen = path.join(base, 'resultados.json');
            const destino = path.join(base, 'tiempos');
            fs.writeFileSync(origen, '{"stats":{}}\n');

            const ruta = conservarResultados('../fuera', origen, destino);

            assert.equal(ruta, path.join(destino, 'fuera.json'));
            assert.equal(fs.existsSync(path.join(base, 'fuera.json')), false);
        } finally {
            fs.rmSync(base, { recursive: true, force: true });
        }
    });
});
