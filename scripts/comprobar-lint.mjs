#!/usr/bin/env node
/**
 * Gancho de pre-commit: pasa ESLint, y con él Prettier, a los ficheros tal como van a quedar en el commit (O-56, DC-114).
 *
 * Lee el índice, no el disco, y rechaza errores y avisos. Prettier no se aplica en `backend/` ni `scripts/` (DC-76).
 * Código de salida 0 si todo está bien y 1 si algo falla o no se puede comprobar.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const git = (...args) => execFileSync('git', args, { cwd: RAIZ, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const rutas = git('diff', '--cached', '--name-only', '--diff-filter=d', '-z', '--', 'src', 'e2e', 'backend', 'scripts', 'dev')
    .split('\0')
    .filter((ruta) => /\.(vue|jsx?|cjs|mjs)$/.test(ruta));

if (rutas.length) {
    // Solo si hay código: un commit de documentación no paga la carga de ESLint
    const { ESLint } = await import('eslint');
    const eslint = new ESLint({ cwd: RAIZ });
    const resultados = [];

    // Con `warnIgnored`, un fichero que la configuración ignore cuenta como aviso y no pasa sin analizar
    for (const ruta of rutas) resultados.push(...(await eslint.lintText(git('show', ':' + ruta), { filePath: path.join(RAIZ, ruta), warnIgnored: true })));

    if (resultados.some((r) => r.errorCount + r.warningCount > 0)) {
        console.error((await eslint.loadFormatter('stylish')).format(resultados));
        console.error('Lint: commit rechazado. Corrige los ficheros y vuelve a prepararlos con git add.');
        process.exitCode = 1;
    } else {
        console.log(`Lint: correcto (${rutas.length} fichero(s)).`);
    }
}
