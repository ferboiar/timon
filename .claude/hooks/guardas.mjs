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
    // git con sus opciones globales: git -C ruta, git -c clave=valor, git --no-pager.
    const git = inicio + 'git(?:\\s+(?:-[Cc]\\s+\\S+|-(?![Cc]\\s)\\S+))*\\s+';
    const fin = '(?=[\\s;&|)]|$)';
    const resto = '[^;&|\\n]*'; // Solo la misma orden, no la siguiente.
    // Sin textos incrustados, líneas partidas ni comillas: mencionar --no-verify en un mensaje no es usarlo.
    const sinTextos = orden
        .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2(?=\s|\)|$)/g, 'Q')
        .replace(/\\\n/g, ' ')
        .replace(/'[^']*'|"(?:\\[\s\S]|[^"\\])*"/g, 'Q');
    const ganchos = 'No te saltes ni desactives los ganchos de git: comprueban el cifrado y el lint. Si el usuario lo pide, que lo ejecute en su terminal.';
    const lectores = 'cat|less|more|head|tail|grep|egrep|rg|sed|awk|cut|nl|xxd|od|strings|base64|bat|cp|mv|source';
    const bloqueos = [
        [new RegExp(git + 'add\\s+(--\\s+)?(-A|--all|\\.)(\\s|$)'), 'Nunca git add -A ni git add .: usa npm run iter:cierre -- <tema> --ficheros a,b,c.'],
        [new RegExp(git + 'reset\\s+--hard(\\s|$)'), 'git reset --hard solo con petición expresa del usuario.'],
        [new RegExp(git + 'clean(\\s|$)'), 'git clean solo con petición expresa del usuario.'],
        [new RegExp(git + 'push\\b[^;&|]*(--force\\b|--force-with-lease\\b|\\s-f(\\s|$))'), 'push --force solo con petición expresa del usuario.'],
        [/PERMITIR_FORZADO/, 'PERMITIR_FORZADO es solo del propietario (DC-116).'],
        [new RegExp(inicio + 'git-crypt\\s+lock(\\s|$)'), 'No ejecutes git-crypt lock.'],
        [new RegExp('(?=.*\\.db_connection)(?=.*' + inicio + '(' + lectores + ')\\s)'), 'No se abren las credenciales de .db_connection.']
    ];
    const bloqueosSinTextos = [
        [new RegExp(git + 'push\\b' + resto + '\\s\\+\\S'), 'push con +rama es un push --force: solo con petición expresa del usuario.'],
        [new RegExp(git + 'commit\\b' + resto + '\\s(--no-veri\\w*|-[aeiopqsvz]*n\\w*)' + fin), ganchos],
        [new RegExp(git + 'push\\b' + resto + '\\s--no-veri\\w*' + fin), ganchos], // En push, -n solo simula.
        [new RegExp(inicio + 'git\\b' + resto + '\\s-c\\s+core\\.hooksPath', 'i'), ganchos],
        [new RegExp(git + 'config\\b' + resto + '\\s(--unset(-all)?|unset)\\s' + resto + 'core\\.hooksPath', 'i'), ganchos],
        // Leerlo y activarlo con scripts/hooks se permite; cualquier otro valor los desactiva.
        [new RegExp(git + 'config\\b' + resto + '\\score\\.hooksPath[^\\S\\n]+(?!scripts/hooks' + fin + '|\\d*[<>])[^\\s;&|)#]', 'i'), ganchos]
    ];
    for (const [patron, mensaje, texto] of [...bloqueos.map((b) => [...b, orden]), ...bloqueosSinTextos.map((b) => [...b, sinTextos])]) {
        if (patron.test(texto)) {
            console.error('Bloqueado por las reglas de Timón: ' + mensaje);
            process.exit(2);
        }
    }
    process.exit(0);
});
