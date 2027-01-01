// F-47 y F-48: guarda estática de las rutas y módulos de datos incluidos. No necesita base de datos.
// Es complementaria: no sustituye a las pruebas unitarias ni a las de interfaz.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';

/** Rutas incluidas en F-47 y F-48. */
const RUTAS = ['cuentas', 'ahorros', 'categorias', 'recibos', 'users', 'conexionDB', 'mantenimientoDB', 'anticipos', 'ajustes'];

/** Módulos de datos y utilidades que construyen mensajes visibles. */
const MODULOS = [
    'backend/src/db/db_utilsUsers.mjs',
    'backend/src/db/db_utilsAdv.mjs',
    'backend/src/db/db_utilsConn.mjs',
    'backend/src/db/db_maintenance.mjs',
    'backend/src/db/db_ajustes.mjs',
    'backend/src/utils/parametros.mjs',
    'backend/src/utils/catalogoErrores.mjs',
    'backend/src/utils/validacionAhorros.mjs',
    'backend/src/utils/validacionTexto.mjs',
    'backend/src/utils/validacionFechaDecimal.mjs',
    'backend/src/utils/validacionCategorias.mjs',
    'backend/src/utils/validacionAnticipos.mjs'
];

/** Prefijos técnicos que ya no deben aparecer en ninguna respuesta. */
const PREFIJOS = [
    'Error al insertar o actualizar la cuenta: ',
    'Error al insertar o actualizar el ahorro: ',
    'Error al insertar o actualizar el movimiento: ',
    'Error al insertar o actualizar la categoría: ',
    'Error al insertar o actualizar el recibo: ',
    'API. '
];

/** Textos prohibidos dentro de un mensaje visible. */
const CADENAS_PROHIBIDAS = [
    [/ER_[A-Z_]{3,}/, 'código del motor ER_*'],
    [/\b(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ECONNRESET|ENOENT|EACCES|ENOSPC)\b/, 'código del sistema'],
    [/PROTOCOL_CONNECTION_LOST/, 'código del sistema'],
    [/\b(errno|sqlMessage|sqlState|stack|stderr)\b/, 'término técnico'],
    [/\b(SELECT|INSERT|UPDATE|DELETE FROM|DROP TABLE|CREATE TABLE)\b/, 'sentencia SQL'],
    [/\b(users|users_style_preferences|anticipos_pagos|ajustes_sistema|fechas_cargo|recibos_historico|categorias)\b/, 'nombre de tabla'],
    [/\.db_connection/, 'ruta de fichero'],
    [/\/workspaces/, 'ruta del contenedor'],
    [/^Error en la operación\.?$/, 'mensaje vacío de contenido'],
    [/^Datos inválidos\.?$/, 'mensaje vacío de contenido']
];

function leer(relativa) {
    return fs.readFileSync(new URL('../../' + relativa, import.meta.url), 'utf8');
}

function leerRuta(nombre) {
    return leer('backend/src/routes/' + nombre + '.mjs');
}

/** Líneas que responden al cliente (se excluyen las trazas de consola). */
function lineasDeRespuesta(texto) {
    return texto
        .split('\n')
        .filter((linea) => !linea.includes('console.'))
        .filter((linea) => /\bres\.(status|json|send)\b/.test(linea));
}

/**
 * Mensajes que puede llegar a ver una persona: los que se lanzan como error de negocio,
 * los que se devuelven en el campo `error`/`message` y los que devuelve el catálogo.
 */
function mensajesVisibles(texto) {
    const mensajes = [];
    const patrones = [
        /ErrorDeNegocio\(\s*'([^']+)'/g,
        /errorHttp\(\s*\d+\s*,\s*'([^']+)'/g,
        /(?:^|[{,]\s*)(?:message|error):\s*'([^']+)'/gm,
        /return '([^']{15,})'/g
    ];

    for (const patron of patrones) {
        for (const coincidencia of texto.matchAll(patron)) {
            mensajes.push(coincidencia[1]);
        }
    }

    return mensajes;
}

/** Comentarios, cadenas y expresiones regulares; una barra solo abre expresión donde no puede ser una división (O-46). */
const NO_ES_CODIGO = /\/\*[\s\S]*?\*\/|\/\/.*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|(?<=(?:[(,=:[!&|?{;>]|\breturn)\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/g;

/** Incumplimientos de la guarda O-44 sobre el texto de validacionAhorros.mjs. */
function incumplimientosValidacionAhorros(texto) {
    const problemas = [];
    for (const nombre of ['esTextoBienFormado', 'longitudCaracteres', 'normalizarTextoIdentificativo']) {
        const importacion = new RegExp("import\\s*\\{[^}]*\\b" + nombre + "\\b[^}]*\\}\\s*from\\s*'\\./validacionTexto\\.mjs';");
        if (!importacion.test(texto)) problemas.push('no importa ' + nombre + ' de validacionTexto.mjs');
    }
    const cuerpo = texto
        .replace(NO_ES_CODIGO, ' ')
        .split('\n')
        .filter((linea) => !/^\s*import\b/.test(linea))
        .join('\n');
    if (/function\s+longitudCaracteres\s*\(/.test(cuerpo)) problemas.push('define una medida de longitud local');
    if (cuerpo.includes('Array.from(')) problemas.push('mide la longitud con Array.from');
    if (cuerpo.includes('isWellFormed')) problemas.push('usa isWellFormed directamente');
    if (/\.trim\(\)\s*\.toLowerCase\(\)|\.toLowerCase\(\)\s*\.trim\(\)/.test(cuerpo)) problemas.push('duplica la normalización DC-31');
    if (!/\blongitudCaracteres\s*\(/.test(cuerpo)) problemas.push('no usa la medida común');
    if (!/\besTextoBienFormado\s*\(/.test(cuerpo)) problemas.push('no usa la comprobación común');
    if (!/\bnormalizarTextoIdentificativo\s*\(/.test(cuerpo)) problemas.push('no delega la normalización');
    return problemas;
}

describe('rutas incluidas en F-47 y F-48', () => {
    for (const nombre of RUTAS) {
        test(`${nombre}.mjs no responde con details: error.stack ni prefijos técnicos`, () => {
            const texto = leerRuta(nombre);

            assert.equal(texto.includes('details: error.stack'), false, 'queda details: error.stack');
            for (const prefijo of PREFIJOS) {
                assert.equal(texto.includes(prefijo), false, `queda el prefijo «${prefijo}»`);
            }
        });

        test(`${nombre}.mjs no devuelve error.message directamente al cliente`, () => {
            const sospechosas = lineasDeRespuesta(leerRuta(nombre)).filter((linea) => linea.includes('error.message'));
            assert.deepEqual(sospechosas, [], `respuestas con error.message: ${sospechosas.join(' | ')}`);
        });

        test(`${nombre}.mjs usa la utilidad compartida`, () => {
            const texto = leerRuta(nombre);
            assert.equal(texto.includes('responderError'), true, 'no usa responderError');
            assert.equal(/function responderError/.test(texto), false, 'define su propia responderError');
        });
    }

    test('mantenimientoDB.mjs ya no clasifica el fallo por el texto del mensaje', () => {
        const texto = leerRuta('mantenimientoDB');
        assert.equal(texto.includes("includes('fichero no parece ser un volcado')"), false);
        assert.equal(texto.includes('error.message.includes'), false);
    });

    test('cuentas.mjs conserva el 409 del IBAN sin doble respuesta', () => {
        const texto = leerRuta('cuentas');
        assert.equal(texto.includes("error.codigo === 'IBAN_DUPLICADO'"), true, 'no comprueba el código de negocio');
        assert.equal(texto.includes('return res.status(409)'), false, 'queda una respuesta propia del 409');
    });
});

describe('F-42, F-43: validación antes de la base', () => {
    test('cuentas, ahorros y categorías validan la lista de borrado', () => {
        for (const [ruta, nombre] of [['cuentas', 'accounts'], ['ahorros', 'savings'], ['categorias', 'categoriaIds']]) {
            const texto = leerRuta(ruta);
            assert.equal(texto.includes('leerListaEnterosPositivos'), true, ruta);
            assert.equal(texto.includes(nombre), true, ruta);
        }
    });

    test('usuarios valida alta, edición y contraseña en un módulo compartido', () => {
        const texto = leerRuta('users');
        assert.equal(texto.includes('validarAltaUsuario'), true);
        assert.equal(texto.includes('validarEdicionUsuario'), true);
        assert.equal(texto.includes('validarCambioPassword'), true);
    });

    test('ahorros y db_utilsSav invocan las validaciones de ahorros y movimientos (F-66)', () => {
        const dbSav = leer('backend/src/db/db_utilsSav.mjs');
        for (const texto of [leerRuta('ahorros'), dbSav]) {
            const cuerpo = texto
                .split('\n')
                .filter((linea) => !/^\s*import\b/.test(linea))
                .join('\n');
            assert.match(cuerpo, /\bvalidarAhorro\s*\(/);
            assert.match(cuerpo, /\bvalidarMovimientoAhorro\s*\(/);
        }
        const idxPush = dbSav.indexOf('async function pushSaving');
        const tramoPush = dbSav.slice(idxPush);
        const idxVal = tramoPush.indexOf('validarAhorro(');
        const idxConn = tramoPush.indexOf('getConnection(');
        assert.ok(idxVal !== -1 && idxConn !== -1 && idxVal < idxConn, 'validarAhorro debe ejecutarse antes de getConnection en pushSaving');
    });

    test('O-44: validacionAhorros usa validacionTexto.mjs y no duplica la medida ni la normalización DC-31', () => {
        assert.deepEqual(incumplimientosValidacionAhorros(leer('backend/src/utils/validacionAhorros.mjs')), []);
    });

    test('O-44: la guarda no se activa por comentarios ni cadenas y sí por una medida local', () => {
        const conComentario = [
            "import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';",
            '// Antes se usaba Array.from(texto).length, texto.isWellFormed() y x.trim().toLowerCase()',
            '/* Array.from( isWellFormed( .trim().toLowerCase() */',
            "const texto = 'Array.from(x) isWellFormed .trim().toLowerCase()';",
            'longitudCaracteres(esTextoBienFormado(normalizarTextoIdentificativo(x)));'
        ].join('\n');
        assert.deepEqual(incumplimientosValidacionAhorros(conComentario), []);

        const conMedidaLocal = [
            "import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';",
            'function longitudCaracteres(texto) { return Array.from(texto).length; }',
            'longitudCaracteres(esTextoBienFormado(normalizarTextoIdentificativo(x)));'
        ].join('\n');
        assert.deepEqual(incumplimientosValidacionAhorros(conMedidaLocal), ['define una medida de longitud local', 'mide la longitud con Array.from']);
    });

    test('O-46: la guarda no se pierde con una expresión regular y ve la normalización en los dos órdenes', () => {
        const con = (...lineas) =>
            incumplimientosValidacionAhorros(
                ["import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';", ...lineas, 'longitudCaracteres(esTextoBienFormado(normalizarTextoIdentificativo(x)));'].join('\n')
            );
        const medida = ['mide la longitud con Array.from'];

        assert.deepEqual(con("const a = /[//]/; const y = Array.from('a').length;"), medida);
        assert.deepEqual(con("const b = /'/; const y = Array.from('a').length;"), medida);
        assert.deepEqual(con("const b = /'/;", "const y = Array.from('a').length;"), medida);
        assert.deepEqual(con('const c = total / 2; const y = Array.from(x).length / 2;'), medida, 'una división no es una expresión regular');
        assert.deepEqual(con('const d = /Array.from(x)/.test(x);'), [], 'lo que va dentro de una expresión regular no es código');
        assert.deepEqual(con('return v.toLowerCase().trim();'), ['duplica la normalización DC-31']);
    });

    test('db_utilsCats valida antes de getConnection y retira rescate ER_DATA_TOO_LONG y Sin nombre (F-69)', () => {
        const texto = leer('backend/src/db/db_utilsCats.mjs');
        const cuerpo = texto
            .split('\n')
            .filter((linea) => !/^\s*import\b/.test(linea))
            .join('\n');

        assert.match(cuerpo, /\bvalidarCategoria\s*\(/);
        assert.match(cuerpo, /\bnormalizarNombreCategoria\s*\(/);
        assert.equal(texto.includes('campoDemasiadoLargo'), false, 'no debe quedar campoDemasiadoLargo');
        assert.equal(texto.includes('mensajeDeCategoriaDemasiadoLarga'), false, 'no debe quedar mensajeDeCategoriaDemasiadoLarga');
        assert.equal(texto.includes('Sin nombre'), false, 'no debe quedar el código muerto Sin nombre');

        const idxPush = texto.indexOf('async function pushCategoria');
        const tramoPush = texto.slice(idxPush);
        const idxVal = tramoPush.indexOf('validarCategoria(');
        const idxConn = tramoPush.indexOf('getConnection(');
        assert.ok(idxVal !== -1 && idxConn !== -1 && idxVal < idxConn, 'validarCategoria debe ejecutarse antes de getConnection en pushCategoria');
    });

    test('db_utilsAcc valida antes de getConnection e invoca normalizarNombreCuenta e normalizarIbanCuenta (F-69)', () => {
        const texto = leer('backend/src/db/db_utilsAcc.mjs');
        const cuerpo = texto
            .split('\n')
            .filter((linea) => !/^\s*import\b/.test(linea))
            .join('\n');

        assert.match(cuerpo, /\bvalidarCuenta\s*\(/);
        assert.match(cuerpo, /\bnormalizarNombreCuenta\s*\(/);
        assert.match(cuerpo, /\bnormalizarIbanCuenta\s*\(/);

        const idxPush = texto.indexOf('async function pushAccount');
        const tramoPush = texto.slice(idxPush);
        const idxVal = tramoPush.indexOf('validarCuenta(');
        const idxConn = tramoPush.indexOf('getConnection(');
        assert.ok(idxVal !== -1 && idxConn !== -1 && idxVal < idxConn, 'validarCuenta debe ejecutarse antes de getConnection en pushAccount');
    });

    test('cuentas.mjs lee el id y valida todos los campos en la ruta antes de pushAccount (F-73, F-74)', () => {
        const texto = leerRuta('cuentas');
        const inicio = texto.indexOf("router.post('/'");
        const fin = texto.indexOf('router.delete(', inicio);
        const tramo = texto.slice(inicio, fin);
        const idxAutorizar = tramo.indexOf('autorizar(');
        const idxId = tramo.indexOf('leerEnteroPositivo(');
        const idxValidar = tramo.indexOf('validarCuenta(');
        const idxPush = tramo.indexOf('pushAccount(');
        assert.ok(idxAutorizar !== -1 && idxId !== -1 && idxValidar !== -1 && idxPush !== -1, 'faltan llamadas en el POST de cuentas');
        assert.ok(idxAutorizar < idxId && idxId < idxValidar && idxValidar < idxPush, 'orden: autorizar -> leerEnteroPositivo -> validarCuenta -> pushAccount');
        assert.match(tramo, /validarCuenta\(\{\s*nombre,\s*iban,\s*tipo,\s*saldo_actual,\s*activa,\s*descripcion\s*\}\)/);
    });

    test('db_utilsAcc comprueba la existencia con SELECT previo y responde 404 antes del UPDATE (F-73)', () => {
        const texto = leer('backend/src/db/db_utilsAcc.mjs');
        const inicio = texto.indexOf('async function pushAccount');
        const tramo = texto.slice(inicio);
        const idxSelect = tramo.indexOf('SELECT id FROM cuentas WHERE id = ?');
        const idxUpdate = tramo.indexOf('UPDATE cuentas SET');
        assert.ok(idxSelect !== -1 && idxUpdate !== -1 && idxSelect < idxUpdate, 'el SELECT de existencia debe ir antes del UPDATE');
        assert.match(texto, /ErrorDeNegocio\('Cuenta con ID ' \+ id \+ ' no encontrada', 404\)/);
        assert.match(tramo, /validarCuenta\(\{\s*nombre,\s*iban,\s*tipo,\s*saldo_actual,\s*activa,\s*descripcion\s*\}\)/);
    });

    test('pushRecibo valida al inicio, antes de getValidValues y getConnection (F-69, F-75)', () => {
        const texto = leer('backend/src/db/db_utils.mjs');
        const cuerpo = texto
            .split('\n')
            .filter((linea) => !/^\s*import\b/.test(linea))
            .join('\n');

        assert.match(cuerpo, /\bvalidarRecibo\s*\(/);
        assert.match(cuerpo, /\bnormalizarConceptoRecibo\s*\(/);
        assert.equal(texto.includes('El concepto debe ser una cadena de texto de máximo 30 caracteres.'), false);

        const idxPush = texto.indexOf('async function pushRecibo');
        const tramoPush = texto.slice(idxPush);
        const idxVal = tramoPush.indexOf('validarRecibo(');
        const idxValidValues = tramoPush.indexOf('getValidValues(');
        const idxConn = tramoPush.indexOf('getConnection(');
        assert.ok(idxVal !== -1 && idxValidValues !== -1 && idxVal < idxValidValues, 'validarRecibo debe ejecutarse antes de getValidValues');
        assert.ok(idxConn !== -1 && idxVal < idxConn, 'validarRecibo debe ejecutarse antes de getConnection');
    });

    test('db_utilsAdv valida al inicio de pushAdvance, pushPago y sustituirPago, dentro del try y antes de enTransaccion (F-69)', () => {
        const texto = leer('backend/src/db/db_utilsAdv.mjs');
        const cuerpo = texto
            .split('\n')
            .filter((linea) => !/^\s*import\b/.test(linea))
            .join('\n');

        assert.match(cuerpo, /\bvalidarAnticipo\s*\(/);
        assert.match(cuerpo, /\bvalidarPago\s*\(/);
        assert.match(cuerpo, /\bnormalizarConceptoAnticipo\s*\(/);
        assert.equal(texto.includes("typeof concepto === 'string' ? concepto.trim().toLowerCase() : concepto"), false, 'queda la normalización inline');

        for (const [nombre, validador] of [
            ['pushAdvance', 'validarAnticipo('],
            ['pushPago', 'validarPago('],
            ['sustituirPago', 'validarSustitucionPago(']
        ]) {
            const inicio = texto.indexOf('async function ' + nombre + '(');
            const fin = texto.indexOf('\nasync function ', inicio + 10);
            const tramo = texto.slice(inicio, fin === -1 ? undefined : fin);
            const idxTry = tramo.indexOf('try {');
            const idxVal = tramo.indexOf(validador);
            const idxTx = tramo.indexOf('enTransaccion(');
            assert.ok(idxTry !== -1 && idxVal !== -1 && idxTx !== -1, nombre + ': faltan try, validación o enTransaccion');
            assert.ok(idxTry < idxVal && idxVal < idxTx, nombre + ': la validación debe ir dentro del try y antes de enTransaccion');
            assert.equal(tramo.slice(idxTx).includes('validarAnticipo('), false, nombre + ': validarAnticipo no puede ir después de enTransaccion');
            assert.equal(/validar(?:Sustitucion)?Pago\(|validarPeriodicidadAnticipo\(/.test(tramo.slice(idxTx)), false, nombre + ': los validadores no pueden ir después de enTransaccion');
        }
    });

    test('anticipos.mjs valida todos los campos en la ruta antes de consultar el registro (F-76, DC-91)', () => {
        const texto = leerRuta('anticipos');
        for (const [ruta, validador, registro] of [
            ["router.post('/',", 'validarAnticipo,', 'registroDeAnticipo('],
            ["router.post('/pagos',", 'validarPago,', 'registroDePago('],
            ["router.post('/pagos/:id/sustituir',", 'validarSustitucionPago,', 'registroDePago(']
        ]) {
            const tramo = texto.slice(texto.indexOf(ruta), texto.indexOf('responderError(', texto.indexOf(ruta)));
            const orden = ['autorizar(', validador, registro].map((x) => tramo.indexOf(x));
            assert.ok(orden[0] !== -1 && orden[0] < orden[1] && orden[1] < orden[2], ruta + ' orden: autorizar -> validador -> registro');
        }
    });

    test('F-72: la sustitución valida la fecha con esFechaCalendarioISO, sin Date.parse', () => {
        const texto = leer('backend/src/db/db_utilsAdv.mjs');
        assert.equal(texto.includes('Date.parse'), false, 'db_utilsAdv no debe usar Date.parse para la fecha');
        const validador = leer('backend/src/utils/validacionAnticipos.mjs');
        assert.equal(validador.includes('Date.parse'), false);
        assert.match(validador, /\besFechaCalendarioISO\(/);
    });

    test('O-40: Ahorros, Anticipos, Cuentas y Recibos usan las primitivas de validacionFechaDecimal.mjs y no conservan copias', () => {
        const comun = leer('backend/src/utils/validacionFechaDecimal.mjs');
        assert.match(comun, /export function esFechaCalendarioISO\s*\(/);
        assert.match(comun, /export function validarDecimal\s*\(/);
        for (const [fichero, primitivas] of [
            ['backend/src/utils/validacionAhorros.mjs', ['esFechaCalendarioISO', 'validarDecimal']],
            ['backend/src/utils/validacionCuentas.mjs', ['validarDecimal']],
            ['backend/src/utils/validacionRecibos.mjs', ['esFechaCalendarioISO', 'validarDecimal']],
            ['backend/src/db/db_utilsAdv.mjs', []],
            ['backend/src/utils/validacionAnticipos.mjs', ['esFechaCalendarioISO', 'validarDecimal']]
        ]) {
            const texto = leer(fichero);
            for (const nombre of primitivas) {
                assert.match(texto, new RegExp("import \\{[^}]*\\b" + nombre + "\\b[^}]*\\} from '[^']*/validacionFechaDecimal\\.mjs';"), fichero + ': ' + nombre);
            }
            assert.equal(/function\s+(?:esFechaCalendarioISO|validarDecimal)|PATRON_(?:DECIMAL|FECHA_ISO)\b|Date\.UTC\s*\(/.test(texto), false, fichero + ': conserva una copia local');
        }
    });

    test('C1: guarda estática de escrituras SQL sobre tablas con texto validado (F-69)', () => {
        const escritoresAutorizados = {
            categorias: { ficheros: ['backend/src/db/db_utilsCats.mjs'], validador: /\bvalidarCategoria\s*\(/ },
            ahorros: { ficheros: ['backend/src/db/db_utilsSav.mjs'], validador: /\bvalidarAhorro\s*\(/ },
            ahorros_movimientos: { ficheros: ['backend/src/db/db_utilsSav.mjs'], validador: /\bvalidarMovimientoAhorro\s*\(/ },
            cuentas: { ficheros: ['backend/src/db/db_utilsAcc.mjs'], validador: /\bvalidarCuenta\s*\(/ },
            recibos: { ficheros: ['backend/src/db/db_utils.mjs'], validador: /\bvalidarRecibo\s*\(/ },
            anticipos: { ficheros: ['backend/src/db/db_utilsAdv.mjs'], validador: /\bvalidarAnticipo\s*\(/ },
            anticipos_pagos: { ficheros: ['backend/src/db/db_utilsAdv.mjs'], validador: /\bvalidarPago\s*\(/ }
        };
        const ficherosSrc = fs
            .readdirSync(new URL('../src/db', import.meta.url))
            .filter((f) => f.endsWith('.mjs'))
            .map((f) => 'backend/src/db/' + f);

        const patronSql = /(?:INSERT\s+INTO|UPDATE)\s+`?(categorias|ahorros|ahorros_movimientos|cuentas|recibos|anticipos|anticipos_pagos)`?/gi;
        for (const fichero of ficherosSrc) {
            const texto = leer(fichero);
            const cuerpo = texto
                .split('\n')
                .filter((linea) => !/^\s*import\b/.test(linea))
                .join('\n');
            for (const m of texto.matchAll(patronSql)) {
                const tabla = m[1].toLowerCase();
                const regla = escritoresAutorizados[tabla];
                assert.ok(
                    regla.ficheros.includes(fichero),
                    `Escritura SQL no autorizada sobre ${tabla} en ${fichero}`
                );
                if (regla.validador) {
                    assert.match(cuerpo, regla.validador, `${fichero} escribe en ${tabla} y debe invocar ${regla.validador}`);
                }
            }
        }
    });
});

describe('mensajes visibles (F-48)', () => {
    const ficheros = [...RUTAS.map((nombre) => 'backend/src/routes/' + nombre + '.mjs'), ...MODULOS];

    test('ningún mensaje visible contiene códigos, SQL, tablas ni rutas', () => {
        const problemas = [];

        for (const fichero of ficheros) {
            for (const mensaje of mensajesVisibles(leer(fichero))) {
                for (const [patron, etiqueta] of CADENAS_PROHIBIDAS) {
                    if (patron.test(mensaje)) problemas.push(`${fichero}: «${mensaje}» contiene ${etiqueta}`);
                }
            }
        }

        assert.deepEqual(problemas, []);
    });

    test('no queda el texto genérico que se retiró', () => {
        const prohibido = 'No se ha podido completar la operación por un problema del servidor';

        for (const fichero of ficheros) {
            assert.equal(leer(fichero).includes(prohibido), false, `${fichero} conserva el texto genérico retirado`);
        }
    });

    test('los mensajes de negocio superan una longitud mínima', () => {
        for (const fichero of MODULOS) {
            for (const mensaje of mensajesVisibles(leer(fichero))) {
                assert.ok(mensaje.trim().length >= 10, `${fichero}: mensaje demasiado corto «${mensaje}»`);
            }
        }
    });

    test('db_utilsUsers resuelve el duplicado por el nombre del índice', () => {
        const texto = leer('backend/src/db/db_utilsUsers.mjs');

        assert.equal(texto.includes('campoDuplicado'), true, 'no usa el catálogo para el duplicado');
        assert.equal(texto.includes("error.message.includes('email')"), false, 'sigue clasificando por subcadena');
        assert.equal(texto.includes("error.message.includes('username_UNIQUE')"), false, 'sigue clasificando por subcadena');
    });
});

describe('DC-75: guarda estática de la regla de privacidad', () => {
    test('las tres rutas leen es_privado con la utilidad común y aplican asegurarCambioPrivacidad', () => {
        for (const nombre of ['recibos', 'anticipos', 'ahorros']) {
            const texto = leerRuta(nombre);

            assert.equal(texto.includes('leerEsPrivado'), true, `${nombre}.mjs no usa leerEsPrivado`);
            assert.equal(texto.includes('asegurarCambioPrivacidad'), true, `${nombre}.mjs no aplica asegurarCambioPrivacidad`);
            assert.equal(texto.includes('privacidadParaGuardar'), true, `${nombre}.mjs no calcula el valor efectivo (DC-75)`);
            assert.equal(texto.includes('es_privado debe ser 0 o 1.'), false, `${nombre}.mjs conserva la validación duplicada`);
        }
    });

    test('la regla vive en autorizacion.mjs y se traduce a error de negocio en propiedad.mjs', () => {
        const regla = leer('backend/src/utils/autorizacion.mjs');
        assert.equal(regla.includes('export function puedeCambiarPrivacidad'), true);

        const guarda = leer('backend/src/utils/propiedad.mjs');
        assert.equal(guarda.includes('export function asegurarCambioPrivacidad'), true);
        assert.equal(guarda.includes('PRIVACIDAD_NO_PERMITIDA'), true);
        assert.equal(guarda.includes('403'), true);
    });

    test('la cascada anual usa un CTE recursivo, bloquea en orden y relee con FOR UPDATE', () => {
        const texto = leer('backend/src/db/db_utils.mjs');

        assert.equal(texto.includes('async function bloquearCadenaDeRecibos'), true);
        assert.equal(texto.includes('WITH RECURSIVE anteriores'), true);
        assert.equal(texto.includes('posteriores (id, recibo_origen_id)'), true);
        assert.equal(/ORDER BY id FOR UPDATE/.test(texto), true, 'no bloquea en orden ascendente de id');
        assert.equal(texto.includes('SELECT es_privado, propietario_id, importe, activo, concepto, periodicidad, categoria_id, cuenta_id, fecha_inicial FROM recibos WHERE id = ? FOR UPDATE'), true, 'no relee la privacidad con bloqueo');
        assert.equal(texto.includes('async function aplicarPrivacidadEnCadena'), true);
    });
});

describe('F-60: las lecturas no responden 500 con texto propio', () => {
    /** Única excepción documentada: el fallo al enviar un volcado ya generado. */
    const EXCEPCION = 'mantenimientoDB';

    /** Textos propios que sustituye la utilidad común. */
    const TEXTOS_RETIRADOS = [
        'Error al obtener los ahorros',
        'Error al obtener las periodicidades',
        'Error al obtener las categorías',
        'Error al obtener las cuentas',
        'Error al obtener los tipos'
    ];

    /** Contextos de log que fijan el uso de responderError en cada lectura. */
    const CONTEXTOS = [
        ['ahorros', 'ahorros - GET'],
        ['ahorros', 'ahorros - GET periodicidades'],
        ['categorias', 'categorias - GET'],
        ['cuentas', 'cuentas - GET'],
        ['cuentas', 'cuentas - GET tipos']
    ];

    /** Respuestas 500 escritas a mano en la ruta. */
    function respuestas500(texto) {
        return texto.split('\n').filter((linea) => linea.includes('res.status(500)'));
    }

    test('ninguna ruta incluida responde con res.status(500) propio', () => {
        const problemas = [];

        for (const nombre of RUTAS) {
            const propias = respuestas500(leerRuta(nombre));

            if (nombre === EXCEPCION) {
                assert.equal(propias.length, 1, `${nombre}.mjs debe conservar solo la excepción documentada`);
                continue;
            }

            if (propias.length) problemas.push(`${nombre}.mjs: ${propias.map((linea) => linea.trim()).join(' | ')}`);
        }

        assert.deepEqual(problemas, []);
    });

    test('la excepción de mantenimientoDB está en el envío del volcado y deja traza', () => {
        const texto = leerRuta(EXCEPCION);
        const envio = texto.indexOf('res.download(');
        const respuesta = texto.indexOf('res.status(500)');

        assert.ok(envio !== -1, 'no envía el volcado con res.download');
        assert.ok(respuesta > envio, 'el 500 no está dentro del callback de res.download');

        const tramo = texto.slice(envio, respuesta);
        assert.equal(tramo.includes('detalleParaLog(err)'), true, 'el fallo de transmisión no deja el detalle en el log');
        assert.equal(tramo.includes('!res.headersSent'), true, 'no comprueba si la descarga ya había empezado');
    });

    test('ahorros, categorías y cuentas usan responderError en sus lecturas', () => {
        for (const [nombre, contexto] of CONTEXTOS) {
            assert.equal(leerRuta(nombre).includes(`contexto: '${contexto}'`), true, `${nombre}.mjs no registra «${contexto}»`);
        }

        for (const nombre of RUTAS) {
            const texto = leerRuta(nombre);
            for (const retirado of TEXTOS_RETIRADOS) {
                assert.equal(texto.includes(retirado), false, `${nombre}.mjs conserva «${retirado}»`);
            }
        }
    });
});
