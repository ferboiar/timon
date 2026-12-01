#!/usr/bin/env node
/**
 * Catálogo de specs (`npm run e2e:lista`): una fila por fichero de `e2e/tests` con sus fuentes, y
 * falla si el disco y `mapa-fuentes.mjs` no coinciden. `npx playwright test --list` enumera los
 * tests (82), no los ficheros.
 */
import fs from 'node:fs';
import path from 'node:path';

import { DIR_E2E } from './entorno.mjs';
import { MAPA_FUENTES } from './mapa-fuentes.mjs';

const enDisco = fs
    .readdirSync(path.join(DIR_E2E, 'tests'))
    .filter((nombre) => nombre.endsWith('.spec.mjs'))
    .sort()
    .map((nombre) => `tests/${nombre}`);
const declarados = Object.keys(MAPA_FUENTES).sort();
const sinMapa = enDisco.filter((spec) => !declarados.includes(spec));
const sinFichero = declarados.filter((spec) => !enDisco.includes(spec));

for (const spec of enDisco) {
    console.log(`${spec}\t${(MAPA_FUENTES[spec] ?? []).length} fuentes`);
}

console.log(`\n${enDisco.length} specs en disco, ${declarados.length} declarados en el mapa`);

if (sinMapa.length || sinFichero.length) {
    if (sinMapa.length) console.error(`Sin entrada en el mapa: ${sinMapa.join(', ')}`);
    if (sinFichero.length) console.error(`En el mapa y no en disco: ${sinFichero.join(', ')}`);

    process.exitCode = 1;
}
