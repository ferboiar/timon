#!/usr/bin/env node
// Guardarraíles de Timón (00-timon-obligatorio) para Claude Code: PreToolUse sobre Bash.
// Exit 2 bloquea la orden y el mensaje de stderr llega al agente. Es una barrera de mejor
// esfuerzo sobre el texto de la orden: no sustituye a las reglas.
let entrada = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (parte) => (entrada += parte));
process.stdin.on('end', () => {
    let orden = '';
    try {
        orden = JSON.parse(entrada)?.tool_input?.command ?? '';
    } catch {
        console.error('Bloqueado: no se pudo leer la entrada del hook.');
        process.exit(2);
    }
    const inicio = '(^|[;&|(\\s])';
    const lectores = 'cat|less|more|head|tail|grep|egrep|rg|sed|awk|cut|nl|xxd|od|strings|base64|bat|cp|mv|source';
    const bloqueos = [
        [new RegExp(inicio + 'git\\s+add\\s+(--\\s+)?(-A|--all|\\.)(\\s|$)'), 'Nunca git add -A ni git add .: usa npm run iter:cierre -- <tema> --ficheros a,b,c.'],
        [new RegExp(inicio + 'git\\s+reset\\s+--hard(\\s|$)'), 'git reset --hard solo con petición expresa del usuario.'],
        [new RegExp(inicio + 'git\\s+clean(\\s|$)'), 'git clean solo con petición expresa del usuario.'],
        [new RegExp(inicio + 'git\\s+push\\b[^;&|]*(--force\\b|--force-with-lease\\b|\\s-f(\\s|$))'), 'push --force solo con petición expresa del usuario.'],
        [new RegExp(inicio + 'git-crypt\\s+lock(\\s|$)'), 'No ejecutes git-crypt lock.'],
        [new RegExp('(?=.*\\.db_connection)(?=.*' + inicio + '(' + lectores + ')\\s)'), 'No se abren las credenciales de .db_connection.']
    ];
    for (const [patron, mensaje] of bloqueos) {
        if (patron.test(orden)) {
            console.error('Bloqueado por las reglas de Timón: ' + mensaje);
            process.exit(2);
        }
    }
    process.exit(0);
});
