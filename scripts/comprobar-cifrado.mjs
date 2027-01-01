#!/usr/bin/env node
/**
 * Comprueba que los ficheros sensibles van cifrados con git-crypt (DC-45, DC-116).
 * ======================================================================
 *
 * Modos:
 * - `--indice`: revisa los blobs preparados (lo que va a entrar en el commit).
 * - `--envio <remoto>`: lee las referencias que git da al gancho `pre-push` y revisa los
 *   commits que el remoto no tiene. Rechaza los envíos forzados salvo con `PERMITIR_FORZADO=1`.
 * - `--rutas`: comprueba que las rutas de `.gitattributes` aparecen en
 *   `git-crypt status -e` (requiere el repositorio desbloqueado).
 *
 * Sin argumentos hace `--indice` y `--rutas`.
 * Código de salida 0 si todo está cifrado y 1 si algo va en claro o no se puede verificar.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Cabecera que git-crypt escribe en cada blob cifrado. */
export const CABECERA_GITCRYPT = Buffer.from('\u0000GITCRYPT\u0000', 'binary');

/** Raíz del repositorio, derivada de la ubicación de este script (`scripts/…`). */
export const RAIZ_REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** Patrones de nombres que se consideran sensibles aunque falten en `.gitattributes`. */
const PATRONES_SENSIBLES = [/\.env(\.[^/]+)?$/i, /\.db_connection/i, /\.(key|pem|p12|pfx|jks|keystore|dump|bak|sqlite3?|bson)$/i, /(^|\/)(id_(rsa|dsa|ecdsa|ed25519)|\.(pgpass|netrc|npmrc|my\.cnf))$/i];

/** Palabras que delatan un secreto o un volcado, salvo en código y documentación. */
const PALABRAS_SENSIBLES = /(^|[._-])(passw(or)?ds?|contrase[ñn]as?|secrets?|credentials?|credencial(es)?|dumps?|volcados?|backups?|(db|bd)_estructura)([._-]|$)/iu;
const CODIGO_O_DOCUMENTACION = /\.(mjs|cjs|js|ts|vue|md|scss|css|svg|sh)$/i;

/** Clave privada con sus datos, también escapada en un JSON. Una mención sin datos no cuenta. */
const CLAVE_PRIVADA = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(?:\s|\\n|\\r)*(?:[A-Za-z-]+: [^\r\n\\]*(?:[\r\n]|\\n|\\r)+)*[A-Za-z0-9+/=]{40}/;

/** Hash bcrypt completo, como los de un volcado de usuarios. El código queda fuera por el hash ficticio de F-59. */
const HASH_BCRYPT = /\$2[abxy]\$\d\d\$[./A-Za-z0-9]{53}/;
const CODIGO = /\.(mjs|cjs|js|ts|vue)$/i;

/** Contraseña literal de MariaDB; una variable o un marcador no cuentan. */
const CLAVE_MARIADB = /IDENTIFIED\s+BY\s+(?:PASSWORD\s+)?(['"`])(?![$<%{?])[^'"`\n]+\1/i;
const CON_EJEMPLOS = /\.md$|(^|\/)(test|tests|e2e)\/|^backend\/src\/db\/migrations\//i;

/**
 * Rutas que encajan en los patrones pero no son secretas y están versionadas a propósito.
 * `.env` de la raíz solo contiene `VITE_API_URL` (S-10), `*.env.example` son plantillas y
 * `backend/test/.env.test` es sensible: va cifrado (DC-46).
 */
const RUTAS_NO_SECRETAS = new Set(['.env']);

/** ¿El nombre de la ruta es sensible? */
export function esSensible(ruta) {
    if (RUTAS_NO_SECRETAS.has(ruta) || ruta.endsWith('.env.example')) return false;

    const base = path.basename(ruta).normalize('NFC');
    return PATRONES_SENSIBLES.some((patron) => patron.test(base) || patron.test(ruta)) || (PALABRAS_SENSIBLES.test(base) && !CODIGO_O_DOCUMENTACION.test(base));
}

/** Tipo de secreto que hay dentro del contenido, o `null`. Nunca devuelve el valor. */
export function contenidoSecreto(ruta, texto) {
    if (CLAVE_PRIVADA.test(texto)) return 'clave privada';
    if (!CON_EJEMPLOS.test(ruta) && CLAVE_MARIADB.test(texto)) return 'contraseña de MariaDB';
    if (!CODIGO.test(ruta) && HASH_BCRYPT.test(texto)) return 'huella de contraseña (bcrypt)';
    return null;
}

/** ¿El contenido empieza por la cabecera de git-crypt? */
export function estaCifrado(contenido) {
    return Buffer.isBuffer(contenido) && contenido.subarray(0, CABECERA_GITCRYPT.length).equals(CABECERA_GITCRYPT);
}

/** Rutas declaradas con `filter=git-crypt` en `.gitattributes`. */
export function rutasDeGitattributes(texto) {
    return texto
        .split(/\r?\n/)
        .map((linea) => linea.trim())
        .filter((linea) => linea && !linea.startsWith('#'))
        .map((linea) => linea.split(/\s+/))
        .filter((partes) => partes.includes('filter=git-crypt'))
        .map((partes) => partes[0]);
}

/** Ejecuta git y devuelve la salida como texto. */
function git(args) {
    return execFileSync('git', args, { cwd: RAIZ_REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/** Ejecuta git y devuelve la salida como Buffer. */
function gitBuffer(args) {
    return execFileSync('git', args, { cwd: RAIZ_REPO, maxBuffer: 64 * 1024 * 1024 });
}
/** Blobs (`ruta` → `sha`) del índice. */
function blobsDelIndice() {
    return git(['ls-files', '-s', '-z'])
        .split('\0')
        .filter(Boolean)
        .map((linea) => linea.split('\t'))
        .filter((partes) => partes.length === 2)
        .map(([meta, ruta]) => ({ ruta, sha: meta.split(/\s+/)[1] }));
}

/** Blobs nuevos o cambiados que lista `git diff` o `git log` con `--raw -z`. */
function blobsDeRaw(salida) {
    const partes = salida.split('\0');
    const blobs = new Map();
    let commit = '';

    for (let i = 0; i < partes.length; i++) {
        const parte = partes[i].trim();

        if (/^[0-9a-f]{40,64}$/.test(parte)) commit = parte.slice(0, 8);
        if (!parte.startsWith(':')) continue;

        const [, modo, , sha] = parte.split(' ');
        const ruta = partes[++i];

        if (modo !== '000000' && modo !== '160000' && !blobs.has(sha + ruta)) blobs.set(sha + ruta, { ruta, sha, commit });
    }

    return [...blobs.values()];
}

/** Rutas y tipo de los blobs que llevan un secreto dentro. */
function secretosDentro(blobs) {
    return blobs.map((blob) => ({ ...blob, tipo: contenidoSecreto(blob.ruta, gitBuffer(['cat-file', 'blob', blob.sha]).toString('latin1')) })).filter(({ tipo }) => tipo);
}

/** Problemas de un envío: `entrada` son las líneas que git escribe en la entrada estándar de `pre-push`. */
function problemasDelEnvio(remoto, entrada) {
    const problemas = [];

    for (const linea of entrada.split('\n').filter(Boolean)) {
        const partes = linea.match(/^.+ ([0-9a-f]{40,64}) (\S+) ([0-9a-f]{40,64})$/);

        if (!partes) throw new Error('git ha enviado una referencia que no se entiende');

        const [, local, referencia, enRemoto] = partes;

        if (/^0+$/.test(local)) continue; // Borrar una referencia no publica nada

        if (!/^0+$/.test(enRemoto) && process.env.PERMITIR_FORZADO !== '1' && spawnSync('git', ['merge-base', '--is-ancestor', enRemoto, local], { cwd: RAIZ_REPO }).status !== 0) {
            problemas.push(`Es un envío forzado: ${referencia} perdería commits del remoto`);
        }

        const blobs = blobsDeRaw(git(['log', local, '--not', `--remotes=${remoto}`, '-m', '--root', '--raw', '--no-abbrev', '--no-renames', '-z', '--format=%H%x00']));

        for (const { ruta, commit } of blobsEnClaro(blobs)) problemas.push(`En claro: ${ruta} (commit ${commit})`);
        for (const { ruta, commit, tipo } of secretosDentro(blobs)) problemas.push(`Contiene una ${tipo}: ${ruta} (commit ${commit})`);
    }

    return problemas;
}

/** Revisa una lista de blobs y devuelve los sensibles que están en claro. */
export function blobsEnClaro(blobs) {
    return blobs.filter(({ ruta }) => esSensible(ruta)).filter(({ sha }) => !estaCifrado(gitBuffer(['cat-file', 'blob', sha])));
}

/** Comprueba que las rutas de `.gitattributes` están cifradas según git-crypt. */
function comprobarRutas() {
    const rutaAtributos = path.join(RAIZ_REPO, '.gitattributes');

    if (!fs.existsSync(rutaAtributos)) return ['No existe .gitattributes.'];

    const declaradas = rutasDeGitattributes(fs.readFileSync(rutaAtributos, 'utf8'));

    if (declaradas.length === 0) return ['`.gitattributes` no declara ninguna ruta con filter=git-crypt.'];

    let salida;

    try {
        salida = execFileSync('git-crypt', ['status', '-e'], { cwd: RAIZ_REPO, encoding: 'utf8' });
    } catch {
        return ['No se pudo ejecutar `git-crypt status -e`: el repositorio no está desbloqueado o falta git-crypt.'];
    }

    const cifradas = salida
        .split('\n')
        .map((linea) => linea.trim())
        .filter((linea) => linea.startsWith('encrypted:'))
        .map((linea) => linea.replace('encrypted:', '').trim());

    // Una ruta declarada pero no versionada (por ejemplo, el backup) no puede estar cifrada en
    // el índice: solo se exige cifrado a las rutas que git rastrea.
    const versionadas = new Set(git(['ls-files']).split('\n').filter(Boolean));

    return declaradas
        .filter((ruta) => versionadas.has(ruta))
        .filter((ruta) => !cifradas.includes(ruta))
        .map((ruta) => `Declarada, versionada y no cifrada: ${ruta}`);
}

/** Punto de entrada de la CLI. */
function main(argumentos) {
    const modo = argumentos[0] || '--todo';
    const problemas = [];

    if (modo === '--indice' || modo === '--todo') {
        for (const { ruta } of blobsEnClaro(blobsDelIndice())) {
            problemas.push(`En el índice y en claro: ${ruta}`);
        }

        for (const { ruta, tipo } of secretosDentro(blobsDeRaw(git(['diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '-z'])))) {
            problemas.push(`Contiene una ${tipo}: ${ruta}`);
        }
    }

    if (modo === '--envio') problemas.push(...problemasDelEnvio(argumentos[1], fs.readFileSync(0, 'utf8')));

    if (modo === '--rutas' || modo === '--todo') problemas.push(...comprobarRutas());

    if (problemas.length > 0) {
        console.error('Cifrado: no se puede publicar esto (DC-45, DC-116):');
        for (const problema of problemas) console.error(`  - ${problema}`);
        console.error('Si es un secreto, sácalo del commit o decláralo en .gitattributes para que git-crypt lo cifre, y repite.');
        return 1;
    }

    console.log('Cifrado: correcto (rutas de .gitattributes cifradas y ningún secreto en claro en lo revisado).');
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        process.exit(main(process.argv.slice(2)));
    } catch (error) {
        console.error(`Cifrado: no se pudo verificar (${error.message}).`);
        process.exit(1);
    }
}
