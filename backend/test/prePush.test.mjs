// Ganchos de cifrado (S-41, DC-45, DC-116): envíos reales a un remoto local. Sin red ni base de datos.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CABECERA_GITCRYPT, contenidoSecreto, esSensible } from '../../scripts/comprobar-cifrado.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** Hash bcrypt inventado, con la forma de uno real. */
const HASH = '$2b$10$' + 'Inventado./'.repeat(5).slice(0, 53);
const CLAVE = generateKeyPairSync('ec', { namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

let temporal;
let repo;

const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const enviar = (args, entorno = {}) => spawnSync('git', ['push', ...args], { cwd: repo, encoding: 'utf8', env: { ...process.env, ...entorno } });

function confirmar(nombre, contenido = 'INVENTADO') {
    fs.writeFileSync(path.join(repo, nombre), contenido);
    git('add', '--', nombre);
    git('commit', '-qm', nombre);
}

/** Crea una rama desde main con un commit por fichero y vuelve a main. */
function rama(nombre, ficheros) {
    git('switch', '-qc', nombre, 'main');
    for (const [fichero, contenido] of Object.entries(ficheros)) confirmar(fichero, contenido);
    git('switch', '-q', 'main');
}

function rechaza(args, motivo) {
    const { status, stderr } = enviar(args);
    assert.notEqual(status, 0, `se ha enviado: ${args.join(' ')}`);
    assert.match(stderr, motivo);
}

function acepta(args, entorno) {
    const { status, stderr } = enviar(args, entorno);
    assert.equal(status, 0, stderr);
}

before(() => {
    temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'timon-pre-push-'));
    repo = path.join(temporal, 'repo');
    execFileSync('git', ['init', '-q', '--bare', path.join(temporal, 'remoto.git')]);
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    fs.mkdirSync(path.join(repo, 'scripts/hooks'), { recursive: true });
    fs.copyFileSync(path.join(RAIZ, 'scripts/comprobar-cifrado.mjs'), path.join(repo, 'scripts/comprobar-cifrado.mjs'));
    fs.copyFileSync(path.join(RAIZ, 'scripts/hooks/pre-push'), path.join(repo, 'scripts/hooks/pre-push'));
    fs.chmodSync(path.join(repo, 'scripts/hooks/pre-push'), 0o755);
    git('config', 'user.email', 'prueba@example.test');
    git('config', 'user.name', 'Prueba');
    git('remote', 'add', 'origin', path.join(temporal, 'remoto.git'));
    confirmar('leeme.md');
    acepta(['origin', 'main']);
    git('config', 'core.hooksPath', 'scripts/hooks');
});

after(() => fs.rmSync(temporal, { recursive: true, force: true }));

test('revisa lo que se envía y no la rama abierta', () => {
    rama('mala', { 'x.key': 'INVENTADO' });
    rama('buena', { 'b.md': 'texto' });
    rechaza(['origin', 'mala'], /x\.key/);
    rechaza(['origin', 'buena', 'mala'], /x\.key/);

    git('switch', '-q', 'mala');
    acepta(['origin', 'buena']);
    git('switch', '-q', 'main');
});

test('revisa todos los commits que el remoto no tiene, aunque el secreto se borrara después', () => {
    rama('quitada', { 'y.key': 'INVENTADO' });
    git('switch', '-q', 'quitada');
    git('rm', '-q', 'y.key');
    git('commit', '-qm', 'quita');
    git('switch', '-q', 'main');
    rechaza(['origin', 'quitada'], /y\.key/);
});

test('compara con el remoto y no con main local', () => {
    rama('integrada', { 'z.pem': 'INVENTADO' });
    git('merge', '-q', 'integrada');
    rechaza(['origin', 'integrada'], /z\.pem/);
    git('switch', '-qC', 'main', 'origin/main');
});

test('revisa las etiquetas', () => {
    git('tag', 'v1', 'mala');
    rechaza(['origin', 'v1'], /x\.key/);
});

test('lee los nombres con ñ y tildes', () => {
    rama('enye', { 'contraseña.key': 'INVENTADO' });
    rechaza(['origin', 'enye'], /contraseña\.key/);
});

test('acepta un secreto cifrado y el borrado de una rama remota', () => {
    rama('cifrada', { 'x.key': Buffer.concat([CABECERA_GITCRYPT, Buffer.from('datos')]) });
    acepta(['origin', 'cifrada']);

    // Borrar no publica nada, aunque la rama abierta tenga un secreto.
    git('switch', '-q', 'mala');
    acepta(['origin', '--delete', 'cifrada']);
    git('switch', '-q', 'main');
});

test('rechaza un envío forzado salvo con PERMITIR_FORZADO=1', () => {
    rama('forzada', { 'f.md': 'uno' });
    acepta(['origin', 'forzada']);
    git('switch', '-q', 'forzada');
    git('commit', '-q', '--amend', '-m', 'otro');
    git('switch', '-q', 'main');
    rechaza(['origin', '+forzada'], /envío forzado/);
    assert.notEqual(enviar(['origin', '+forzada'], { PERMITIR_FORZADO: '0' }).status, 0);
    acepta(['origin', '+forzada'], { PERMITIR_FORZADO: '1' });
});

test('rechaza si no puede verificar', () => {
    const script = path.join(repo, 'scripts/comprobar-cifrado.mjs');
    const cero = '0'.repeat(40);

    for (const entrada of ['línea sin sentido\n', `refs/heads/a ${'1'.repeat(40)} refs/heads/a ${cero}\n`]) {
        assert.equal(spawnSync(process.execPath, [script, '--envio', 'origin'], { cwd: repo, input: entrada }).status, 1, entrada);
    }
    assert.equal(spawnSync(process.execPath, [script, '--envio', 'origin'], { cwd: repo, input: '' }).status, 0);
});

test('rechaza una clave privada dentro de un fichero con nombre normal, al enviar y al confirmar', () => {
    rama('con-clave', { 'notas.md': 'Mis notas\n' + CLAVE.privateKey });
    rechaza(['origin', 'con-clave'], /clave privada: notas\.md/);

    const indice = () => spawnSync(process.execPath, ['scripts/comprobar-cifrado.mjs', '--indice'], { cwd: repo, encoding: 'utf8' });

    assert.equal(indice().status, 0);
    fs.writeFileSync(path.join(repo, 'año.txt'), CLAVE.privateKey);
    git('add', '--', 'año.txt');
    const { status, stderr } = indice();
    git('rm', '-q', '--cached', 'año.txt');
    assert.equal(status, 1);
    assert.match(stderr, /clave privada: año\.txt/);
    assert.ok(!stderr.includes(CLAVE.privateKey.split('\n')[1]), 'el mensaje muestra la clave');
});

test('rechaza un hash bcrypt fuera del código, al enviar y al confirmar (S-42)', () => {
    rama('con-hash', { 'usuarios.txt': `1,prueba,${HASH}\n` });
    rechaza(['origin', 'con-hash'], /huella de contraseña \(bcrypt\): usuarios\.txt/);

    fs.writeFileSync(path.join(repo, 'tabla.sql'), `INSERT INTO users VALUES (1, 'prueba', '${HASH}');\n`);
    git('add', '--', 'tabla.sql');
    const { status, stderr } = spawnSync(process.execPath, ['scripts/comprobar-cifrado.mjs', '--indice'], { cwd: repo, encoding: 'utf8' });
    git('rm', '-q', '--cached', 'tabla.sql');
    assert.equal(status, 1);
    assert.match(stderr, /huella de contraseña \(bcrypt\): tabla\.sql/);
    assert.ok(!stderr.includes(HASH), 'el mensaje muestra el hash');
});

test('contenidoSecreto reconoce un hash bcrypt completo solo fuera del código (S-42)', () => {
    for (const ruta of ['a.txt', 'a.csv', 'a.json', 'a.md', 'a.sql', 'backend/src/db/migrations/x.sql', 'sin-extension']) assert.equal(contenidoSecreto(ruta, `x ${HASH} y`), 'huella de contraseña (bcrypt)', ruta);
    for (const version of ['$2a$', '$2x$', '$2y$']) assert.equal(contenidoSecreto('a.txt', HASH.replace('$2b$', () => version)), 'huella de contraseña (bcrypt)', version);
    for (const ruta of ['a.mjs', 'a.cjs', 'a.js', 'a.ts', 'a.vue']) assert.equal(contenidoSecreto(ruta, HASH), null, ruta);
    // Una mención del prefijo o un hash cortado no cuentan.
    for (const texto of ['Los hash empiezan por $2b$10$', HASH.slice(0, -1)]) assert.equal(contenidoSecreto('a.md', texto), null, texto);
});

test('contenidoSecreto distingue el secreto de su mención', () => {
    const cabecera = '-----BEGIN ' + 'PRIVATE KEY-----';
    const alta = "CREATE USER 'timon' IDENTIFIED " + "BY 'Inventada123'";

    assert.equal(contenidoSecreto('a.txt', CLAVE.privateKey), 'clave privada');
    assert.equal(contenidoSecreto('a.json', JSON.stringify({ clave: CLAVE.privateKey })), 'clave privada');
    assert.equal(contenidoSecreto('a.txt', CLAVE.publicKey), null);
    assert.equal(contenidoSecreto('a.md', `No subas ${cabecera} a git`), null);
    // Con cabeceras (clave cifrada antigua) también cuenta, y una entrada preparada no la vuelve exponencial.
    assert.equal(contenidoSecreto('a.txt', `${cabecera}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\n${'A'.repeat(64)}`), 'clave privada');
    const inicio = performance.now();
    assert.equal(contenidoSecreto('a.txt', `${cabecera}\n${'a: '.repeat(5000)}!`), null);
    assert.ok(performance.now() - inicio < 1000);
    assert.equal(contenidoSecreto('alta.sql', alta), 'contraseña de MariaDB');
    assert.equal(contenidoSecreto('alta.sql', alta.replace('Inventada123', '${clave}')), null);
    for (const ruta of ['README.md', 'backend/test/x.mjs', 'e2e/x.mjs', 'backend/src/db/migrations/x.sql']) assert.equal(contenidoSecreto(ruta, alta), null, ruta);
});

test('esSensible reconoce más nombres y no marca código ni documentación', () => {
    const secretos = ['X.KEY', 'backend/.ENV', '.db_password', 'db_password.txt', 'credenciales.json', 'id_ed25519', 'c.p12', '.npmrc', '.pgpass', 'contrasen\u0303a.txt', 'DB_estructura.txt', 'dump.sql', 'volcado-2026.txt', 'datos.bak'];
    const normales = ['password.mjs', 'TokenPassword.md', 'cambio-password.vue', 'volcados.md', 'backup.sh', 'passwordless.txt', 'backend/src/db/migrations/0001_baseline.sql', 'src/assets/llave.svg'];

    assert.deepEqual(
        secretos.filter((r) => !esSensible(r)),
        []
    );
    assert.deepEqual(normales.filter(esSensible), []);
});
