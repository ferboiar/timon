// S-45: el servidor de desarrollo rechaza los ficheros sensibles y sigue sirviendo los de la aplicación.
// Usa el bloque `server.fs` real de `vite.config.mjs` sobre una carpeta temporal con ficheros inventados. Esa carpeta
// es la raíz de Vite: así no carga ningún fichero de entorno del proyecto.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { createServer } from 'vite';

import configuracion from '../../vite.config.mjs';

const MARCA = 'contenido-inventado';
const SENSIBLES = ['.env', '.env.test', 'x.crt', 'x.pem', '.git/config', '.db_connection', '.db_connection.backup', '.runtime-db-connection', '.runtime-db-connection.backup', 'x.sql', 'x.key', 'x.cnf'];
const PUBLICOS = ['main.js', 'estilos.css', 'fuente.woff2', 'node_modules/iconos/fuente.woff2'];

describe('ficheros que sirve el servidor de desarrollo (S-43, S-45)', () => {
    let carpeta, raiz, vite, servidor, base;

    const escribir = (ruta) => {
        fs.mkdirSync(path.dirname(ruta), { recursive: true });
        fs.writeFileSync(ruta, `/* ${MARCA} */`);
    };
    const pedir = async (url) => {
        const respuesta = await fetch(base + url);
        return { estado: respuesta.status, texto: await respuesta.text() };
    };

    before(async () => {
        carpeta = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'timon-vite-')));
        raiz = path.join(carpeta, 'app');
        for (const nombre of [...SENSIBLES, ...PUBLICOS]) for (const dir of ['', 'sub/']) escribir(path.join(raiz, dir + nombre));
        escribir(path.join(carpeta, 'fuera.js'));

        vite = await createServer({
            configFile: false,
            root: raiz,
            logLevel: 'silent',
            appType: 'custom',
            optimizeDeps: { noDiscovery: true },
            server: { middlewareMode: true, hmr: false, ws: false, watch: null, fs: configuracion.server.fs }
        });
        servidor = http.createServer(vite.middlewares);
        await new Promise((listo) => servidor.listen(0, '127.0.0.1', listo));
        base = `http://127.0.0.1:${servidor.address().port}`;
    });

    after(async () => {
        servidor?.closeAllConnections();
        servidor?.close();
        await vite?.close();
        fs.rmSync(carpeta, { recursive: true, force: true });
    });

    for (const nombre of SENSIBLES) {
        test(`rechaza ${nombre}`, async () => {
            for (const dir of ['', 'sub/']) {
                for (const url of [`/${dir}${nombre}`, `/@fs${raiz}/${dir}${nombre}`, `/@fs${raiz}/${dir}${nombre}?raw`]) {
                    const { estado, texto } = await pedir(url);
                    assert.equal(estado, 403, url);
                    assert.ok(!texto.includes(MARCA), url);
                }
            }
        });
    }

    test('rechaza un fichero de fuera de la carpeta del proyecto', async () => {
        const { estado, texto } = await pedir(`/@fs${carpeta}/fuera.js`);
        assert.equal(estado, 403);
        assert.ok(!texto.includes(MARCA));
    });

    for (const nombre of PUBLICOS) {
        test(`sirve ${nombre}`, async () => {
            for (const url of [`/${nombre}`, `/@fs${raiz}/${nombre}`]) {
                const { estado, texto } = await pedir(url);
                assert.equal(estado, 200, url);
                assert.ok(texto.includes(MARCA), url);
            }
        });
    }
});
