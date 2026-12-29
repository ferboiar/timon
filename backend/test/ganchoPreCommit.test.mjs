// O-56 (DC-114): el gancho de pre-commit rechaza lo que ESLint o Prettier señalan en los ficheros preparados.
//
// Ejecuta el gancho real con un índice y un almacén de objetos temporales (GIT_INDEX_FILE y GIT_OBJECT_DIRECTORY):
// no crea commits ni toca el índice, los objetos o la configuración del repositorio.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timon-gancho-'));
const lanzar = (cmd, args, extra = {}) => spawnSync(cmd, args, { cwd: RAIZ, encoding: 'utf8', ...extra });
const objetos = path.resolve(RAIZ, lanzar('git', ['rev-parse', '--git-path', 'objects']).stdout.trim());
const env = { ...process.env, GIT_INDEX_FILE: path.join(dir, 'index'), GIT_OBJECT_DIRECTORY: path.join(dir, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES: objetos };

const SIN_USAR = 'const sobra = 1;\n';
const SIN_FORMATO = 'export   const a = "x"\n';
const CORRECTO = "export const a = 'x';\n";

function git(args, input) {
    const r = lanzar('git', args, { env, input });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
}

/** Prepara `contenido` en `ruta` del índice temporal; con null, prepara su borrado. */
function preparar(ruta, contenido) {
    if (contenido === null) return git(['update-index', '--force-remove', ruta]);
    return git(['update-index', '--add', '--cacheinfo', `100644,${git(['hash-object', '-w', '--stdin'], contenido)},${ruta}`]);
}

const gancho = () => lanzar(path.join(RAIZ, 'scripts/hooks/pre-commit'), [], { env });

beforeEach(() => {
    fs.rmSync(env.GIT_INDEX_FILE, { force: true });
    fs.mkdirSync(env.GIT_OBJECT_DIRECTORY, { recursive: true });
    git(['read-tree', 'HEAD']);
});

after(() => fs.rmSync(dir, { recursive: true, force: true }));

for (const ruta of ['backend/src/o56.mjs', 'backend/test/o56.test.mjs', 'scripts/o56.mjs', 'dev/o56.mjs', 'src/o56.js', 'e2e/o56.cjs']) {
    test(`rechaza una variable sin usar en ${ruta}`, () => {
        preparar(ruta, SIN_USAR);
        const r = gancho();
        assert.equal(r.status, 1, r.stdout);
        assert.match(r.stderr, /no-unused-vars/);
        assert.match(r.stderr, /Lint: commit rechazado/);
    });
}

test('rechaza un error en un componente .vue', () => {
    preparar('src/views/O56.vue', '<script setup>\nconst sobra = 1;\n</script>\n\n<template>\n    <template v-if></template>\n</template>\n');
    const r = gancho();
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /O56\.vue/);
});

test('rechaza el formato de Prettier en src, e2e y dev, y no lo mira en backend ni scripts (DC-76)', () => {
    for (const ruta of ['src/o56.js', 'e2e/o56.mjs', 'dev/o56.mjs']) {
        preparar(ruta, SIN_FORMATO);
        const r = gancho();
        assert.equal(r.status, 1, ruta);
        assert.match(r.stderr, /prettier\/prettier/);
        preparar(ruta, null);
    }
    for (const ruta of ['backend/src/o56.mjs', 'scripts/o56.mjs']) preparar(ruta, SIN_FORMATO);
    assert.equal(gancho().status, 0);
});

test('mira lo preparado, no el disco', () => {
    // En el disco, este fichero está bien
    preparar('scripts/comprobar-lint.mjs', SIN_USAR);
    assert.equal(gancho().status, 1);
});

test('señala todos los ficheros con fallo, no solo el primero', () => {
    preparar('backend/src/o56a.mjs', SIN_USAR);
    preparar('backend/src/o56b.mjs', CORRECTO);
    preparar('backend/src/o56c.mjs', SIN_USAR);
    const { stderr } = gancho();
    assert.match(stderr, /o56a\.mjs/);
    assert.match(stderr, /o56c\.mjs/);
});

test('acepta código correcto y dice cuántos ficheros ha mirado', () => {
    preparar('src/o56.js', CORRECTO);
    preparar('backend/src/ñ o56.mjs', CORRECTO);
    const r = gancho();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Lint: correcto \(2 fichero\(s\)\)\./);
});

test('acepta borrar código, cambiar documentación y no cambiar nada, sin cargar ESLint', () => {
    assert.equal(gancho().status, 0);
    preparar('scripts/comprobar-lint.mjs', null);
    preparar('backend/src/app.mjs', null);
    preparar('doc/o56.md', 'texto\n');
    const r = gancho();
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /Lint/);
});

test('sigue rechazando un secreto en claro (DC-45)', () => {
    preparar('o56.key', 'inventada\n');
    const r = gancho();
    assert.equal(r.status, 1);
    assert.match(r.stdout + r.stderr, /o56\.key/);
});
