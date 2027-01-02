// F3: banco HTTP sobre la aplicación real (`crearApp()`) con usuarios propios, en su base
// `conta_hogar_http_test`. Un solo fichero: `node --test` ejecuta los ficheros en paralelo solo si
// `--test-concurrency` (por defecto `os.availableParallelism() - 1`) es mayor que 1; con 1 van en
// serie, y dos bancos con la misma base chocarían en el primer caso. Arnés: `scripts/bancoHttp.mjs`.
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import { USUARIOS, abrirBancoHttp } from '../../scripts/bancoHttp.mjs';

let banco;
const ANIO = String(new Date().getFullYear());

before(async () => {
    banco = await abrirBancoHttp();
});

after(async () => {
    if (banco) await banco.cerrar();
});

/** Petición al banco; devuelve el estado y el cuerpo JSON (o null si no lo hay). */
async function peticion(metodo, ruta, { token, cuerpo } = {}) {
    const respuesta = await fetch(banco.origen + ruta, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
    });

    return { estado: respuesta.status, cuerpo: await respuesta.json().catch(() => null) };
}

/** Captura la consola (trazas DC-09) durante `fn`; restaura siempre console.log y console.error. */
async function conCapturaDeConsola(fn) {
    const lineas = [];
    const origLog = console.log;
    const origErr = console.error;
    const texto = (x) => (typeof x === 'string' ? x : x?.code || x?.message || String(x));
    console.log = (...a) => lineas.push('L ' + a.map(texto).join(' '));
    console.error = (...a) => lineas.push('ERR ' + a.map(texto).join(' '));
    try {
        return { resultado: await fn(), lineas };
    } finally {
        console.log = origLog;
        console.error = origErr;
    }
}

test('el login real de un administrador propio devuelve token y rol', async () => {
    const respuesta = await peticion('POST', '/api/auth/login', {
        cuerpo: { username: USUARIOS.admin.username, password: banco.clave }
    });

    assert.equal(respuesta.estado, 200, JSON.stringify(respuesta.cuerpo));
    assert.equal(respuesta.cuerpo?.user?.rol, 'admin');
    assert.ok(respuesta.cuerpo?.token, 'el login debe devolver token');
});

test('una sesión del banco se verifica contra su propia base', async () => {
    const respuesta = await peticion('GET', '/api/auth/verify', { token: banco.tokens.admin });

    assert.equal(respuesta.estado, 200, JSON.stringify(respuesta.cuerpo));
    assert.equal(respuesta.cuerpo?.user?.username, USUARIOS.admin.username);
});

test('un usuario no administrador no puede borrar usuarios y no borra nada', async () => {
    const respuesta = await peticion('DELETE', '/api/users', {
        token: banco.tokens.usuario,
        cuerpo: { userIds: [USUARIOS.victima.id] }
    });

    assert.equal(respuesta.estado, 403, JSON.stringify(respuesta.cuerpo));
    assert.equal(respuesta.cuerpo?.message, 'Acceso restringido a administradores');

    const [filas] = await banco.db.query('SELECT id FROM users WHERE id = ?', [USUARIOS.victima.id]);
    assert.equal(filas.length, 1, 'el usuario de la víctima debe seguir existiendo');
});

test('las rutas de datos exigen sesión: sin token responden 401', async () => {
    const respuesta = await peticion('GET', '/api/cuentas');

    assert.equal(respuesta.estado, 401, JSON.stringify(respuesta.cuerpo));
    assert.equal(respuesta.cuerpo?.message, 'Se requiere token de autenticación');
});

test('la matriz de roles se aplica en las rutas de datos (DC-48)', async () => {
    const crearCuenta = async (token, nombre) => {
        const alta = await peticion('POST', '/api/cuentas', {
            token,
            cuerpo: { nombre, tipo: 'corriente', saldo_actual: 0, activa: 1 }
        });

        assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

        const lista = await peticion('GET', '/api/cuentas', { token: banco.tokens.admin });

        return (lista.cuerpo ?? []).find((cuenta) => cuenta.nombre === nombre)?.id;
    };

    // admin
    assert.equal((await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).estado, 200);
    assert.equal((await peticion('GET', '/api/users', { token: banco.tokens.admin })).estado, 200);

    // user: lee, crea y borra
    assert.equal((await peticion('GET', '/api/cuentas', { token: banco.tokens.usuario })).estado, 200);
    assert.equal((await peticion('GET', '/api/users', { token: banco.tokens.usuario })).estado, 403);

    const idUsuario = await crearCuenta(banco.tokens.usuario, 'http_matriz_user');

    assert.ok(idUsuario, 'la cuenta del user debe existir');
    assert.equal((await peticion('DELETE', '/api/cuentas', { token: banco.tokens.usuario, cuerpo: { accounts: [idUsuario] } })).estado, 200);

    // limited_user: lee y crea, pero no borra
    assert.equal((await peticion('GET', '/api/cuentas', { token: banco.tokens.limited })).estado, 200);
    assert.equal((await peticion('GET', '/api/users', { token: banco.tokens.limited })).estado, 403);

    const idLimited = await crearCuenta(banco.tokens.limited, 'http_matriz_limited');

    assert.ok(idLimited, 'la cuenta del limited debe existir');
    assert.equal((await peticion('DELETE', '/api/cuentas', { token: banco.tokens.limited, cuerpo: { accounts: [idLimited] } })).estado, 403);
    assert.equal((await peticion('DELETE', '/api/cuentas', { token: banco.tokens.admin, cuerpo: { accounts: [idLimited] } })).estado, 200);

    // reader: solo lectura
    assert.equal((await peticion('GET', '/api/cuentas', { token: banco.tokens.reader })).estado, 200);
    assert.equal((await peticion('GET', '/api/users', { token: banco.tokens.reader })).estado, 403);
    assert.equal((await peticion('POST', '/api/cuentas', { token: banco.tokens.reader, cuerpo: { nombre: 'http_matriz_reader', tipo: 'corriente', saldo_actual: 0, activa: 1 } })).estado, 403);
    assert.equal((await peticion('DELETE', '/api/cuentas', { token: banco.tokens.reader, cuerpo: { accounts: [1] } })).estado, 403);
});

test('propiedad y privacidad: el propietario no cambia y los privados solo los ven su dueño y el admin (DC-48, DC-75)', async () => {
    const conceptoAdmin = 'http_priv_deladmin';
    const idAdmin = await crearRecibo(banco.tokens.admin, conceptoAdmin);

    // user edita un recibo del admin: permitido y el propietario sigue siendo el admin
    assert.equal((await editarRecibo(banco.tokens.usuario, idAdmin, conceptoAdmin)).estado, 201);
    assert.equal(Number((await filasDeRecibo(conceptoAdmin))[0].propietario_id), USUARIOS.admin.id);

    // admin edita un recibo del user: el propietario sigue siendo el user
    const conceptoUser = 'http_priv_deluser';
    const idUser = await crearRecibo(banco.tokens.usuario, conceptoUser);

    assert.equal((await editarRecibo(banco.tokens.admin, idUser, conceptoUser)).estado, 201);
    assert.equal(Number((await filasDeRecibo(conceptoUser))[0].propietario_id), USUARIOS.usuario.id);

    // limited_user no edita ni borra un recibo ajeno
    assert.equal((await editarRecibo(banco.tokens.limited, idAdmin, conceptoAdmin)).estado, 403);
    assert.equal((await borrarRecibo(banco.tokens.limited, idAdmin)).estado, 403);

    // reader no edita ni borra
    assert.equal((await editarRecibo(banco.tokens.reader, idAdmin, conceptoAdmin)).estado, 403);
    assert.equal((await borrarRecibo(banco.tokens.reader, idAdmin)).estado, 403);

    // limited_user edita lo suyo y no puede borrarlo
    const conceptoLimited = 'http_priv_limited';
    const idLimited = await crearRecibo(banco.tokens.limited, conceptoLimited);

    assert.equal((await editarRecibo(banco.tokens.limited, idLimited, conceptoLimited)).estado, 201);
    assert.equal((await borrarRecibo(banco.tokens.limited, idLimited)).estado, 403);

    // el user crea un recibo privado: solo lo ven su dueño y el admin
    const conceptoPrivado = 'http_priv_privado';
    const idPrivado = await crearRecibo(banco.tokens.usuario, conceptoPrivado, { esPrivado: 1 });
    const listar = async (token) => (await peticion('GET', '/api/recibos?periodicidad=trimestral&a%C3%B1o=' + ANIO, { token })).cuerpo ?? [];

    assert.ok((await listar(banco.tokens.usuario)).some((fila) => fila.concepto === conceptoPrivado), 'el dueño ve su privado');
    assert.equal((await listar(banco.tokens.victima)).filter((fila) => fila.concepto === conceptoPrivado).length, 0, 'otro user no ve el privado');
    assert.equal((await editarRecibo(banco.tokens.victima, idPrivado, conceptoPrivado, { esPrivado: 1 })).estado, 403);
    assert.equal((await borrarRecibo(banco.tokens.victima, idPrivado)).estado, 403);
    assert.equal((await listar(banco.tokens.reader)).filter((fila) => fila.concepto === conceptoPrivado).length, 0, 'el reader no ve el privado');
    assert.ok((await listar(banco.tokens.admin)).some((fila) => fila.concepto === conceptoPrivado), 'el admin ve el privado');
    assert.equal((await editarRecibo(banco.tokens.admin, idPrivado, conceptoPrivado, { esPrivado: 1 })).estado, 201);

    // el user borra un recibo visible
    assert.equal((await borrarRecibo(banco.tokens.usuario, idAdmin)).estado, 200);

    // limpieza
    await borrarRecibo(banco.tokens.admin, idUser);
    await borrarRecibo(banco.tokens.admin, idPrivado);
    await borrarRecibo(banco.tokens.admin, idLimited);
});

/** Primera categoría y primera cuenta del banco; las crea si aún no existen. */
async function datosDeRecibo() {
    let categorias = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];

    if (!categorias.length) {
        const alta = await peticion('POST', '/api/categorias', { token: banco.tokens.admin, cuerpo: { nombre: 'http_cat', descripcion: null } });

        assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));
        categorias = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];
    }

    let cuentas = (await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? [];

    if (!cuentas.length) {
        const alta = await peticion('POST', '/api/cuentas', { token: banco.tokens.admin, cuerpo: { nombre: 'http_cuenta', tipo: 'corriente', saldo_actual: 0, activa: 1 } });

        assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));
        cuentas = (await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? [];
    }

    return { categoria: categorias[0].nombre, cuenta_id: cuentas[0].id };
}

/** Crea un recibo trimestral y devuelve su id. */
async function crearRecibo(token, concepto, { esPrivado = 0, importe = 10 } = {}) {
    const { categoria, cuenta_id } = await datosDeRecibo();
    const alta = await peticion('POST', '/api/recibos', {
        token,
        cuerpo: { concepto, periodicidad: 'trimestral', importe, categoria, cuenta_id, fecha_inicial: ANIO + '-12-31', modoFechas: 'auto', cargo: [], es_privado: esPrivado }
    });

    assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

    const filas = await filasDeRecibo(concepto);

    assert.ok(filas.length > 0, 'el recibo ' + concepto + ' debe existir');

    return filas[0].id;
}

/** Edita un recibo existente. */
async function editarRecibo(token, id, concepto, { esPrivado = 0, importe = 11 } = {}) {
    const { categoria, cuenta_id } = await datosDeRecibo();

    return peticion('POST', '/api/recibos', {
        token,
        cuerpo: { id, concepto, periodicidad: 'trimestral', importe, categoria, cuenta_id, fecha_inicial: ANIO + '-12-31', modoFechas: 'auto', cargo: [], es_privado: esPrivado }
    });
}

/** Filas del listado (con la sesión del admin) para un concepto. */
async function filasDeRecibo(concepto) {
    const respuesta = await peticion('GET', '/api/recibos?periodicidad=trimestral&a%C3%B1o=' + ANIO, { token: banco.tokens.admin });

    assert.equal(respuesta.estado, 200, JSON.stringify(respuesta.cuerpo));

    return (respuesta.cuerpo ?? []).filter((fila) => fila.concepto === concepto);
}

/** Borra un recibo completo. */
function borrarRecibo(token, id) {
    return peticion('DELETE', '/api/recibos/' + id + '?periodicidad=trimestral', { token });
}

test('limited_user no edita un pago ajeno usando su propio anticipo como padre (S-18)', async () => {
    const anticipoAdmin = await crearAnticipo(banco.tokens.admin, 'http_sub_ant_admin');
    const pagoAdmin = await crearPago(banco.tokens.admin, anticipoAdmin, 10);
    const anticipoLimited = await crearAnticipo(banco.tokens.limited, 'http_sub_ant_limited');
    const { cuenta_id } = await datosDeRecibo();

    const intento = await peticion('POST', '/api/anticipos/pagos', {
        token: banco.tokens.limited,
        cuerpo: { id: pagoAdmin.id, anticipo_id: anticipoLimited, importe: 999, fecha: ANIO + '-06-30', tipo: 'regular', estado: 'pendiente', cuenta_destino_id: cuenta_id }
    });

    assert.equal(intento.estado, 403, JSON.stringify(intento.cuerpo));

    const pagos = await peticion('GET', '/api/anticipos/' + anticipoAdmin + '/pagos', { token: banco.tokens.admin });

    assert.equal(Number(pagos.cuerpo[0].importe), Number(pagoAdmin.importe), 'el pago ajeno no cambia');
});

/** Crea un anticipo sin plan automático y devuelve su id. */
async function crearAnticipo(token, concepto) {
    const { cuenta_id } = await datosDeRecibo();
    const alta = await peticion('POST', '/api/anticipos', {
        token,
        cuerpo: { concepto, importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo' }
    });

    assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

    const lista = await peticion('GET', '/api/anticipos', { token });

    return (lista.cuerpo ?? []).find((anticipo) => anticipo.concepto === concepto)?.id;
}

/** Crea un pago pendiente y devuelve la fila. */
async function crearPago(token, anticipoId, importe) {
    const { cuenta_id } = await datosDeRecibo();
    const alta = await peticion('POST', '/api/anticipos/pagos', {
        token,
        cuerpo: { anticipo_id: anticipoId, importe, fecha: ANIO + '-06-30', tipo: 'regular', estado: 'pendiente', cuenta_destino_id: cuenta_id }
    });

    assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

    const pagos = await peticion('GET', '/api/anticipos/' + anticipoId + '/pagos', { token });

    return pagos.cuerpo[0];
}

test('limited_user no edita un movimiento ajeno usando su propio ahorro como padre (S-18)', async () => {
    const ahorroAdmin = await crearAhorro(banco.tokens.admin, 'http_sub_aho_admin');
    const movimientoAdmin = await crearMovimiento(banco.tokens.admin, ahorroAdmin, 10);
    const ahorroLimited = await crearAhorro(banco.tokens.limited, 'http_sub_aho_limited');

    const intento = await peticion('POST', '/api/ahorros/movimientos', {
        token: banco.tokens.limited,
        cuerpo: { id: movimientoAdmin.id, ahorro_id: ahorroLimited, importe: 999, fecha: ANIO + '-06-30', tipo: 'regular' }
    });

    assert.equal(intento.estado, 403, JSON.stringify(intento.cuerpo));

    const movimientos = await peticion('GET', '/api/ahorros/' + ahorroAdmin + '/movimientos', { token: banco.tokens.admin });

    assert.equal(Number(movimientos.cuerpo[0].importe), Number(movimientoAdmin.importe), 'el movimiento ajeno no cambia');
});

/** Crea un ahorro y devuelve su id. */
async function crearAhorro(token, concepto) {
    const alta = await peticion('POST', '/api/ahorros', {
        token,
        cuerpo: { concepto, descripcion: null, ahorrado: 0, fecha_objetivo: null, periodicidad: null, importe_periodico: null, activo: 1 }
    });

    assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

    const lista = await peticion('GET', '/api/ahorros', { token });

    return (lista.cuerpo ?? []).find((ahorro) => ahorro.concepto === concepto)?.id;
}

/** Crea un movimiento y devuelve la fila. */
async function crearMovimiento(token, ahorroId, importe) {
    const alta = await peticion('POST', '/api/ahorros/movimientos', {
        token,
        cuerpo: { ahorro_id: ahorroId, importe, fecha: ANIO + '-06-30', tipo: 'regular', descripcion: 'banco' }
    });

    assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

    const movimientos = await peticion('GET', '/api/ahorros/' + ahorroId + '/movimientos', { token });

    return movimientos.cuerpo[0];
}

test('un usuario borrado recibe 401 y no 500 (F-51)', async () => {
    const nombre = 'http_borrado_' + Date.now();
    const usuario = { username: nombre, email: nombre + '@http.invalid', password: 'Http_' + Date.now() + '!aB3', rol: 'user' };
    const alta = await peticion('POST', '/api/users', { token: banco.tokens.admin, cuerpo: usuario });

    assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

    const lista = await peticion('GET', '/api/users', { token: banco.tokens.admin });
    const id = (lista.cuerpo ?? []).find((fila) => fila.username === usuario.username)?.id;

    assert.ok(id, 'el usuario temporal debe existir');

    const login = await peticion('POST', '/api/auth/login', { cuerpo: { username: usuario.username, password: usuario.password } });

    assert.equal(login.estado, 200, JSON.stringify(login.cuerpo));

    const token = login.cuerpo.token;
    const borrado = await peticion('DELETE', '/api/users', { token: banco.tokens.admin, cuerpo: { userIds: [id] } });

    assert.equal(borrado.estado, 200, JSON.stringify(borrado.cuerpo));

    const respuesta = await peticion('GET', '/api/cuentas', { token });

    assert.equal(respuesta.estado, 401, JSON.stringify(respuesta.cuerpo));
    assert.equal(respuesta.cuerpo?.message, 'Token inválido o expirado');
    assert.ok(!JSON.stringify(respuesta.cuerpo).includes('desconocido'));
});

test('la API responde 403 con código al cambio sin permiso y tolera el valor igual sin escribirlo (DC-75)', async () => {
    const concepto = 'http_priv_api';
    const id = await crearRecibo(banco.tokens.usuario, concepto);
    const { categoria, cuenta_id } = await datosDeRecibo();
    const cuerpo = (esPrivado) => ({
        id,
        concepto,
        periodicidad: 'trimestral',
        importe: 10,
        categoria,
        cuenta_id,
        fecha_inicial: ANIO + '-12-31',
        modoFechas: 'auto',
        cargo: [],
        es_privado: esPrivado
    });

    const denegado = await peticion('POST', '/api/recibos', { token: banco.tokens.victima, cuerpo: cuerpo(1) });

    assert.equal(denegado.estado, 403, JSON.stringify(denegado.cuerpo));
    assert.equal(denegado.cuerpo?.codigo, 'PRIVACIDAD_NO_PERMITIDA');

    const tolerado = await peticion('POST', '/api/recibos', { token: banco.tokens.victima, cuerpo: cuerpo(0) });

    assert.equal(tolerado.estado, 201, JSON.stringify(tolerado.cuerpo));
    assert.equal(Number((await filasDeRecibo(concepto))[0].es_privado), 0, 'el valor no cambió');

    await borrarRecibo(banco.tokens.admin, id);
});

test('los cuerpos de borrado inválidos responden 400 antes de la base (F-10, F-43)', async () => {
    const cuentas = await peticion('DELETE', '/api/cuentas', { token: banco.tokens.admin, cuerpo: {} });

    assert.equal(cuentas.estado, 400, JSON.stringify(cuentas.cuerpo));
    assert.ok(String(cuentas.cuerpo?.error).includes('accounts'));

    const ahorros = await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: ['no-es-un-id'] } });

    assert.equal(ahorros.estado, 400, JSON.stringify(ahorros.cuerpo));
    assert.ok(String(ahorros.cuerpo?.error).includes('savings'));
});

test('un user edita un recibo del admin sin cambiar el propietario y deja su autor (F-50, DC-50)', async () => {
    const concepto = 'http_traz_admin';
    const id = await crearRecibo(banco.tokens.admin, concepto);
    const antes = (await filasDeRecibo(concepto))[0];

    // updated_at tiene resolución de segundo: sin la espera, la edición puede caer en el mismo segundo.
    await new Promise((resolver) => setTimeout(resolver, 1100));

    const edicion = await editarRecibo(banco.tokens.usuario, id, concepto, { importe: 11 });

    assert.equal(edicion.estado, 201, JSON.stringify(edicion.cuerpo));

    const despues = (await filasDeRecibo(concepto))[0];

    assert.equal(Number(despues.propietario_id), USUARIOS.admin.id, 'el propietario no cambia');
    assert.equal(Number(despues.modificado_por), USUARIOS.usuario.id, 'el autor es quien editó');
    assert.ok(new Date(despues.updated_at).getTime() > new Date(antes.updated_at).getTime());

    await borrarRecibo(banco.tokens.admin, id);
});

test('la API rechaza correo, contraseña y rol inválidos con 400', async () => {
    const nombre = 'http_valid_' + Date.now();
    const clave = 'Http_' + Date.now() + '!aB3';
    const casos = [
        { email: 'sin-arroba', password: clave, rol: 'user', mensaje: 'El correo no tiene un formato válido.' },
        { email: nombre + '@http.invalid', password: 'corta', rol: 'user', mensaje: 'La contraseña debe tener entre 8 y 72 caracteres.' },
        { email: nombre + '@http.invalid', password: clave, rol: 'superadmin', mensaje: 'El rol debe ser admin, user, limited_user o reader.' }
    ];

    for (const caso of casos) {
        const respuesta = await peticion('POST', '/api/users', {
            token: banco.tokens.admin,
            cuerpo: { username: nombre, email: caso.email, password: caso.password, rol: caso.rol }
        });

        assert.equal(respuesta.estado, 400, JSON.stringify(caso) + ' ' + JSON.stringify(respuesta.cuerpo));
        assert.equal(respuesta.cuerpo?.message, caso.mensaje);
    }

    const usuarios = await peticion('GET', '/api/users', { token: banco.tokens.admin });

    assert.equal((usuarios.cuerpo ?? []).some((usuario) => usuario.username === nombre), false);
});

describe('F-70: usuarios mide en caracteres reales y rechaza texto mal formado (DC-91, DC-51)', () => {
    const CORREO = '@f70.invalid';
    const q = async (sql, valores) => (await banco.db.query(sql, valores))[0];
    const enviar = (metodo, cuerpo, ruta = '/api/users') => peticion(metodo, ruta, { token: banco.tokens.admin, cuerpo });
    const base = (n) => ({ username: 'f70 ' + n, email: 'f70' + n + CORREO, password: 'Abcdef12', rol: 'user' });
    const huella = async () => JSON.stringify(await q('SELECT id, username, email, password, token_version FROM users ORDER BY id'));
    const borrar = () => q("DELETE FROM users WHERE email LIKE '%@f70.invalid'");
    let id;

    before(async () => {
        await borrar();
        const alta = await enviar('POST', base('base'));
        assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));
        id = alta.cuerpo.id;
    });
    after(borrar);

    test('50 caracteres de nombre y 100 de correo se guardan íntegros, en alta y edición; uno más da 400', async () => {
        for (const caracter of ['ñ', 'İ', '😀']) {
            const datos = { ...base('largo'), username: caracter.repeat(50), email: caracter.repeat(100 - CORREO.length) + CORREO };
            const alta = await enviar('POST', { ...datos, username: ' ' + datos.username + ' ' });
            assert.equal(alta.estado, 201, caracter + JSON.stringify(alta.cuerpo));
            const leer = async () => (await q('SELECT username, email FROM users WHERE id = ?', [alta.cuerpo.id]))[0];
            assert.deepEqual(await leer(), { username: datos.username, email: datos.email });
            assert.equal((await enviar('PUT', { id: alta.cuerpo.id, ...datos })).estado, 200);
            assert.deepEqual(await leer(), { username: datos.username, email: datos.email });

            const antes = await huella();
            for (const [campo, mensaje] of [['username', 'El nombre de usuario no puede superar los 50 caracteres.'], ['email', 'El correo no puede superar los 100 caracteres.']]) {
                const larga = { ...datos, [campo]: caracter + datos[campo] };
                for (const respuesta of [await enviar('POST', larga), await enviar('PUT', { id: alta.cuerpo.id, ...larga })]) {
                    assert.deepEqual([respuesta.estado, respuesta.cuerpo?.message], [400, mensaje], caracter);
                }
            }
            assert.equal(await huella(), antes, 'un rechazo no escribe');
            await q('DELETE FROM users WHERE id = ?', [alta.cuerpo.id]);
        }
    });

    test('una contraseña corta en caracteres reales o mal formada da 400 en el alta, la edición y el cambio, sin escribir', async () => {
        const antes = await huella();
        for (const [password, mensaje] of [
            ['😀😀😀a1', 'La contraseña debe tener entre 8 y 72 caracteres.'],
            ['😀abcde1', 'La contraseña debe tener entre 8 y 72 caracteres.'],
            ['Abcdef12\ud83d', 'La contraseña contiene caracteres no válidos.']
        ]) {
            for (const respuesta of [await enviar('POST', { ...base('clave'), password }), await enviar('PUT', { id, ...base('base'), password }), await enviar('PUT', { id, password }, '/api/users/password')]) {
                assert.deepEqual([respuesta.estado, respuesta.cuerpo?.message], [400, mensaje]);
            }
        }
        assert.equal(await huella(), antes);
    });

    test('un nombre o un correo mal formado da 400 y no se guarda con el carácter de sustitución', async () => {
        const antes = await huella();
        for (const [campo, valor, mensaje] of [['username', 'f70\ud83d', 'El nombre de usuario contiene caracteres no válidos.'], ['email', 'f70\ude00' + CORREO, 'El correo contiene caracteres no válidos.']]) {
            for (const respuesta of [await enviar('POST', { ...base('mal'), [campo]: valor }), await enviar('PUT', { id, ...base('base'), [campo]: valor })]) {
                assert.deepEqual([respuesta.estado, respuesta.cuerpo?.message], [400, mensaje]);
            }
        }
        assert.equal(await huella(), antes);
    });
});

test('la edición acepta contraseña omitida y valida la que llegue', async () => {
    const nombre = 'http_edit_' + Date.now();
    const clave = 'Http_' + Date.now() + '!aB3';
    const alta = await peticion('POST', '/api/users', {
        token: banco.tokens.admin,
        cuerpo: { username: nombre, email: nombre + '@http.invalid', password: clave, rol: 'user' }
    });

    assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

    const id = alta.cuerpo?.id;

    assert.ok(id, 'el alta debe devolver el id');

    const base = { id, username: nombre, email: nombre + '@http.invalid', rol: 'user' };
    const sinPassword = await peticion('PUT', '/api/users', { token: banco.tokens.admin, cuerpo: base });

    assert.equal(sinPassword.estado, 200, JSON.stringify(sinPassword.cuerpo));

    const corta = await peticion('PUT', '/api/users', { token: banco.tokens.admin, cuerpo: { ...base, password: 'corta' } });

    assert.equal(corta.estado, 400, JSON.stringify(corta.cuerpo));
    assert.equal(corta.cuerpo?.message, 'La contraseña debe tener entre 8 y 72 caracteres.');

    const valida = await peticion('PUT', '/api/users', { token: banco.tokens.admin, cuerpo: { ...base, password: clave } });

    assert.equal(valida.estado, 200, JSON.stringify(valida.cuerpo));

    await peticion('DELETE', '/api/users', { token: banco.tokens.admin, cuerpo: { userIds: [id] } });
});

test('permisos mixtos: los catálogos compartidos se leen y el recibo se crea (U-18, DC-49)', async () => {
    const listar = async (ruta) => (await peticion('GET', ruta, { token: banco.tokens.mixto })).cuerpo ?? [];

    assert.equal((await peticion('GET', '/api/recibos', { token: banco.tokens.mixto })).estado, 200);
    assert.equal((await peticion('GET', '/api/cuentas', { token: banco.tokens.mixto })).estado, 200);
    assert.equal((await peticion('GET', '/api/categorias', { token: banco.tokens.mixto })).estado, 200);
    assert.ok((await listar('/api/cuentas')).length > 0, 'el mixto lee cuentas con perm_cuentas=no');
    assert.ok((await listar('/api/categorias')).length > 0, 'el mixto lee categorías con perm_categorias=no');

    const concepto = 'http_mixto_rec';
    const id = await crearRecibo(banco.tokens.mixto, concepto);

    assert.ok(id, 'el mixto crea el recibo');
    assert.equal((await borrarRecibo(banco.tokens.admin, id)).estado, 200);
});

test('un nombre de categoría de más de 30 caracteres responde 400 (F-55)', async () => {
    const nombre = 'x'.repeat(31);
    const respuesta = await peticion('POST', '/api/categorias', { token: banco.tokens.admin, cuerpo: { nombre, descripcion: null } });

    assert.equal(respuesta.estado, 400, JSON.stringify(respuesta.cuerpo));
    assert.equal(respuesta.cuerpo?.error, 'El nombre de la categoría no puede superar los 30 caracteres.');

    const categorias = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];

    assert.equal(categorias.some((categoria) => categoria.nombre === nombre), false);
});

test('un volcado de más de 100 MB responde 413 con código (configuracionBd)', async () => {
    const grande = Buffer.alloc(101 * 1024 * 1024, 65);
    const formulario = new FormData();

    formulario.append('backupFile', new Blob([grande], { type: 'application/sql' }), 'grande.sql');

    const respuesta = await fetch(banco.origen + '/api/db/restore', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + banco.tokens.admin },
        body: formulario
    });

    const texto = await respuesta.text();

    assert.equal(respuesta.status, 413, texto);

    const cuerpo = JSON.parse(texto);

    assert.equal(cuerpo.codigo, 'VOLCADO_DEMASIADO_GRANDE');
});

test('GET /api/cuentas/tipos exige sesión y responde 200 con tipos válidos (DC-49)', async () => {
    const sinToken = await peticion('GET', '/api/cuentas/tipos');

    assert.equal(sinToken.estado, 401, JSON.stringify(sinToken.cuerpo));
    assert.equal(sinToken.cuerpo?.message, 'Se requiere token de autenticación');

    for (const rol of ['admin', 'reader', 'mixto']) {
        const respuesta = await peticion('GET', '/api/cuentas/tipos', { token: banco.tokens[rol] });

        assert.equal(respuesta.estado, 200, `${rol}: ${JSON.stringify(respuesta.cuerpo)}`);
        assert.ok(Array.isArray(respuesta.cuerpo) && respuesta.cuerpo.length > 0, `${rol}: debe devolver un array no vacío`);
        assert.ok(respuesta.cuerpo.every((tipo) => typeof tipo === 'string' && tipo.length > 0), `${rol}: todos los tipos deben ser texto`);
        assert.ok(respuesta.cuerpo.includes('corriente'), `${rol}: debe incluir corriente`);
        assert.ok(respuesta.cuerpo.includes('otros'), `${rol}: debe incluir otros`);
    }
});

test('DELETE /api/cuentas en uso responde 409 con codigo EN_USO sin borrar la cuenta (F-10)', async () => {
    const sufijo = String(Date.now()).slice(-10);
    const nombreCuenta = 'http_cta_uso_' + sufijo;
    const conceptoRecibo = 'http_rec_uso_' + sufijo;
    let cuentaId = null;
    let reciboId = null;

    try {
        const altaCuenta = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: nombreCuenta, tipo: 'corriente', saldo_actual: 0, activa: 1 }
        });

        assert.equal(altaCuenta.estado, 201, JSON.stringify(altaCuenta.cuerpo));

        const listaCuentas = await peticion('GET', '/api/cuentas', { token: banco.tokens.admin });

        cuentaId = (listaCuentas.cuerpo ?? []).find((fila) => fila.nombre === nombreCuenta)?.id ?? null;
        assert.ok(cuentaId, 'la cuenta temporal debe existir');

        const { categoria } = await datosDeRecibo();
        const altaRecibo = await peticion('POST', '/api/recibos', {
            token: banco.tokens.admin,
            cuerpo: {
                concepto: conceptoRecibo,
                periodicidad: 'anual',
                importe: 10,
                categoria,
                cuenta_id: cuentaId,
                fecha_inicial: ANIO + '-12-31',
                modoFechas: 'auto',
                cargo: [],
                es_privado: 0
            }
        });

        assert.equal(altaRecibo.estado, 201, JSON.stringify(altaRecibo.cuerpo));

        const recibos = await peticion('GET', '/api/recibos?periodicidad=anual&a%C3%B1o=' + ANIO, { token: banco.tokens.admin });

        reciboId = (recibos.cuerpo ?? []).find((fila) => fila.concepto === conceptoRecibo)?.id ?? null;
        assert.ok(reciboId, 'el recibo temporal debe existir');

        const borrado = await peticion('DELETE', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { accounts: [cuentaId] }
        });

        assert.equal(borrado.estado, 409, JSON.stringify(borrado.cuerpo));
        assert.equal(borrado.cuerpo?.codigo, 'EN_USO');
        assert.ok(String(borrado.cuerpo?.error).includes('No se puede eliminar la cuenta porque está en uso'), JSON.stringify(borrado.cuerpo));

        const trasFallo = await peticion('GET', '/api/cuentas', { token: banco.tokens.admin });

        assert.ok((trasFallo.cuerpo ?? []).some((fila) => fila.id === cuentaId), 'la cuenta en uso debe seguir existiendo');
    } finally {
        if (reciboId) {
            await peticion('DELETE', '/api/recibos/' + reciboId + '?periodicidad=anual', { token: banco.tokens.admin });
        }
        if (cuentaId) {
            await peticion('DELETE', '/api/cuentas', { token: banco.tokens.admin, cuerpo: { accounts: [cuentaId] } });
        }
    }
});

test('DELETE /api/cuentas con id no entero responde 400 antes de la base (F-43)', async () => {
    const respuesta = await peticion('DELETE', '/api/cuentas', {
        token: banco.tokens.admin,
        cuerpo: { accounts: ['no-es-un-id'] }
    });

    assert.equal(respuesta.estado, 400, JSON.stringify(respuesta.cuerpo));
    assert.ok(String(respuesta.cuerpo?.error).includes('accounts'), JSON.stringify(respuesta.cuerpo));
});

test('POST /api/cuentas con IBAN duplicado responde 409 IBAN_DUPLICADO con el nombre normalizado (F-06, DC-31)', async () => {
    const sufijo = String(Date.now()).slice(-10);
    const ibanUnico = 'ES9100000000' + sufijo;
    const nombre1 = 'http_iban_dup_' + sufijo;
    const nombre2 = 'http_iban_dup_2_' + sufijo;
    const ids = [];

    try {
        const alta1 = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: '  Http_Iban_Dup_' + sufijo + '  ', tipo: 'corriente', iban: ibanUnico, saldo_actual: 0, activa: 1 }
        });

        assert.equal(alta1.estado, 201, JSON.stringify(alta1.cuerpo));

        const trasAlta1 = (await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? [];
        const cuenta1 = trasAlta1.find((fila) => fila.nombre === nombre1);

        assert.ok(cuenta1, 'la primera cuenta debe existir normalizada en minúsculas');
        ids.push(cuenta1.id);

        const alta2 = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: nombre2, tipo: 'ahorro', iban: '  ' + ibanUnico + '  ', saldo_actual: 0, activa: 1 }
        });

        assert.equal(alta2.estado, 409, JSON.stringify(alta2.cuerpo));
        assert.equal(alta2.cuerpo?.codigo, 'IBAN_DUPLICADO');
        assert.equal(alta2.cuerpo?.error, `El IBAN ${ibanUnico} ya está asignado a la cuenta «${nombre1}».`);

        const trasAlta2 = (await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? [];

        assert.equal(trasAlta2.some((fila) => fila.nombre === nombre2), false, 'la cuenta duplicada no debe insertarse');
    } finally {
        if (ids.length) {
            await peticion('DELETE', '/api/cuentas', { token: banco.tokens.admin, cuerpo: { accounts: ids } });
        }
    }
});

test('POST /api/cuentas normaliza nombre e IBAN y conserva descripción con COALESCE al editar (F-06, DC-31)', async () => {
    const sufijo = String(Date.now()).slice(-10);
    const ibanLimpio = 'ES9200000000' + sufijo;
    const nombreNorm = 'http_cta_norm_' + sufijo;
    const nombreVacioA = 'http_cta_vacio_a_' + sufijo;
    const nombreVacioB = 'http_cta_vacio_b_' + sufijo;
    const ids = [];

    try {
        const altaNorm = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: {
                nombre: '  Http_Cta_Norm_' + sufijo + '  ',
                tipo: 'corriente',
                iban: '  ' + ibanLimpio + '  ',
                saldo_actual: 25,
                descripcion: 'Descripción inicial',
                activa: 1
            }
        });

        assert.equal(altaNorm.estado, 201, JSON.stringify(altaNorm.cuerpo));

        const altaVacioA = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: nombreVacioA, tipo: 'corriente', iban: '', saldo_actual: 0, activa: 1 }
        });

        assert.equal(altaVacioA.estado, 201, JSON.stringify(altaVacioA.cuerpo));

        const altaVacioB = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: nombreVacioB, tipo: 'ahorro', iban: '   ', saldo_actual: 0, activa: 1 }
        });

        assert.equal(altaVacioB.estado, 201, JSON.stringify(altaVacioB.cuerpo));

        const cuentas = (await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? [];
        const ctaNorm = cuentas.find((fila) => fila.nombre === nombreNorm);
        const ctaVacioA = cuentas.find((fila) => fila.nombre === nombreVacioA);
        const ctaVacioB = cuentas.find((fila) => fila.nombre === nombreVacioB);

        assert.ok(ctaNorm, 'la cuenta normalizada debe existir');
        assert.ok(ctaVacioA, 'la cuenta con IBAN vacío debe existir');
        assert.ok(ctaVacioB, 'la cuenta con IBAN de espacios debe existir');
        ids.push(ctaNorm.id, ctaVacioA.id, ctaVacioB.id);

        assert.equal(ctaNorm.iban, ibanLimpio);
        assert.equal(ctaNorm.descripcion, 'Descripción inicial');
        assert.equal(ctaVacioA.iban, null);
        assert.equal(ctaVacioB.iban, null);

        const edicion = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: {
                id: ctaNorm.id,
                nombre: '  HTTP_CTA_NORM_' + sufijo + '  ',
                tipo: 'corriente',
                iban: ibanLimpio,
                saldo_actual: 100.5,
                descripcion: null,
                activa: 1
            }
        });

        assert.equal(edicion.estado, 201, JSON.stringify(edicion.cuerpo));

        const trasEdicion = (await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? [];
        const editada = trasEdicion.find((fila) => fila.id === ctaNorm.id);

        assert.equal(editada.nombre, nombreNorm);
        assert.equal(Number(editada.saldo_actual), 100.5);
        assert.equal(editada.descripcion, 'Descripción inicial');
    } finally {
        if (ids.length) {
            await peticion('DELETE', '/api/cuentas', { token: banco.tokens.admin, cuerpo: { accounts: ids } });
        }
    }
});

test('DELETE /api/categorias exige sesión y permiso de borrado (DC-48)', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const nombre = 'http_c_auth_' + sufijo;
    let categoriaId = null;

    try {
        const alta = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre, descripcion: null }
        });

        assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

        const lista = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];
        categoriaId = lista.find((fila) => fila.nombre === nombre)?.id ?? null;
        assert.ok(categoriaId, 'la categoría temporal debe existir');

        const sinToken = await peticion('DELETE', '/api/categorias', { cuerpo: { categoriaIds: [categoriaId] } });

        assert.equal(sinToken.estado, 401, JSON.stringify(sinToken.cuerpo));
        assert.equal(sinToken.cuerpo?.message, 'Se requiere token de autenticación');

        for (const rol of ['reader', 'limited', 'mixto']) {
            const denegado = await peticion('DELETE', '/api/categorias', {
                token: banco.tokens[rol],
                cuerpo: { categoriaIds: [categoriaId] }
            });

            assert.equal(denegado.estado, 403, `${rol}: ${JSON.stringify(denegado.cuerpo)}`);
        }

        const trasIntentos = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];

        assert.ok(trasIntentos.some((fila) => fila.id === categoriaId), 'la categoría debe seguir existiendo');
    } finally {
        if (categoriaId) {
            await peticion('DELETE', '/api/categorias', { token: banco.tokens.admin, cuerpo: { categoriaIds: [categoriaId] } });
        }
    }
});

test('DELETE /api/categorias con cuerpos inválidos responde 400 sin received (F-65, F-43)', async () => {
    const mensajeEsperado = 'El parámetro categoriaIds debe ser una lista no vacía de números enteros positivos';
    const cuerposInvalidos = [
        {},
        { categoriaIds: null },
        { categoriaIds: 'no-array' },
        { categoriaIds: {} },
        { categoriaIds: [] },
        { categoriaIds: { categoriaIds: [] } },
        { categoriaIds: { categoriaIds: null } },
        { categoriaIds: { categoriaIds: ['abc'] } }
    ];

    for (const cuerpo of cuerposInvalidos) {
        const respuesta = await peticion('DELETE', '/api/categorias', { token: banco.tokens.admin, cuerpo });

        assert.equal(respuesta.estado, 400, `${JSON.stringify(cuerpo)}: ${JSON.stringify(respuesta.cuerpo)}`);
        assert.equal(respuesta.cuerpo?.error, mensajeEsperado, `${JSON.stringify(cuerpo)}: ${JSON.stringify(respuesta.cuerpo)}`);
        assert.equal('received' in (respuesta.cuerpo ?? {}), false, `${JSON.stringify(cuerpo)}: ${JSON.stringify(respuesta.cuerpo)}`);
        assert.equal('codigo' in (respuesta.cuerpo ?? {}), false, `${JSON.stringify(cuerpo)}: ${JSON.stringify(respuesta.cuerpo)}`);
    }
});

test('DELETE /api/categorias rechaza IDs no enteros positivos con 400 y acepta enteros en cadena (F-65, F-43)', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const nombre = 'http_c_basura_' + sufijo;
    const mensajeEsperado = 'El parámetro categoriaIds debe ser un número entero positivo';
    let categoriaId = null;

    try {
        const alta = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre, descripcion: null }
        });

        assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

        const listaAntes = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];
        categoriaId = listaAntes.find((fila) => fila.nombre === nombre)?.id ?? null;
        assert.ok(categoriaId, 'la categoría temporal debe existir');
        const totalAntes = listaAntes.length;

        const entradasInvalidas = [
            { categoriaIds: ['abc'] },
            { categoriaIds: [0] },
            { categoriaIds: [-1] },
            { categoriaIds: [1.5] },
            { categoriaIds: ['05'] },
            { categoriaIds: [[3]] },
            { categoriaIds: [null] },
            { categoriaIds: [true] },
            { categoriaIds: [Number.MAX_SAFE_INTEGER + 1] },
            { categoriaIds: [categoriaId, 'abc'] }
        ];

        for (const cuerpo of entradasInvalidas) {
            const respuesta = await peticion('DELETE', '/api/categorias', {
                token: banco.tokens.admin,
                cuerpo
            });

            assert.equal(respuesta.estado, 400, `${JSON.stringify(cuerpo)}: ${JSON.stringify(respuesta.cuerpo)}`);
            assert.equal(respuesta.cuerpo?.error, mensajeEsperado, `${JSON.stringify(cuerpo)}: ${JSON.stringify(respuesta.cuerpo)}`);
            assert.equal('received' in (respuesta.cuerpo ?? {}), false, `${JSON.stringify(cuerpo)}: ${JSON.stringify(respuesta.cuerpo)}`);
            assert.equal('codigo' in (respuesta.cuerpo ?? {}), false, `${JSON.stringify(cuerpo)}: ${JSON.stringify(respuesta.cuerpo)}`);
        }

        const listaDespues = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];

        assert.ok(listaDespues.some((fila) => fila.id === categoriaId), 'la categoría temporal debe seguir existiendo');
        assert.equal(listaDespues.length, totalAntes, 'el número de categorías no debe cambiar');

        const aceptado = await peticion('DELETE', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { categoriaIds: [String(categoriaId)] }
        });

        assert.equal(aceptado.estado, 200, JSON.stringify(aceptado.cuerpo));
        assert.equal(aceptado.cuerpo?.message, 'Categoría(s) eliminada(s) correctamente', JSON.stringify(aceptado.cuerpo));

        const trasBorrado = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];

        assert.equal(trasBorrado.some((fila) => fila.id === categoriaId), false, 'la categoría temporal debe desaparecer tras aceptar el entero en cadena');
        categoriaId = null;
    } finally {
        if (categoriaId) {
            await peticion('DELETE', '/api/categorias', { token: banco.tokens.admin, cuerpo: { categoriaIds: [categoriaId] } });
        }
    }
});

test('DELETE /api/categorias en uso responde 409 sin codigo y conserva la categoría (F-10)', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const nombreCat = 'http_cat_uso_' + sufijo;
    const conceptoRecibo = 'http_rec_cat_' + sufijo;
    let categoriaId = null;
    let reciboId = null;

    try {
        const altaCat = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: nombreCat, descripcion: null }
        });

        assert.equal(altaCat.estado, 201, JSON.stringify(altaCat.cuerpo));

        const listaCats = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];
        categoriaId = listaCats.find((fila) => fila.nombre === nombreCat)?.id ?? null;
        assert.ok(categoriaId, 'la categoría temporal debe existir');

        const { cuenta_id } = await datosDeRecibo();
        const altaRecibo = await peticion('POST', '/api/recibos', {
            token: banco.tokens.admin,
            cuerpo: {
                concepto: conceptoRecibo,
                periodicidad: 'anual',
                importe: 10,
                categoria: nombreCat,
                cuenta_id,
                fecha_inicial: ANIO + '-12-31',
                modoFechas: 'auto',
                cargo: [],
                es_privado: 0
            }
        });

        assert.equal(altaRecibo.estado, 201, JSON.stringify(altaRecibo.cuerpo));

        const recibos = (await peticion('GET', '/api/recibos?periodicidad=anual&a%C3%B1o=' + ANIO, { token: banco.tokens.admin })).cuerpo ?? [];
        reciboId = recibos.find((fila) => fila.concepto === conceptoRecibo)?.id ?? null;
        assert.ok(reciboId, 'el recibo temporal debe existir');

        const borrado = await peticion('DELETE', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { categoriaIds: [categoriaId] }
        });

        assert.equal(borrado.estado, 409, JSON.stringify(borrado.cuerpo));
        assert.equal('codigo' in (borrado.cuerpo ?? {}), false);
        assert.equal(borrado.cuerpo?.error, 'No se puede eliminar la categoría porque está en uso (recibos, presupuestos u otros registros)');

        const trasFallo = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];

        assert.ok(trasFallo.some((fila) => fila.id === categoriaId), 'la categoría en uso debe seguir existiendo');
    } finally {
        if (reciboId) {
            await peticion('DELETE', '/api/recibos/' + reciboId + '?periodicidad=anual', { token: banco.tokens.admin });
        }
        if (categoriaId) {
            await peticion('DELETE', '/api/categorias', { token: banco.tokens.admin, cuerpo: { categoriaIds: [categoriaId] } });
        }
    }
});

test('DELETE /api/categorias borra con la lista de ids y rechaza el cuerpo envuelto sin borrar (O-61)', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const nombre1 = 'http_c_d1_' + sufijo;
    const nombre2 = 'http_c_d2_' + sufijo;
    let id1 = null;
    let id2 = null;

    try {
        for (const nombre of [nombre1, nombre2]) {
            const alta = await peticion('POST', '/api/categorias', {
                token: banco.tokens.admin,
                cuerpo: { nombre, descripcion: null }
            });

            assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));
        }

        const lista = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];
        id1 = lista.find((fila) => fila.nombre === nombre1)?.id ?? null;
        id2 = lista.find((fila) => fila.nombre === nombre2)?.id ?? null;
        assert.ok(id1 && id2, 'las dos categorías temporales deben existir');

        const plano = await peticion('DELETE', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { categoriaIds: [id1] }
        });

        assert.equal(plano.estado, 200, JSON.stringify(plano.cuerpo));
        assert.equal(plano.cuerpo?.message, 'Categoría(s) eliminada(s) correctamente');

        const envuelto = await peticion('DELETE', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { categoriaIds: { categoriaIds: [id2] } }
        });

        assert.equal(envuelto.estado, 400, JSON.stringify(envuelto.cuerpo));
        assert.equal(envuelto.cuerpo?.error, 'El parámetro categoriaIds debe ser una lista no vacía de números enteros positivos');

        const trasBorrado = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];

        assert.equal(trasBorrado.some((fila) => fila.id === id1), false);
        assert.ok(trasBorrado.some((fila) => fila.id === id2), 'el cuerpo envuelto no debe borrar nada');
    } finally {
        const restantes = [id1, id2].filter(Boolean);
        if (restantes.length) {
            await peticion('DELETE', '/api/categorias', { token: banco.tokens.admin, cuerpo: { categoriaIds: restantes } });
        }
    }
});

test('POST /api/categorias valida nombre obligatorio y responde 404 con id inexistente', async () => {
    const sufijo = String(Date.now()).slice(-8);

    const sinNombre = await peticion('POST', '/api/categorias', {
        token: banco.tokens.admin,
        cuerpo: {}
    });

    assert.equal(sinNombre.estado, 400, JSON.stringify(sinNombre.cuerpo));
    assert.equal(sinNombre.cuerpo?.error, 'El nombre de la categoría es obligatorio');

    const soloEspacios = await peticion('POST', '/api/categorias', {
        token: banco.tokens.admin,
        cuerpo: { nombre: '   ', descripcion: null }
    });

    assert.equal(soloEspacios.estado, 400, JSON.stringify(soloEspacios.cuerpo));
    assert.equal(soloEspacios.cuerpo?.error, 'El nombre de la categoría es obligatorio.');

    const noExiste = await peticion('POST', '/api/categorias', {
        token: banco.tokens.admin,
        cuerpo: { id: 999999, nombre: 'http_cat_404_' + sufijo, descripcion: null }
    });

    assert.equal(noExiste.estado, 404, JSON.stringify(noExiste.cuerpo));
    assert.equal(noExiste.cuerpo?.error, 'Categoría con ID 999999 no encontrada');
});

test('POST /api/categorias normaliza nombre, rechaza duplicado y conserva descripción al editar (DC-31, F-22, F-09)', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const nombreAlta = 'http_cat_n_' + sufijo;
    const nombreEdit = 'http_cat_e_' + sufijo;
    let categoriaId = null;

    try {
        const alta = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: '  Http_Cat_N_' + sufijo + '  ', descripcion: 'Desc inicial' }
        });

        assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

        const lista = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];
        const creada = lista.find((fila) => fila.nombre === nombreAlta);

        assert.ok(creada, 'la categoría debe haberse guardado normalizada en minúsculas');
        assert.equal(creada.descripcion, 'Desc inicial');
        categoriaId = creada.id;

        const duplicado = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: 'HTTP_CAT_N_' + sufijo, descripcion: null }
        });

        assert.equal(duplicado.estado, 400, JSON.stringify(duplicado.cuerpo));
        assert.equal(duplicado.cuerpo?.error, `Ya existe otra categoría con el nombre «${nombreAlta}».`);

        const edicion = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { id: categoriaId, nombre: '  Http_Cat_E_' + sufijo + '  ', descripcion: null }
        });

        assert.equal(edicion.estado, 201, JSON.stringify(edicion.cuerpo));

        const trasEdicion = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];
        const editada = trasEdicion.find((fila) => fila.id === categoriaId);

        assert.ok(editada, 'la categoría editada debe conservar su id');
        assert.equal(editada.nombre, nombreEdit);
        assert.equal(editada.descripcion, 'Desc inicial');

        const edicion2 = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { id: categoriaId, nombre: '  HTTP_CAT_E_' + sufijo + '  ', descripcion: 'Desc editada' }
        });

        assert.equal(edicion2.estado, 201, JSON.stringify(edicion2.cuerpo));

        const trasEdicion2 = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];
        const editada2 = trasEdicion2.find((fila) => fila.id === categoriaId);

        assert.ok(editada2, 'la categoría debe conservar su id tras la segunda edición');
        assert.equal(editada2.nombre, nombreEdit);
        assert.equal(editada2.descripcion, 'Desc editada');
    } finally {
        if (categoriaId) {
            await peticion('DELETE', '/api/categorias', { token: banco.tokens.admin, cuerpo: { categoriaIds: [categoriaId] } });
        }
    }
});

test('GET /api/ahorros/periodicidades exige sesión y devuelve periodicidades con cualquier rol con lectura', async () => {
    const sinToken = await peticion('GET', '/api/ahorros/periodicidades');

    assert.equal(sinToken.estado, 401, JSON.stringify(sinToken.cuerpo));
    assert.equal(sinToken.cuerpo?.message, 'Se requiere token de autenticación');

    for (const token of [banco.tokens.admin, banco.tokens.reader, banco.tokens.mixto]) {
        const respuesta = await peticion('GET', '/api/ahorros/periodicidades', { token });

        assert.equal(respuesta.estado, 200, JSON.stringify(respuesta.cuerpo));
        assert.ok(Array.isArray(respuesta.cuerpo) && respuesta.cuerpo.length > 0, 'debe devolver un array no vacío');
        assert.ok(respuesta.cuerpo.every((valor) => typeof valor === 'string'), 'cada elemento debe ser texto');
        assert.ok(respuesta.cuerpo.includes('mensual'), 'debe incluir mensual');
        assert.ok(respuesta.cuerpo.includes('anual'), 'debe incluir anual');
    }
});

test('POST /api/ahorros normaliza concepto, conserva descripción y privacidad y permite editar ahorrado sin movimientos', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const conceptoAlta = 'http_aho_n_' + sufijo;
    const conceptoEdit = 'http_aho_e_' + sufijo;
    let ahorroId = null;

    try {
        const alta = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.admin,
            cuerpo: {
                concepto: '  Http_Aho_N_' + sufijo + '  ',
                descripcion: 'Desc inicial',
                ahorrado: 50,
                activo: 1,
                es_privado: 1
            }
        });

        assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));

        const lista = (await peticion('GET', '/api/ahorros', { token: banco.tokens.admin })).cuerpo ?? [];
        const creado = lista.find((fila) => fila.concepto === conceptoAlta);

        assert.ok(creado, 'el ahorro debe haberse guardado normalizado en minúsculas');
        assert.equal(creado.descripcion, 'Desc inicial');
        assert.equal(Number(creado.ahorrado), 50);
        assert.equal(creado.fecha_objetivo, null);
        assert.equal(creado.periodicidad, null);
        assert.equal(creado.importe_periodico, null);
        assert.equal(Number(creado.es_privado), 1);
        ahorroId = creado.id;

        const edicionSinMovs = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.admin,
            cuerpo: {
                id: ahorroId,
                concepto: '  Http_Aho_E_' + sufijo + '  ',
                descripcion: null,
                ahorrado: 75.5,
                activo: 1
            }
        });

        assert.equal(edicionSinMovs.estado, 201, JSON.stringify(edicionSinMovs.cuerpo));

        const trasEdicion = (await peticion('GET', '/api/ahorros', { token: banco.tokens.admin })).cuerpo ?? [];
        const editado = trasEdicion.find((fila) => fila.id === ahorroId);

        assert.ok(editado, 'el ahorro editado debe conservar su id');
        assert.equal(editado.concepto, conceptoEdit);
        assert.equal(editado.descripcion, 'Desc inicial');
        assert.equal(Number(editado.ahorrado), 75.5);
        assert.equal(Number(editado.es_privado), 1, 'omitir es_privado conserva el valor');

        const edicionPublico = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.admin,
            cuerpo: {
                id: ahorroId,
                concepto: conceptoEdit,
                descripcion: null,
                ahorrado: 75.5,
                activo: 1,
                es_privado: 0
            }
        });

        assert.equal(edicionPublico.estado, 201, JSON.stringify(edicionPublico.cuerpo));

        const trasPublico = (await peticion('GET', '/api/ahorros', { token: banco.tokens.admin })).cuerpo ?? [];
        assert.equal(Number(trasPublico.find((fila) => fila.id === ahorroId)?.es_privado), 0);

        const ahorradoInvalido = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.admin,
            cuerpo: { id: ahorroId, concepto: conceptoEdit, ahorrado: 'abc', activo: 1 }
        });

        assert.equal(ahorradoInvalido.estado, 400, JSON.stringify(ahorradoInvalido.cuerpo));
        assert.equal(ahorradoInvalido.cuerpo?.error, 'El importe ahorrado no es válido');

        const noExiste = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, concepto: 'http_aho_404_' + sufijo, ahorrado: 10, activo: 1 }
        });

        assert.equal(noExiste.estado, 404, JSON.stringify(noExiste.cuerpo));
        assert.equal(noExiste.cuerpo?.codigo, 'REGISTRO_NO_ENCONTRADO');
    } finally {
        if (ahorroId) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: [ahorroId] } });
        }
    }
});

test('POST /api/ahorros bloquea el cambio de ahorrado con 409 cuando hay movimientos y permite editar el resto (DC-10)', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const concepto = 'http_aho_dc10_' + sufijo;
    let ahorroId = null;

    try {
        ahorroId = await crearAhorro(banco.tokens.usuario, concepto);
        const inicio = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { id: ahorroId, concepto, descripcion: 'Inicial', ahorrado: 50, activo: 1 }
        });
        assert.equal(inicio.estado, 201, JSON.stringify(inicio.cuerpo));

        await crearMovimiento(banco.tokens.usuario, ahorroId, 25);

        const rechazo = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { id: ahorroId, concepto, descripcion: 'No debe cambiar', ahorrado: 90, activo: 1 }
        });

        assert.equal(rechazo.estado, 409, JSON.stringify(rechazo.cuerpo));
        assert.equal(
            rechazo.cuerpo?.error,
            'No se puede modificar el importe ahorrado de un ahorro con movimientos; añade un movimiento positivo o negativo'
        );

        const permitido = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { id: ahorroId, concepto, descripcion: 'Desc editada', ahorrado: '75.00', activo: 0 }
        });

        assert.equal(permitido.estado, 201, JSON.stringify(permitido.cuerpo));

        const lista = (await peticion('GET', '/api/ahorros', { token: banco.tokens.admin })).cuerpo ?? [];
        const fila = lista.find((a) => a.id === ahorroId);

        assert.ok(fila, 'el ahorro debe seguir existiendo');
        assert.equal(Number(fila.ahorrado), 75);
        assert.equal(fila.descripcion, 'Desc editada');
        assert.equal(Number(fila.activo), 0);
    } finally {
        if (ahorroId) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: [ahorroId] } });
        }
    }
});

test('POST /api/ahorros/movimientos valida entrada, ajusta ahorrado en alta, retirada y edición y conserva descripción', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const concepto = 'http_aho_mov_' + sufijo;
    let ahorroId = null;

    try {
        ahorroId = await crearAhorro(banco.tokens.usuario, concepto);

        const sinFecha = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: ahorroId, importe: 10, tipo: 'regular' }
        });
        assert.equal(sinFecha.estado, 400, JSON.stringify(sinFecha.cuerpo));
        assert.equal(sinFecha.cuerpo?.error, 'Faltan campos obligatorios: fecha y tipo');

        const sinTipo = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: ahorroId, importe: 10, fecha: ANIO + '-03-10' }
        });
        assert.equal(sinTipo.estado, 400, JSON.stringify(sinTipo.cuerpo));
        assert.equal(sinTipo.cuerpo?.error, 'Faltan campos obligatorios: fecha y tipo');

        for (const importeInvalido of [null, 'abc']) {
            const resp = await peticion('POST', '/api/ahorros/movimientos', {
                token: banco.tokens.usuario,
                cuerpo: { ahorro_id: ahorroId, importe: importeInvalido, fecha: ANIO + '-03-10', tipo: 'regular' }
            });
            assert.equal(resp.estado, 400, JSON.stringify(resp.cuerpo));
            assert.equal(resp.cuerpo?.error, 'El importe del movimiento no es válido');
        }

        const ahorroInvalido = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: 'abc', importe: 10, fecha: ANIO + '-03-10', tipo: 'regular' }
        });
        assert.equal(ahorroInvalido.estado, 400, JSON.stringify(ahorroInvalido.cuerpo));

        const ahorroNoExiste = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: 999999, importe: 10, fecha: ANIO + '-03-10', tipo: 'regular' }
        });
        assert.equal(ahorroNoExiste.estado, 404, JSON.stringify(ahorroNoExiste.cuerpo));

        const movNoExiste = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { id: 999999, ahorro_id: ahorroId, importe: 10, fecha: ANIO + '-03-10', tipo: 'regular' }
        });
        assert.equal(movNoExiste.estado, 404, JSON.stringify(movNoExiste.cuerpo));

        const alta1 = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: ahorroId, importe: 25.5, fecha: ANIO + '-03-10', tipo: 'regular', descripcion: 'Aporte 1' }
        });
        assert.equal(alta1.estado, 201, JSON.stringify(alta1.cuerpo));

        const alta2 = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: ahorroId, importe: -5.25, fecha: ANIO + '-02-01', tipo: 'extraordinario', descripcion: 'Retirada' }
        });
        assert.equal(alta2.estado, 201, JSON.stringify(alta2.cuerpo));

        const movsTrasAltas = (await peticion('GET', '/api/ahorros/' + ahorroId + '/movimientos', { token: banco.tokens.usuario })).cuerpo ?? [];
        assert.equal(movsTrasAltas.length, 2);
        assert.equal(movsTrasAltas[0].fecha, ANIO + '-02-01', 'debe ordenar por fecha ASC');
        assert.equal(movsTrasAltas[1].fecha, ANIO + '-03-10');

        const ahorroTrasAltas = ((await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? []).find((a) => a.id === ahorroId);
        assert.equal(Number(ahorroTrasAltas.ahorrado), 20.25);

        const mov1Id = movsTrasAltas[1].id;
        const editImporte = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { id: mov1Id, ahorro_id: ahorroId, importe: 30.75, fecha: ANIO + '-03-10', tipo: 'regular', descripcion: null }
        });
        assert.equal(editImporte.estado, 201, JSON.stringify(editImporte.cuerpo));

        const movsTrasEdit1 = (await peticion('GET', '/api/ahorros/' + ahorroId + '/movimientos', { token: banco.tokens.usuario })).cuerpo ?? [];
        const mov1Editado = movsTrasEdit1.find((m) => m.id === mov1Id);
        assert.equal(Number(mov1Editado.importe), 30.75);
        assert.equal(mov1Editado.descripcion, 'Aporte 1', 'descripcion null conserva la existente');

        const ahorroTrasEdit1 = ((await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? []).find((a) => a.id === ahorroId);
        assert.equal(Number(ahorroTrasEdit1.ahorrado), 25.5);

        const editDesc = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { id: mov1Id, ahorro_id: ahorroId, importe: 30.75, fecha: ANIO + '-03-11', tipo: 'regular', descripcion: 'Aporte editado' }
        });
        assert.equal(editDesc.estado, 201, JSON.stringify(editDesc.cuerpo));

        const movsTrasEdit2 = (await peticion('GET', '/api/ahorros/' + ahorroId + '/movimientos', { token: banco.tokens.usuario })).cuerpo ?? [];
        assert.equal(movsTrasEdit2.find((m) => m.id === mov1Id)?.descripcion, 'Aporte editado');
        const ahorroTrasEdit2 = ((await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? []).find((a) => a.id === ahorroId);
        assert.equal(Number(ahorroTrasEdit2.ahorrado), 25.5, 'sin cambio de importe el saldo no varía');
    } finally {
        if (ahorroId) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: [ahorroId] } });
        }
    }
});

test('DELETE /api/ahorros/movimientos/:id borra el movimiento, resta su importe de ahorrado y valida errores y roles', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const concepto = 'http_aho_dm_' + sufijo;
    let ahorroId = null;

    try {
        ahorroId = await crearAhorro(banco.tokens.usuario, concepto);
        const mov = await crearMovimiento(banco.tokens.usuario, ahorroId, 18.5);

        const sinToken = await peticion('DELETE', '/api/ahorros/movimientos/' + mov.id);
        assert.equal(sinToken.estado, 401, JSON.stringify(sinToken.cuerpo));

        for (const token of [banco.tokens.reader, banco.tokens.limited, banco.tokens.mixto]) {
            const denegado = await peticion('DELETE', '/api/ahorros/movimientos/' + mov.id, { token });
            assert.equal(denegado.estado, 403, JSON.stringify(denegado.cuerpo));
        }

        const idInvalido = await peticion('DELETE', '/api/ahorros/movimientos/abc', { token: banco.tokens.usuario });
        assert.equal(idInvalido.estado, 400, JSON.stringify(idInvalido.cuerpo));

        const noExiste = await peticion('DELETE', '/api/ahorros/movimientos/999999', { token: banco.tokens.usuario });
        assert.equal(noExiste.estado, 404, JSON.stringify(noExiste.cuerpo));

        const baja = await peticion('DELETE', '/api/ahorros/movimientos/' + mov.id, { token: banco.tokens.usuario });
        assert.equal(baja.estado, 200, JSON.stringify(baja.cuerpo));
        assert.equal(baja.cuerpo?.message, 'Movimiento eliminado correctamente');

        const movs = (await peticion('GET', '/api/ahorros/' + ahorroId + '/movimientos', { token: banco.tokens.usuario })).cuerpo ?? [];
        assert.equal(movs.length, 0);

        const ahorro = ((await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? []).find((a) => a.id === ahorroId);
        assert.equal(Number(ahorro.ahorrado), 0);
        assert.equal(Number(ahorro.modificado_por), USUARIOS.usuario.id);
    } finally {
        if (ahorroId) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: [ahorroId] } });
        }
    }
});

test('DELETE /api/ahorros valida errores, aplica roles y borra en cascada con movimientos (F-10, F-43)', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const concepto = 'http_aho_del_' + sufijo;
    let ahorroId = null;

    try {
        ahorroId = await crearAhorro(banco.tokens.usuario, concepto);
        await crearMovimiento(banco.tokens.usuario, ahorroId, 12);

        const sinToken = await peticion('DELETE', '/api/ahorros', { cuerpo: { savings: [ahorroId] } });
        assert.equal(sinToken.estado, 401, JSON.stringify(sinToken.cuerpo));

        for (const token of [banco.tokens.reader, banco.tokens.limited, banco.tokens.mixto]) {
            const denegado = await peticion('DELETE', '/api/ahorros', { token, cuerpo: { savings: [ahorroId] } });
            assert.equal(denegado.estado, 403, JSON.stringify(denegado.cuerpo));
        }

        for (const cuerpo of [{}, { savings: [] }, { savings: [0] }]) {
            const invalido = await peticion('DELETE', '/api/ahorros', { token: banco.tokens.usuario, cuerpo });
            assert.equal(invalido.estado, 400, JSON.stringify(invalido.cuerpo));
        }

        const noExiste = await peticion('DELETE', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { savings: [999999] } });
        assert.equal(noExiste.estado, 404, JSON.stringify(noExiste.cuerpo));

        const borrado = await peticion('DELETE', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { savings: [ahorroId] } });
        assert.equal(borrado.estado, 200, JSON.stringify(borrado.cuerpo));
        assert.equal(borrado.cuerpo?.message, 'Ahorro(s) eliminado(s) correctamente');

        const lista = (await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? [];
        assert.equal(lista.some((a) => a.id === ahorroId), false);

        const movs = await peticion('GET', '/api/ahorros/' + ahorroId + '/movimientos', { token: banco.tokens.usuario });
        assert.equal(movs.estado, 404, JSON.stringify(movs.cuerpo));
        ahorroId = null;
    } finally {
        if (ahorroId) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: [ahorroId] } });
        }
    }
});

test('POST /api/ahorros/movimientos revierte el movimiento si falla la actualización de ahorrado (atomicidad)', async () => {
    const sufijo = String(Date.now()).slice(-8);
    const concepto = 'http_aho_m10_' + sufijo;
    const conceptoAux = 'http_aho_m10b_' + sufijo;
    let ahorroId = null;
    let auxId = null;

    try {
        ahorroId = await crearAhorro(banco.tokens.usuario, concepto);
        const inicio = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { id: ahorroId, concepto, ahorrado: 60000000, activo: 1 }
        });
        assert.equal(inicio.estado, 201, JSON.stringify(inicio.cuerpo));

        const fallo = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: ahorroId, importe: 50000000, fecha: ANIO + '-05-01', tipo: 'regular' }
        });
        assert.equal(fallo.estado, 409, 'el desbordamiento de ahorrado debe responder 409: ' + JSON.stringify(fallo));
        assert.equal(fallo.cuerpo?.error, 'La operación hace que el saldo ahorrado supere el límite permitido.');

        // Otra operación transaccional inocua para evitar que una transacción sin rollback quede oculta al leer
        auxId = await crearAhorro(banco.tokens.usuario, conceptoAux);
        await crearMovimiento(banco.tokens.usuario, auxId, 5);

        const movs = (await peticion('GET', '/api/ahorros/' + ahorroId + '/movimientos', { token: banco.tokens.usuario })).cuerpo ?? [];
        assert.equal(movs.length, 0, 'el movimiento no debe persistir tras el fallo');

        const ahorro = ((await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? []).find((a) => a.id === ahorroId);
        assert.equal(Number(ahorro.ahorrado), 60000000, 'el saldo ahorrado debe permanecer intacto');
    } finally {
        const ids = [ahorroId, auxId].filter(Boolean);
        if (ids.length) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: ids } });
        }
    }
});

test('POST /api/ahorros valida entradas inválidas con 400 en alta y edición y acepta límites válidos (F-66)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const conceptoBase = 'http_f66_' + sufijo;
    const emoji30 = '😀'.repeat(30);
    let ahorroId = null;
    let emojiId = null;

    try {
        const invalidosAlta = [
            { descripcion: null, ahorrado: 0, activo: 1 },
            { concepto: null, ahorrado: 0, activo: 1 },
            { concepto: '', ahorrado: 0, activo: 1 },
            { concepto: '   ', ahorrado: 0, activo: 1 },
            { concepto: 123, ahorrado: 0, activo: 1 },
            { concepto: 'a'.repeat(31), ahorrado: 0, activo: 1 },
            { concepto: '😀'.repeat(31), ahorrado: 0, activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, descripcion: 'd'.repeat(256), ahorrado: 0, activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, descripcion: 123, ahorrado: 0, activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 'abc', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: '', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: ' ', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: true, activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: '1e3', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 100000000, activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: -100000000, activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, fecha_objetivo: 'no-es-fecha', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, fecha_objetivo: '', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, fecha_objetivo: '2026-02-31', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, fecha_objetivo: '2026-02-29', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, fecha_objetivo: '2026-01-31T00:00:00Z', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, periodicidad: 'semanal', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, periodicidad: '', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, importe_periodico: 'abc', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, importe_periodico: '', activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, importe_periodico: 100000000, activo: 1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, activo: null },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, activo: '' },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, activo: 2 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, activo: -1 },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, activo: true },
            { concepto: 'http_f66_inv_' + sufijo, ahorrado: 0, activo: 'abc' }
        ];

        const antes = (await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? [];
        for (const cuerpo of invalidosAlta) {
            const resp = await peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo });
            assert.equal(resp.estado, 400, `alta inválida debía dar 400 para ${JSON.stringify(cuerpo)}: ${JSON.stringify(resp.cuerpo)}`);
        }
        const despues = (await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? [];
        assert.equal(despues.length, antes.length, 'ninguna entrada inválida en alta debe crear filas');

        // Límites válidos: 30 emojis, periodicidad en mayúsculas, fecha bisiesta real, importe_periodico positivo y activo string '0'
        const altaEmoji = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: {
                concepto: emoji30,
                descripcion: 'd'.repeat(255),
                ahorrado: '-50.25',
                fecha_objetivo: '2028-02-29',
                periodicidad: 'MENSUAL',
                importe_periodico: 25.5,
                activo: '0'
            }
        });
        assert.equal(altaEmoji.estado, 201, JSON.stringify(altaEmoji.cuerpo));
        const listaTrasEmoji = (await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? [];
        const filaEmoji = listaTrasEmoji.find((a) => a.concepto === emoji30);
        assert.ok(filaEmoji, '30 emojis deben guardarse');
        emojiId = filaEmoji.id;
        assert.equal(filaEmoji.periodicidad, 'mensual');
        assert.equal(Number(filaEmoji.activo), 0);

        ahorroId = await crearAhorro(banco.tokens.usuario, conceptoBase);
        const invalidosEdicion = [
            { id: ahorroId, ahorrado: 0, activo: 1 },
            { id: ahorroId, concepto: null, ahorrado: 0, activo: 1 },
            { id: ahorroId, concepto: '   ', ahorrado: 0, activo: 1 },
            { id: ahorroId, concepto: 'a'.repeat(31), ahorrado: 0, activo: 1 },
            { id: ahorroId, concepto: conceptoBase, ahorrado: '', activo: 1 },
            { id: ahorroId, concepto: conceptoBase, ahorrado: 100000000, activo: 1 },
            { id: ahorroId, concepto: conceptoBase, ahorrado: 0, fecha_objetivo: '2026-02-31', activo: 1 },
            { id: ahorroId, concepto: conceptoBase, ahorrado: 0, periodicidad: 'semanal', activo: 1 },
            { id: ahorroId, concepto: conceptoBase, ahorrado: 0, importe_periodico: 'abc', activo: 1 },
            { id: ahorroId, concepto: conceptoBase, ahorrado: 0, activo: null }
        ];
        for (const cuerpo of invalidosEdicion) {
            const resp = await peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo });
            assert.equal(resp.estado, 400, `edición inválida debía dar 400 para ${JSON.stringify(cuerpo)}: ${JSON.stringify(resp.cuerpo)}`);
        }
        const filaBase = ((await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? []).find((a) => a.id === ahorroId);
        assert.equal(filaBase.concepto, conceptoBase, 'el ahorro editado no debe cambiar tras rechazos');
    } finally {
        const ids = [ahorroId, emojiId].filter(Boolean);
        if (ids.length) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: ids } });
        }
    }
});

test('POST /api/ahorros rechaza importe_periodico negativo en alta, edición y pushSaving directo y conserva el contrato (U-30)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const conceptoBase = 'http_u30_' + sufijo;
    const ids = [];

    try {
        // Grupo (a) alta: negativos rechazados con 400 sin escribir filas
        const [[antes]] = await banco.db.query('SELECT COUNT(*) AS n FROM ahorros');
        for (const negativo of [-10, '-10', -0.001, '-0.01', '-99999999.99']) {
            const resp = await peticion('POST', '/api/ahorros', {
                token: banco.tokens.usuario,
                cuerpo: { concepto: 'http_u30_neg_' + sufijo, ahorrado: 0, importe_periodico: negativo, activo: 1 }
            });
            assert.equal(resp.estado, 400, `alta con ${JSON.stringify(negativo)} debía dar 400`);
            assert.equal(resp.cuerpo?.error, 'El ahorro sugerido no puede ser negativo.');
        }
        const [[despues]] = await banco.db.query('SELECT COUNT(*) AS n FROM ahorros');
        assert.equal(Number(despues.n), Number(antes.n), 'ningún rechazo en alta debe crear filas');

        // Grupos (e), (f), (g) en alta
        for (const [etiqueta, valor, esperado] of [
            ['menos-cero', -0, '0.00'],
            ['str-menos-cero', '-0', '0.00'],
            ['str-menos-cero-dec', '-0.00', '0.00'],
            ['cero', 0, '0.00'],
            ['null', null, null],
            ['positivo', 5.5, '5.50'],
            ['maximo', 99999999.99, '99999999.99']
        ]) {
            const c = `u30_${etiqueta}_${sufijo}`.slice(0, 30);
            const resp = await peticion('POST', '/api/ahorros', {
                token: banco.tokens.usuario,
                cuerpo: { concepto: c, ahorrado: 0, importe_periodico: valor, activo: 1 }
            });
            assert.equal(resp.estado, 201, `alta ${etiqueta}: ${JSON.stringify(resp.cuerpo)}`);
            const [[fila]] = await banco.db.query('SELECT id, importe_periodico FROM ahorros WHERE concepto = ?', [c]);
            assert.ok(fila, c);
            ids.push(fila.id);
            assert.equal(fila.importe_periodico, esperado, etiqueta);
        }

        const cOmitido = `u30_omitido_${sufijo}`.slice(0, 30);
        const respOmitido = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { concepto: cOmitido, ahorrado: 0, activo: 1 }
        });
        assert.equal(respOmitido.estado, 201);
        const [[filaOmitido]] = await banco.db.query('SELECT id, importe_periodico FROM ahorros WHERE concepto = ?', [cOmitido]);
        ids.push(filaOmitido.id);
        assert.equal(filaOmitido.importe_periodico, null);

        for (const [malo, msg] of [
            ['', 'El ahorro sugerido no es válido.'],
            ['abc', 'El ahorro sugerido no es válido.'],
            [100000000, 'El ahorro sugerido supera el límite permitido.'],
            [-100000000, 'El ahorro sugerido supera el límite permitido.']
        ]) {
            const resp = await peticion('POST', '/api/ahorros', {
                token: banco.tokens.usuario,
                cuerpo: { concepto: 'http_u30_lim_' + sufijo, ahorrado: 0, importe_periodico: malo, activo: 1 }
            });
            assert.equal(resp.estado, 400);
            assert.equal(resp.cuerpo?.error, msg);
        }

        // Base para edición
        const rBase = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { concepto: conceptoBase, ahorrado: 0, importe_periodico: 10, activo: 1 }
        });
        assert.equal(rBase.estado, 201);
        const [[filaBase]] = await banco.db.query('SELECT id FROM ahorros WHERE concepto = ?', [conceptoBase]);
        const ahorroId = filaBase.id;
        ids.push(ahorroId);

        // Grupo (a) edición
        for (const negativo of [-10, '-0.01', -0.001]) {
            const resp = await peticion('POST', '/api/ahorros', {
                token: banco.tokens.usuario,
                cuerpo: { id: ahorroId, concepto: conceptoBase, ahorrado: 0, importe_periodico: negativo, activo: 1 }
            });
            assert.equal(resp.estado, 400);
            assert.equal(resp.cuerpo?.error, 'El ahorro sugerido no puede ser negativo.');
        }
        const [[trasNeg]] = await banco.db.query('SELECT importe_periodico FROM ahorros WHERE id = ?', [ahorroId]);
        assert.equal(trasNeg.importe_periodico, '10.00', 'la edición rechazada no debe alterar importe_periodico');

        for (const [valor, esperado] of [[0, '0.00'], ['-0.00', '0.00'], [null, null], [5.5, '5.50']]) {
            const resp = await peticion('POST', '/api/ahorros', {
                token: banco.tokens.usuario,
                cuerpo: { id: ahorroId, concepto: conceptoBase, ahorrado: 0, importe_periodico: valor, activo: 1 }
            });
            assert.equal(resp.estado, 201);
            const [[f]] = await banco.db.query('SELECT importe_periodico FROM ahorros WHERE id = ?', [ahorroId]);
            assert.equal(f.importe_periodico, esperado);
        }

        // Grupos (b), (c), (d): precedencias
        for (const [cuerpo, tok, estadoEsp, msgEsp] of [
            [{ concepto: '', importe_periodico: -10, activo: 1 }, banco.tokens.usuario, 400, 'El concepto del ahorro es obligatorio.'],
            [{ concepto: conceptoBase, fecha_objetivo: '2026-02-31', importe_periodico: -10, activo: 1 }, banco.tokens.usuario, 400, 'La fecha objetivo debe ser una fecha válida (YYYY-MM-DD).'],
            [{ id: 'abc', concepto: conceptoBase, importe_periodico: -10, activo: 1 }, banco.tokens.usuario, 400, 'El parámetro id debe ser un número entero positivo'],
            [{ concepto: conceptoBase, importe_periodico: -10, es_privado: 2, activo: 1 }, banco.tokens.usuario, 400, 'El campo es_privado debe ser 0 o 1'],
            [{ concepto: conceptoBase, importe_periodico: -10, activo: 1 }, banco.tokens.reader, 403, 'No tienes permisos para realizar esta acción'],
            [{ concepto: conceptoBase, importe_periodico: -10, activo: 2 }, banco.tokens.usuario, 400, 'El ahorro sugerido no puede ser negativo.'],
            [{ concepto: conceptoBase, importe_periodico: -10, periodicidad: 'semanal', activo: 1 }, banco.tokens.usuario, 400, 'El ahorro sugerido no puede ser negativo.'],
            [{ id: 999999, concepto: conceptoBase, importe_periodico: -10, activo: 1 }, banco.tokens.admin, 400, 'El ahorro sugerido no puede ser negativo.'],
            [{ id: ahorroId, concepto: conceptoBase, importe_periodico: -10, activo: 1 }, banco.tokens.limited, 400, 'El ahorro sugerido no puede ser negativo.']
        ]) {
            const resp = await peticion('POST', '/api/ahorros', { token: tok, cuerpo });
            assert.equal(resp.estado, estadoEsp, JSON.stringify(cuerpo));
            assert.equal(resp.cuerpo?.error ?? resp.cuerpo?.message, msgEsp, JSON.stringify(cuerpo));
        }

        // Grupo (c): ahorro con movimiento + conflicto ahorrado + importe_periodico negativo -> 400
        const rMov = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: ahorroId, importe: -15.5, fecha: ANIO + '-05-01', tipo: 'regular' }
        });
        assert.equal(rMov.estado, 201, 'grupo (h): movimiento negativo sigue aceptándose');

        const rConflicto = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { id: ahorroId, concepto: conceptoBase, ahorrado: 999, importe_periodico: -10, activo: 1 }
        });
        assert.equal(rConflicto.estado, 400);
        assert.equal(rConflicto.cuerpo?.error, 'El ahorro sugerido no puede ser negativo.');

        // Grupo (h): ahorrado negativo sigue aceptándose en alta
        const cAhorradoNeg = `u30_ahneg_${sufijo}`.slice(0, 30);
        const rAhNeg = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { concepto: cAhorradoNeg, ahorrado: -50, importe_periodico: 0, activo: 1 }
        });
        assert.equal(rAhNeg.estado, 201);
        const [[fAhNeg]] = await banco.db.query('SELECT id, ahorrado FROM ahorros WHERE concepto = ?', [cAhorradoNeg]);
        ids.push(fAhNeg.id);
        assert.equal(fAhNeg.ahorrado, '-50.00');

        // Grupo (i): pushSaving directo rechaza con 400 antes de abrir conexión
        const { pushSaving } = await import('../src/db/db_utilsSav.mjs');
        const { ErrorDeNegocio } = await import('../src/utils/errorDeNegocio.mjs');
        // Firma posicional en backend/src/db/db_utilsSav.mjs:174:
        // pushSaving(id, concepto, descripcion = null, ahorrado = 0, fecha_objetivo = null, periodicidad = null, importe_periodico = null, activo = 1, propietario_id, es_privado = null, usuarioId = null)
        const guardarAhorroDirecto = ({
            id,
            concepto,
            descripcion = null,
            ahorrado = 0,
            fecha_objetivo = null,
            periodicidad = null,
            importe_periodico = null,
            activo = 1,
            propietario_id = 2,
            es_privado = null,
            usuarioId = 2
        }) => pushSaving(id, concepto, descripcion, ahorrado, fecha_objetivo, periodicidad, importe_periodico, activo, propietario_id, es_privado, usuarioId);
        const cDir = `u30_dir_${sufijo}`.slice(0, 30);
        await assert.rejects(
            () => guardarAhorroDirecto({ concepto: cDir, importe_periodico: -10 }),
            (err) => err instanceof ErrorDeNegocio && err.status === 400 && err.message === 'El ahorro sugerido no puede ser negativo.'
        );
        const [[filaDir]] = await banco.db.query('SELECT id FROM ahorros WHERE concepto = ?', [cDir]);
        assert.equal(filaDir, undefined, 'pushSaving directo rechazado no debe insertar fila');
    } finally {
        if (ids.length) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: ids } });
        }
    }
});

test('POST /api/ahorros/movimientos valida entradas inválidas con 400 en alta y edición (F-66)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const concepto = 'http_f66_m_' + sufijo;
    let ahorroId = null;

    try {
        ahorroId = await crearAhorro(banco.tokens.usuario, concepto);
        const mov = await crearMovimiento(banco.tokens.usuario, ahorroId, 10);

        const invalidos = [
            { importe: '', fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: ' ', fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: true, fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: false, fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: [], fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: [5], fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: '1e3', fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: 'Infinity', fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: '-Infinity', fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: 100000000, fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: -100000000, fecha: ANIO + '-05-01', tipo: 'regular' },
            { importe: 10, fecha: 'no-es-fecha', tipo: 'regular' },
            { importe: 10, fecha: '2026-02-31', tipo: 'regular' },
            { importe: 10, fecha: '2026-02-29', tipo: 'regular' },
            { importe: 10, fecha: '   ', tipo: 'regular' },
            { importe: 10, fecha: '2026-05-01T10:00:00Z', tipo: 'regular' },
            { importe: 10, fecha: ANIO + '-05-01', tipo: 'otro' },
            { importe: 10, fecha: ANIO + '-05-01', tipo: '   ' },
            { importe: 10, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: 'd'.repeat(256) },
            { importe: 10, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: '😀'.repeat(256) },
            { importe: 10, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: 123 }
        ];

        for (const datos of invalidos) {
            const respAlta = await peticion('POST', '/api/ahorros/movimientos', {
                token: banco.tokens.usuario,
                cuerpo: { ahorro_id: ahorroId, ...datos }
            });
            assert.equal(respAlta.estado, 400, `alta mov inválida debía dar 400 para ${JSON.stringify(datos)}: ${JSON.stringify(respAlta.cuerpo)}`);

            const respEdit = await peticion('POST', '/api/ahorros/movimientos', {
                token: banco.tokens.usuario,
                cuerpo: { id: mov.id, ahorro_id: ahorroId, ...datos }
            });
            assert.equal(respEdit.estado, 400, `edición mov inválida debía dar 400 para ${JSON.stringify(datos)}: ${JSON.stringify(respEdit.cuerpo)}`);
        }

        // 'REGULAR' sin distinguir mayúsculas y descripción vacía se siguen aceptando
        const okUpper = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: ahorroId, importe: '5.00', fecha: '2028-02-29', tipo: 'REGULAR', descripcion: '' }
        });
        assert.equal(okUpper.estado, 201, JSON.stringify(okUpper.cuerpo));

        const ahorro = ((await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? []).find((a) => a.id === ahorroId);
        assert.equal(Number(ahorro.ahorrado), 15);
    } finally {
        if (ahorroId) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: [ahorroId] } });
        }
    }
});

test('ahorros y movimientos rechazan años anteriores a 1000 y guardan 1000-01-01 (F-78, DC-96)', async () => {
    const concepto = 'http_f78_' + String(Date.now()).slice(-6);
    const token = banco.tokens.usuario;
    let ahorroId = null;
    try {
        ahorroId = await crearAhorro(token, concepto);
        const guardar = (fecha_objetivo) => peticion('POST', '/api/ahorros', { token, cuerpo: { id: ahorroId, concepto, ahorrado: 0, fecha_objetivo, activo: 1 } });
        const mover = (fecha) => peticion('POST', '/api/ahorros/movimientos', { token, cuerpo: { ahorro_id: ahorroId, importe: 5, fecha, tipo: 'regular' } });
        const leer = async () => (await banco.db.query("SELECT DATE_FORMAT(a.fecha_objetivo, '%Y-%m-%d') AS objetivo, DATE_FORMAT(m.fecha, '%Y-%m-%d') AS movimiento FROM ahorros a LEFT JOIN ahorros_movimientos m ON m.ahorro_id = a.id WHERE a.id = ?", [ahorroId]))[0];

        for (const fecha of ['0099-12-31', '0100-01-01', '0999-12-31']) {
            const ahorro = await guardar(fecha);
            assert.equal(ahorro.estado, 400, fecha);
            assert.equal(ahorro.cuerpo?.error, 'La fecha objetivo debe ser una fecha válida (YYYY-MM-DD).', fecha);
            const movimiento = await mover(fecha);
            assert.equal(movimiento.estado, 400, fecha);
            assert.equal(movimiento.cuerpo?.error, 'La fecha del movimiento debe ser una fecha válida (YYYY-MM-DD).', fecha);
        }
        assert.deepEqual((await leer()).map((f) => ({ ...f })), [{ objetivo: null, movimiento: null }], 'los rechazos no escriben');

        const ahorro = await guardar('1000-01-01');
        assert.equal(ahorro.estado, 201, JSON.stringify(ahorro.cuerpo));
        const movimiento = await mover('1000-01-01');
        assert.equal(movimiento.estado, 201, JSON.stringify(movimiento.cuerpo));
        assert.deepEqual((await leer()).map((f) => ({ ...f })), [{ objetivo: '1000-01-01', movimiento: '1000-01-01' }]);
    } finally {
        if (ahorroId) await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: [ahorroId] } });
    }
});

test('DELETE /api/ahorros/movimientos/:id devuelve 409 y revierte si el ajuste desborda ahorrado (F-66)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const concepto = 'http_f66_del_' + sufijo;
    const conceptoAux = 'http_f66_del_aux_' + sufijo;
    let ahorroId = null;
    let auxId = null;

    try {
        ahorroId = await crearAhorro(banco.tokens.usuario, concepto);
        const init = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { id: ahorroId, concepto, ahorrado: 60000000, activo: 1 }
        });
        assert.equal(init.estado, 201, JSON.stringify(init.cuerpo));

        const rNeg = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: ahorroId, importe: -50000000, fecha: ANIO + '-05-01', tipo: 'regular' }
        });
        assert.equal(rNeg.estado, 201, JSON.stringify(rNeg.cuerpo));
        const rPos = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.usuario,
            cuerpo: { ahorro_id: ahorroId, importe: 50000000, fecha: ANIO + '-05-02', tipo: 'regular' }
        });
        assert.equal(rPos.estado, 201, JSON.stringify(rPos.cuerpo));

        const movsAntes = (await peticion('GET', '/api/ahorros/' + ahorroId + '/movimientos', { token: banco.tokens.usuario })).cuerpo ?? [];
        const movNeg = movsAntes.find((m) => Number(m.importe) === -50000000);
        assert.ok(movNeg, 'debe existir el movimiento negativo');

        const baja = await peticion('DELETE', '/api/ahorros/movimientos/' + movNeg.id, { token: banco.tokens.usuario });
        assert.equal(baja.estado, 409, JSON.stringify(baja.cuerpo));
        assert.equal(baja.cuerpo?.error, 'La operación hace que el saldo ahorrado supere el límite permitido.');

        // Otra operación transaccional inocua para evitar que una transacción sin rollback quede oculta al leer
        auxId = await crearAhorro(banco.tokens.usuario, conceptoAux);
        await crearMovimiento(banco.tokens.usuario, auxId, 5);

        const movsDespues = (await peticion('GET', '/api/ahorros/' + ahorroId + '/movimientos', { token: banco.tokens.usuario })).cuerpo ?? [];
        assert.equal(movsDespues.length, 2, 'el movimiento no debe borrarse tras el 409');
        const ahorro = ((await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario })).cuerpo ?? []).find((a) => a.id === ahorroId);
        assert.equal(Number(ahorro.ahorrado), 60000000, 'ahorrado debe permanecer intacto');
    } finally {
        const ids = [ahorroId, auxId].filter(Boolean);
        if (ids.length) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: ids } });
        }
    }
});

test('POST /api/ahorros y /movimientos validan cuerpo antes de existencia/propiedad sin filtrar información (F-66)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const concepto = 'http_f66_ord_' + sufijo;
    let ahorroId = null;

    try {
        ahorroId = await crearAhorro(banco.tokens.admin, concepto);

        const reader = await peticion('POST', '/api/ahorros', { token: banco.tokens.reader, cuerpo: { concepto: '' } });
        assert.equal(reader.estado, 403, JSON.stringify(reader.cuerpo));

        const limitedAhorroInvalido = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.limited,
            cuerpo: { id: ahorroId, concepto: '', ahorrado: 'abc', activo: 1 }
        });
        assert.equal(limitedAhorroInvalido.estado, 400, JSON.stringify(limitedAhorroInvalido.cuerpo));

        const admin404Invalido = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, concepto: '', ahorrado: 'abc', activo: 1 }
        });
        assert.equal(admin404Invalido.estado, 400, JSON.stringify(admin404Invalido.cuerpo));

        const limitedMovInvalido = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.limited,
            cuerpo: { ahorro_id: ahorroId, importe: '', fecha: 'bad', tipo: 'otro' }
        });
        assert.equal(limitedMovInvalido.estado, 400, JSON.stringify(limitedMovInvalido.cuerpo));

        const adminMov404Invalido = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.admin,
            cuerpo: { ahorro_id: 999999, importe: '', fecha: 'bad', tipo: 'otro' }
        });
        assert.equal(adminMov404Invalido.estado, 400, JSON.stringify(adminMov404Invalido.cuerpo));

        // Periodicidad: forma vacía responde 400 antes de BD; texto fuera del ENUM sigue tras existencia/propiedad (404/403)
        const perVacia404 = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, concepto, periodicidad: '', activo: 1 }
        });
        assert.equal(perVacia404.estado, 400, JSON.stringify(perVacia404.cuerpo));

        const perVacia403 = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.limited,
            cuerpo: { id: ahorroId, concepto, periodicidad: '', activo: 1 }
        });
        assert.equal(perVacia403.estado, 400, JSON.stringify(perVacia403.cuerpo));

        const perEnum404 = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, concepto, periodicidad: 'semanal', activo: 1 }
        });
        assert.equal(perEnum404.estado, 404, JSON.stringify(perEnum404.cuerpo));

        const perEnum403 = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.limited,
            cuerpo: { id: ahorroId, concepto, periodicidad: 'semanal', activo: 1 }
        });
        assert.equal(perEnum403.estado, 403, JSON.stringify(perEnum403.cuerpo));

        // Con cuerpo válido se mantienen 403 y 404
        const limitedAhorroValido = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.limited,
            cuerpo: { id: ahorroId, concepto, ahorrado: 0, activo: 1 }
        });
        assert.equal(limitedAhorroValido.estado, 403, JSON.stringify(limitedAhorroValido.cuerpo));

        const adminMov404Valido = await peticion('POST', '/api/ahorros/movimientos', {
            token: banco.tokens.admin,
            cuerpo: { ahorro_id: 999999, importe: 10, fecha: ANIO + '-05-01', tipo: 'regular' }
        });
        assert.equal(adminMov404Valido.estado, 404, JSON.stringify(adminMov404Valido.cuerpo));
    } finally {
        if (ahorroId) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: [ahorroId] } });
        }
    }
});

test('esquema de ahorros y movimientos coincide con las constantes de validacionAhorros (F-66)', async () => {
    const val = await import('../src/utils/validacionAhorros.mjs');
    const [cols] = await banco.db.query(
        `SELECT TABLE_NAME, COLUMN_NAME, CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE, COLUMN_TYPE
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
           AND ((TABLE_NAME = 'ahorros' AND COLUMN_NAME IN ('concepto','descripcion','ahorrado','importe_periodico'))
             OR (TABLE_NAME = 'ahorros_movimientos' AND COLUMN_NAME IN ('importe','tipo','descripcion')))`
    );
    const porClave = Object.fromEntries(cols.map((c) => [`${c.TABLE_NAME}.${c.COLUMN_NAME}`, c]));

    assert.equal(Number(porClave['ahorros.concepto'].CHARACTER_MAXIMUM_LENGTH), val.LONGITUD_MAXIMA_CONCEPTO_AHORRO);
    assert.equal(Number(porClave['ahorros.descripcion'].CHARACTER_MAXIMUM_LENGTH), val.LONGITUD_MAXIMA_DESCRIPCION_AHORRO);
    assert.equal(Number(porClave['ahorros_movimientos.descripcion'].CHARACTER_MAXIMUM_LENGTH), val.LONGITUD_MAXIMA_DESCRIPCION_AHORRO);
    for (const k of ['ahorros.ahorrado', 'ahorros.importe_periodico', 'ahorros_movimientos.importe']) {
        assert.equal(Number(porClave[k].NUMERIC_PRECISION), 10, k);
        assert.equal(Number(porClave[k].NUMERIC_SCALE), 2, k);
    }
    const enumTipo = String(porClave['ahorros_movimientos.tipo'].COLUMN_TYPE)
        .match(/enum\(([^)]+)\)/i)[1]
        .split(',')
        .map((v) => v.replace(/'/g, ''));
    assert.deepEqual(enumTipo, val.TIPOS_MOVIMIENTO_AHORRO);
});

test('POST /api/ahorros valida la longitud del concepto sobre el valor normalizado (F-68)', async () => {
    const concepto16 = 'İ'.repeat(16);
    const concepto15 = 'İ'.repeat(15);
    let ahorroId = null;

    try {
        const alta16 = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { concepto: concepto16, ahorrado: 0, activo: 1 }
        });
        assert.equal(alta16.estado, 400, JSON.stringify(alta16));
        assert.equal(alta16.cuerpo?.error, 'El concepto del ahorro no puede superar los 30 caracteres.');

        const [filas16] = await banco.db.query('SELECT id FROM ahorros WHERE concepto = ?', [concepto16.toLowerCase()]);
        assert.equal(filas16.length, 0, 'no debe crearse ninguna fila con 16 U+0130');

        const alta15 = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { concepto: concepto15, ahorrado: 0, activo: 1 }
        });
        assert.equal(alta15.estado, 201, JSON.stringify(alta15));

        const lista = await peticion('GET', '/api/ahorros', { token: banco.tokens.usuario });
        assert.equal(lista.estado, 200);
        const creado = (lista.cuerpo ?? []).find((a) => a.concepto === concepto15.toLowerCase());
        assert.ok(creado, 'el ahorro con 15 U+0130 debe existir en el listado');
        ahorroId = creado.id;

        const [[fila15]] = await banco.db.query('SELECT concepto, CHAR_LENGTH(concepto) AS len FROM ahorros WHERE id = ?', [ahorroId]);
        assert.equal(fila15.concepto, concepto15.toLowerCase());
        assert.equal(Number(fila15.len), 30);

        const edit16 = await peticion('POST', '/api/ahorros', {
            token: banco.tokens.usuario,
            cuerpo: { id: ahorroId, concepto: concepto16, ahorrado: 0, activo: 1 }
        });
        assert.equal(edit16.estado, 400, JSON.stringify(edit16));
        assert.equal(edit16.cuerpo?.error, 'El concepto del ahorro no puede superar los 30 caracteres.');

        const [[trasEdit]] = await banco.db.query('SELECT concepto FROM ahorros WHERE id = ?', [ahorroId]);
        assert.equal(trasEdit.concepto, concepto15.toLowerCase(), 'el concepto existente debe permanecer intacto');
    } finally {
        if (ahorroId) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: [ahorroId] } });
        }
    }
});

test('POST /api/ahorros y /api/ahorros/movimientos rechazan textos mal formados y conservan las precedencias (O-44)', async () => {
    const MAL = '\ud83d';
    const sufijo = String(Date.now()).slice(-6);
    const ids = [];
    const contar = async () => {
        const [[a]] = await banco.db.query('SELECT COUNT(*) AS n FROM ahorros');
        const [[m]] = await banco.db.query('SELECT COUNT(*) AS n FROM ahorros_movimientos');
        return { ahorros: Number(a.n), movimientos: Number(m.n) };
    };
    const sinEscrituras = async (fn) => {
        const antes = await contar();
        const resultado = await fn();
        assert.deepEqual(await contar(), antes, 'un rechazo no debe escribir filas');
        return resultado;
    };
    const crearAhorro = async (token, concepto) => {
        const alta = await peticion('POST', '/api/ahorros', { token, cuerpo: { concepto, ahorrado: 0, activo: 1 } });
        assert.equal(alta.estado, 201, JSON.stringify(alta));
        const lista = (await peticion('GET', '/api/ahorros', { token: banco.tokens.admin })).cuerpo ?? [];
        const fila = lista.find((a) => a.concepto === concepto);
        ids.push(fila.id);
        return fila.id;
    };

    try {
        const ahorroUsuario = await crearAhorro(banco.tokens.usuario, 'http_o44_aho_' + sufijo);
        const ahorroAdmin = await crearAhorro(banco.tokens.admin, 'http_o44_adm_' + sufijo);
        const altaMov = await peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.usuario, cuerpo: { ahorro_id: ahorroUsuario, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: 'base' } });
        assert.equal(altaMov.estado, 201, JSON.stringify(altaMov));
        const [[filaMov]] = await banco.db.query('SELECT id FROM ahorros_movimientos WHERE ahorro_id = ? ORDER BY id DESC LIMIT 1', [ahorroUsuario]);
        const movimientoId = filaMov.id;

        // (a) Texto mal formado aislado: 201 con U+FFFD pasa a 400 y no escribe
        let r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { concepto: MAL, ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'El concepto del ahorro contiene caracteres no válidos.');

        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { concepto: 'http_o44_ed1_' + sufijo, descripcion: MAL, ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');

        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { id: ahorroUsuario, concepto: 'http_o44_aho_' + sufijo, descripcion: MAL, ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');

        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.usuario, cuerpo: { ahorro_id: ahorroUsuario, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: MAL } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');

        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.usuario, cuerpo: { id: movimientoId, ahorro_id: ahorroUsuario, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: MAL } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');

        // (b) Mal formado con otro defecto de validación: mismo 400, mensaje nuevo (en PADRE_INCORRECTO cambia el código)
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { concepto: MAL, descripcion: MAL, ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'El concepto del ahorro contiene caracteres no válidos.');

        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { concepto: MAL.repeat(31), ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'El concepto del ahorro contiene caracteres no válidos.');

        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { concepto: 'http_o44_d7_' + sufijo, descripcion: MAL, ahorrado: 'abc', activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');

        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { concepto: 'http_o44_d8_' + sufijo, descripcion: MAL.repeat(256), ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');

        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.usuario, cuerpo: { id: movimientoId, ahorro_id: ahorroAdmin, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: MAL } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');
        assert.equal(r.cuerpo?.codigo, undefined);

        // (c) Mal formado con conflicto de estado: 409 → 400 (la validación estática va antes)
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { id: ahorroUsuario, concepto: 'http_o44_aho_' + sufijo, descripcion: MAL, ahorrado: 999, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');

        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { id: ahorroUsuario, concepto: MAL, ahorrado: 999, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'El concepto del ahorro contiene caracteres no válidos.');

        // Con descripción válida se conservan los rechazos de siempre y su código
        r = await peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.usuario, cuerpo: { id: movimientoId, ahorro_id: ahorroAdmin, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: 'v' } });
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.codigo, 'PADRE_INCORRECTO');

        r = await peticion('POST', '/api/ahorros', { token: banco.tokens.usuario, cuerpo: { id: ahorroUsuario, concepto: 'http_o44_aho_' + sufijo, ahorrado: 999, activo: 1 } });
        assert.equal(r.estado, 409, JSON.stringify(r));

        r = await peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.usuario, cuerpo: { id: movimientoId, ahorro_id: ahorroUsuario, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: 'v' } });
        assert.equal(r.estado, 201, JSON.stringify(r));

        // (d) Mal formado con id o ahorro_id inexistente o ajeno: 404/403 -> 400 (la validación precede a existencia y propiedad)
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { id: 999999, concepto: MAL, ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'El concepto del ahorro contiene caracteres no válidos.');
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.limited, cuerpo: { id: ahorroAdmin, concepto: MAL, ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'El concepto del ahorro contiene caracteres no válidos.');
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.admin, cuerpo: { ahorro_id: 999999, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: MAL } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.limited, cuerpo: { ahorro_id: ahorroAdmin, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: MAL } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.usuario, cuerpo: { id: 999999, ahorro_id: ahorroUsuario, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: MAL } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La descripción contiene caracteres no válidos.');

        // Siguen igual: 403 de autorizar, 400 de leerEnteroPositivo, y 404/403 con texto válido
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.reader, cuerpo: { concepto: MAL, ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 403, JSON.stringify(r));
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { id: 'abc', concepto: MAL, ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { id: 999999, concepto: 'http_o44_val_' + sufijo, ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 404, JSON.stringify(r));
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros', { token: banco.tokens.limited, cuerpo: { id: ahorroAdmin, concepto: 'http_o44_val_' + sufijo, ahorrado: 0, activo: 1 } }));
        assert.equal(r.estado, 403, JSON.stringify(r));
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.admin, cuerpo: { ahorro_id: 999999, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: 'v' } }));
        assert.equal(r.estado, 404, JSON.stringify(r));
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.limited, cuerpo: { ahorro_id: ahorroAdmin, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: 'v' } }));
        assert.equal(r.estado, 403, JSON.stringify(r));
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.usuario, cuerpo: { id: 999999, ahorro_id: ahorroUsuario, importe: 0, fecha: ANIO + '-05-01', tipo: 'regular', descripcion: 'v' } }));
        assert.equal(r.estado, 404, JSON.stringify(r));
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.usuario, cuerpo: { ahorro_id: ahorroUsuario, importe: 0, fecha: '2026-02-31', tipo: 'regular', descripcion: MAL } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'La fecha del movimiento debe ser una fecha válida (YYYY-MM-DD).');
        r = await sinEscrituras(() => peticion('POST', '/api/ahorros/movimientos', { token: banco.tokens.usuario, cuerpo: { ahorro_id: ahorroUsuario, importe: 0, fecha: ANIO + '-05-01', tipo: 'otro', descripcion: MAL } }));
        assert.equal(r.estado, 400, JSON.stringify(r));
        assert.equal(r.cuerpo?.error, 'El tipo de movimiento debe ser regular o extraordinario.');

        // Ningún rechazo dejó U+FFFD ni alteró las filas existentes
        const [[fffd]] = await banco.db.query("SELECT COUNT(*) AS n FROM ahorros WHERE INSTR(concepto, _utf8mb4 X'EFBFBD') > 0 OR INSTR(COALESCE(descripcion, ''), _utf8mb4 X'EFBFBD') > 0");
        assert.equal(Number(fffd.n), 0, 'no debe guardarse U+FFFD');
        const [[filaAhorro]] = await banco.db.query('SELECT concepto, descripcion, ahorrado FROM ahorros WHERE id = ?', [ahorroUsuario]);
        assert.equal(filaAhorro.concepto, 'http_o44_aho_' + sufijo);
        assert.equal(filaAhorro.descripcion, null);
        assert.equal(Number(filaAhorro.ahorrado), 0, 'los rechazos no deben alterar ahorrado');
        const [[filaMovimiento]] = await banco.db.query('SELECT descripcion FROM ahorros_movimientos WHERE id = ?', [movimientoId]);
        assert.equal(filaMovimiento.descripcion, 'v');
    } finally {
        for (const id of ids) {
            await peticion('DELETE', '/api/ahorros', { token: banco.tokens.admin, cuerpo: { savings: [id] } });
        }
    }
});

test('POST /api/categorias valida longitud normalizada, Unicode y sustitutos sueltos (F-69)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const ids = [];

    try {
        // 1. 'İ'x16 supera 30 tras normalizar -> 400 sin insertar fila
        const altaI16 = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: 'İ'.repeat(16), descripcion: null }
        });
        assert.equal(altaI16.estado, 400, JSON.stringify(altaI16));
        assert.equal(altaI16.cuerpo?.error, 'El nombre de la categoría no puede superar los 30 caracteres.');

        // 2. 'İ'x15 -> 201 con CHAR_LENGTH(nombre) = 30
        const nombreI15 = 'İ'.repeat(15);
        const altaI15 = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: nombreI15, descripcion: null }
        });
        assert.equal(altaI15.estado, 201, JSON.stringify(altaI15));

        // 3. Emojis 16 y 30 en nombre -> 201 (antes fallaban en UTF-16); 31 -> 400
        const nombreE30 = '😀'.repeat(30);
        const altaE30 = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: nombreE30, descripcion: '😀'.repeat(255) }
        });
        assert.equal(altaE30.estado, 201, JSON.stringify(altaE30));

        const altaE31 = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: '😀'.repeat(31), descripcion: null }
        });
        assert.equal(altaE31.estado, 400, JSON.stringify(altaE31));

        // 4. Descripción 256 emojis -> 400
        const altaDesc256 = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: 'http_f69_d256_' + sufijo, descripcion: '😀'.repeat(256) }
        });
        assert.equal(altaDesc256.estado, 400, JSON.stringify(altaDesc256));
        assert.equal(altaDesc256.cuerpo?.error, 'La descripción de la categoría no puede superar los 255 caracteres.');

        // 5. Sustitutos sueltos (mal formados) -> 400 en nombre y descripción
        const altaMalNombre = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: '\ud83d', descripcion: null }
        });
        assert.equal(altaMalNombre.estado, 400, JSON.stringify(altaMalNombre));
        assert.equal(altaMalNombre.cuerpo?.error, 'El nombre de la categoría contiene caracteres no válidos.');

        const altaMalDesc = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: 'http_f69_mald_' + sufijo, descripcion: 'ok\ud83d' }
        });
        assert.equal(altaMalDesc.estado, 400, JSON.stringify(altaMalDesc));
        assert.equal(altaDesc256.estado, 400);
        assert.equal(altaMalDesc.cuerpo?.error, 'La descripción de la categoría contiene caracteres no válidos.');

        const lista = (await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? [];
        const filaI15 = lista.find((c) => c.nombre === nombreI15.toLowerCase());
        const filaE30 = lista.find((c) => c.nombre === nombreE30);
        assert.ok(filaI15 && filaE30, 'las categorías válidas deben existir');
        ids.push(filaI15.id, filaE30.id);

        const [[bdI15]] = await banco.db.query('SELECT CHAR_LENGTH(nombre) AS nlen FROM categorias WHERE id = ?', [filaI15.id]);
        const [[bdE30]] = await banco.db.query('SELECT CHAR_LENGTH(nombre) AS nlen, CHAR_LENGTH(descripcion) AS dlen FROM categorias WHERE id = ?', [filaE30.id]);
        assert.equal(Number(bdI15.nlen), 30);
        assert.equal(Number(bdE30.nlen), 30);
        assert.equal(Number(bdE30.dlen), 255);

        // 6. Edición existente con entrada inválida -> 400 sin modificar la fila
        const editI16 = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { id: filaI15.id, nombre: 'İ'.repeat(16), descripcion: null }
        });
        assert.equal(editI16.estado, 400, JSON.stringify(editI16));
        const [[trasEdit]] = await banco.db.query('SELECT nombre FROM categorias WHERE id = ?', [filaI15.id]);
        assert.equal(trasEdit.nombre, nombreI15.toLowerCase());

        // 7. Orden (Punto 4): id inexistente + nombre/descripción inválidos -> 400 antes que 404; cuerpo válido -> 404; reader -> 403
        const inv404 = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, nombre: 'İ'.repeat(16), descripcion: null }
        });
        assert.equal(inv404.estado, 400, JSON.stringify(inv404));

        const invMal404 = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, nombre: '\ud83d', descripcion: null }
        });
        assert.equal(invMal404.estado, 400, JSON.stringify(invMal404));

        const val404 = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, nombre: 'http_f69_noexiste_' + sufijo, descripcion: null }
        });
        assert.equal(val404.estado, 404, JSON.stringify(val404));

        const readerInv = await peticion('POST', '/api/categorias', {
            token: banco.tokens.reader,
            cuerpo: { id: 999999, nombre: 'İ'.repeat(16), descripcion: null }
        });
        assert.equal(readerInv.estado, 403, JSON.stringify(readerInv));
    } finally {
        if (ids.length) {
            await peticion('DELETE', '/api/categorias', { token: banco.tokens.admin, cuerpo: { categoriaIds: ids } });
        }
    }
});

test('esquema exhaustivo de todas las columnas VARCHAR en information_schema (C3, F-69)', async () => {
    const valAhorros = await import('../src/utils/validacionAhorros.mjs');
    const valCategorias = await import('../src/utils/validacionCategorias.mjs');
    const valCuentas = await import('../src/utils/validacionCuentas.mjs');
    const valRecibos = await import('../src/utils/validacionRecibos.mjs');
    const valAnticipos = await import('../src/utils/validacionAnticipos.mjs');
    const valUsuarios = await import('../src/utils/validacionUsuarios.mjs');

    const validadas = {
        'ahorros.concepto': valAhorros.LONGITUD_MAXIMA_CONCEPTO_AHORRO,
        'ahorros.descripcion': valAhorros.LONGITUD_MAXIMA_DESCRIPCION_AHORRO,
        'ahorros_movimientos.descripcion': valAhorros.LONGITUD_MAXIMA_DESCRIPCION_AHORRO,
        'categorias.nombre': valCategorias.LONGITUD_MAXIMA_NOMBRE_CATEGORIA,
        'categorias.descripcion': valCategorias.LONGITUD_MAXIMA_DESCRIPCION_CATEGORIA,
        'cuentas.nombre': valCuentas.LONGITUD_MAXIMA_NOMBRE_CUENTA,
        'cuentas.iban': valCuentas.LONGITUD_MAXIMA_IBAN_CUENTA,
        'recibos.concepto': valRecibos.LONGITUD_MAXIMA_CONCEPTO_RECIBO,
        'anticipos.concepto': valAnticipos.LONGITUD_MAXIMA_CONCEPTO_ANTICIPO,
        'anticipos.descripcion': valAnticipos.LONGITUD_MAXIMA_DESCRIPCION_ANTICIPO,
        'anticipos_pagos.descripcion': valAnticipos.LONGITUD_MAXIMA_DESCRIPCION_PAGO,
        'users.username': valUsuarios.LONGITUD_MAXIMA_USUARIO,
        'users.email': valUsuarios.LONGITUD_MAXIMA_EMAIL
    };
    // F-69 cerrado: no queda ninguna columna VARCHAR pendiente; una columna nueva sin clasificar hace fallar la prueba.
    const pendientesF69 = {};
    const exenciones = {
        'users.password': 'hash bcrypt 60 ASCII; entrada validada en backend/src/utils/validacionUsuarios.mjs:80-95 y hasheada en backend/src/routes/users.mjs:56,105',
        'ajustes_sistema.clave': 'claves literales fijas en backend/src/db/db_ajustes.mjs:59,81,98,103',
        'ajustes_sistema.valor': 'acotada por PUT /api/ajustes/general (backend/src/routes/ajustes.mjs:34-45 -> setZonaHoraria en backend/src/db/db_ajustes.mjs:67-82) y PUT /api/ajustes/recibos (backend/src/routes/ajustes.mjs:57-71 -> backend/src/db/db_ajustes.mjs:102-104)',
        'ajustes_sistema.descripcion': 'escrita solo en backend/src/db/migrations/0004_procedimiento_recibos_anio.sql:14-15, sin ruta de escritura',
        'mantenimiento_logs.operacion': 'escrita solo por rutinas SQL en backend/src/db/migrations/0007_objetos_esquema_definer.sql:48-52 y 0012_recibos_anio_inactivos_e_importe.sql:195',
        'mantenimiento_logs.detalles': 'escrita solo por rutinas SQL en backend/src/db/migrations/0007_objetos_esquema_definer.sql:48-52 y 0012_recibos_anio_inactivos_e_importe.sql:195',
        'presupuestos.concepto': 'definida en backend/src/db/migrations/0001_baseline.sql:118 sin rutas ni módulo db_utils implementado',
        'banco_http_migraciones.ultima': 'tabla centinela interna del arnés de pruebas (scripts/bancoHttp.mjs:85, scripts/basePruebas.mjs:368)'
    };

    const [cols] = await banco.db.query(
        `SELECT TABLE_NAME, COLUMN_NAME, CHARACTER_MAXIMUM_LENGTH
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND DATA_TYPE = 'varchar'
         ORDER BY TABLE_NAME, ORDINAL_POSITION`
    );

    const sinClasificar = [];
    for (const c of cols) {
        const clave = `${c.TABLE_NAME}.${c.COLUMN_NAME}`;
        if (clave in validadas) {
            assert.equal(Number(c.CHARACTER_MAXIMUM_LENGTH), validadas[clave], `${clave} debe coincidir con la constante`);
        } else if (!(clave in pendientesF69) && !(clave in exenciones)) {
            sinClasificar.push(clave);
        }
    }

    assert.deepEqual(sinClasificar, [], 'Toda columna VARCHAR de information_schema debe estar clasificada');
});

test('POST /api/cuentas valida longitud normalizada, Unicode, tipo estricto y sustitutos sueltos en nombre e IBAN (F-69)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const ids = [];

    try {
        // 1. Nombre: 'İ'x26 supera 50 tras normalizar -> 400; vacíos, espacios, NBSP, no-texto y sustituto suelto -> 400
        for (const [nombreInv, msgEsperado] of [
            ['İ'.repeat(26), 'El nombre de la cuenta no puede superar los 50 caracteres.'],
            ['😀'.repeat(51), 'El nombre de la cuenta no puede superar los 50 caracteres.'],
            ['', 'El nombre de la cuenta es obligatorio.'],
            ['   ', 'El nombre de la cuenta es obligatorio.'],
            ['\u00A0', 'El nombre de la cuenta es obligatorio.'],
            [null, 'El nombre de la cuenta es obligatorio.'],
            [12345, 'El nombre de la cuenta debe ser texto.'],
            [{ a: 1 }, 'El nombre de la cuenta debe ser texto.'],
            ['\ud83d', 'El nombre de la cuenta contiene caracteres no válidos.']
        ]) {
            const resp = await peticion('POST', '/api/cuentas', {
                token: banco.tokens.admin,
                cuerpo: { nombre: nombreInv, tipo: 'corriente', iban: null, saldo_actual: 0, activa: 1 }
            });
            assert.equal(resp.estado, 400, JSON.stringify({ nombreInv, resp }));
            assert.equal(resp.cuerpo?.error, msgEsperado);
        }

        // 2. Nombre válido en límites Unicode: 'İ'x25 (CHAR_LENGTH=50) y '😀'x50 (CHAR_LENGTH=50) -> 201
        const nombreI25 = 'İ'.repeat(25);
        const altaI25 = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: '  ' + nombreI25 + '  ', tipo: 'corriente', iban: null, saldo_actual: 0, activa: 1 }
        });
        assert.equal(altaI25.estado, 201, JSON.stringify(altaI25));

        const nombreE50 = '😀'.repeat(50);
        const altaE50 = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: nombreE50, tipo: 'corriente', iban: '  ' + 'İ'.repeat(34) + '  ', saldo_actual: 0, activa: 1 }
        });
        assert.equal(altaE50.estado, 201, JSON.stringify(altaE50));

        // 3. IBAN válido de 34 emojis (CHAR_LENGTH=34) -> 201
        const nombreIbanE34 = 'http_f69_ibane34_' + sufijo;
        const altaIbanE34 = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: nombreIbanE34, tipo: 'corriente', iban: '😀'.repeat(34), saldo_actual: 0, activa: 1 }
        });
        assert.equal(altaIbanE34.estado, 201, JSON.stringify(altaIbanE34));

        // 4. IBAN inválido: no-texto (opción b), sustituto suelto (sin colisión 409) y > 34 cp -> 400
        for (const [ibanInv, msgEsperado] of [
            [12345, 'El IBAN de la cuenta debe ser texto.'],
            [0, 'El IBAN de la cuenta debe ser texto.'],
            [false, 'El IBAN de la cuenta debe ser texto.'],
            [{ a: 1 }, 'El IBAN de la cuenta debe ser texto.'],
            ['\ud83d', 'El IBAN de la cuenta contiene caracteres no válidos.'],
            ['ES\ud83d', 'El IBAN de la cuenta contiene caracteres no válidos.'],
            ['İ'.repeat(35), 'El IBAN de la cuenta no puede superar los 34 caracteres.'],
            ['😀'.repeat(35), 'El IBAN de la cuenta no puede superar los 34 caracteres.'],
            ['  ' + 'B'.repeat(35) + '  ', 'El IBAN de la cuenta no puede superar los 34 caracteres.']
        ]) {
            const resp = await peticion('POST', '/api/cuentas', {
                token: banco.tokens.admin,
                cuerpo: { nombre: 'http_f69_iban_inv_' + sufijo, tipo: 'corriente', iban: ibanInv, saldo_actual: 0, activa: 1 }
            });
            assert.equal(resp.estado, 400, JSON.stringify({ ibanInv, resp }));
            assert.equal(resp.cuerpo?.error, msgEsperado);
        }

        const lista = (await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? [];
        const fI25 = lista.find((c) => c.nombre === nombreI25.toLowerCase());
        const fE50 = lista.find((c) => c.nombre === nombreE50);
        const fIb = lista.find((c) => c.nombre === nombreIbanE34);
        assert.ok(fI25 && fE50 && fIb, 'las tres cuentas válidas deben existir');
        ids.push(fI25.id, fE50.id, fIb.id);

        const [[bdI25]] = await banco.db.query('SELECT CHAR_LENGTH(nombre) AS nlen FROM cuentas WHERE id = ?', [fI25.id]);
        const [[bdE50]] = await banco.db.query('SELECT CHAR_LENGTH(nombre) AS nlen, CHAR_LENGTH(iban) AS ilen FROM cuentas WHERE id = ?', [fE50.id]);
        const [[bdIb]] = await banco.db.query('SELECT CHAR_LENGTH(iban) AS ilen FROM cuentas WHERE id = ?', [fIb.id]);
        assert.equal(Number(bdI25.nlen), 50);
        assert.equal(Number(bdE50.nlen), 50);
        assert.equal(Number(bdE50.ilen), 34);
        assert.equal(Number(bdIb.ilen), 34);

        // 5. Edición de cuenta existente con nombre o IBAN inválido -> 400 sin modificar la fila
        const editInv = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id: fI25.id, nombre: 'İ'.repeat(26), tipo: 'corriente', iban: null, saldo_actual: 0, activa: 1 }
        });
        assert.equal(editInv.estado, 400, JSON.stringify(editInv));

        const editIbanInv = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id: fI25.id, nombre: nombreI25, tipo: 'corriente', iban: 999, saldo_actual: 0, activa: 1 }
        });
        assert.equal(editIbanInv.estado, 400, JSON.stringify(editIbanInv));

        const [[trasEdit]] = await banco.db.query('SELECT nombre, iban FROM cuentas WHERE id = ?', [fI25.id]);
        assert.equal(trasEdit.nombre, nombreI25.toLowerCase());
        assert.equal(trasEdit.iban, null);

        // 6. Orden: id inexistente con cuerpo inválido -> 400; reader con cuerpo inválido -> 403 antes de 400
        const inv999 = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, nombre: 'İ'.repeat(26), tipo: 'corriente', iban: null }
        });
        assert.equal(inv999.estado, 400, JSON.stringify(inv999));

        const readerInv = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.reader,
            cuerpo: { id: fI25.id, nombre: '', tipo: 'corriente', iban: 123 }
        });
        assert.equal(readerInv.estado, 403, JSON.stringify(readerInv));
    } finally {
        if (ids.length) {
            await peticion('DELETE', '/api/cuentas', { token: banco.tokens.admin, cuerpo: { accounts: ids } });
        }
    }
});

test('esquema de cuentas: ENUM de tipo, DECIMAL(12,2) de saldo_actual, activa y descripcion coinciden con las constantes (F-74)', async () => {
    const valCuentas = await import('../src/utils/validacionCuentas.mjs');

    const [cols] = await banco.db.query(
        "SELECT COLUMN_NAME, COLUMN_TYPE, DATA_TYPE, NUMERIC_PRECISION, NUMERIC_SCALE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cuentas' AND COLUMN_NAME IN ('tipo','saldo_actual','activa','descripcion')"
    );
    const porNombre = Object.fromEntries(cols.map((c) => [c.COLUMN_NAME, c]));

    const enumVivo = 'enum(' + valCuentas.TIPOS_CUENTA.map((t) => `'${t}'`).join(',') + ')';
    assert.equal(porNombre.tipo.COLUMN_TYPE, enumVivo, 'TIPOS_CUENTA debe coincidir con el ENUM vivo de cuentas.tipo');

    const tipos = await peticion('GET', '/api/cuentas/tipos', { token: banco.tokens.admin });
    assert.equal(tipos.estado, 200, JSON.stringify(tipos));
    assert.deepEqual(tipos.cuerpo, valCuentas.TIPOS_CUENTA, 'TIPOS_CUENTA debe coincidir con GET /api/cuentas/tipos');

    assert.equal(porNombre.saldo_actual.DATA_TYPE, 'decimal');
    assert.equal(Number(porNombre.saldo_actual.NUMERIC_PRECISION), 12);
    assert.equal(Number(porNombre.saldo_actual.NUMERIC_SCALE), 2);
    const maximoEsperado = Number('9'.repeat(12 - 2) + '.' + '9'.repeat(2));
    assert.equal(valCuentas.IMPORTE_MAXIMO_CUENTA, maximoEsperado, 'IMPORTE_MAXIMO_CUENTA debe derivar de DECIMAL(12,2)');

    assert.equal(porNombre.activa.DATA_TYPE, 'tinyint');
    assert.equal(porNombre.descripcion.DATA_TYPE, 'text');
});

test('POST /api/cuentas valida tipo, saldo_actual, activa y descripcion en alta sin escribir en los rechazos (F-74)', async () => {
    const valCuentas = await import('../src/utils/validacionCuentas.mjs');
    const sufijo = String(Date.now()).slice(-6);
    const prefijo = 'http_f74_' + sufijo + '_';
    const mensajeTipo = 'El tipo de la cuenta debe ser uno de: ' + valCuentas.TIPOS_CUENTA.join(', ') + '.';
    let n = 0;
    const base = () => ({ nombre: prefijo + n++, tipo: 'corriente', iban: null, saldo_actual: 0, descripcion: '', activa: 1 });
    const contar = async () => Number((await banco.db.query('SELECT COUNT(*) AS n FROM cuentas'))[0][0].n);

    const casosInvalidos = [
        ['tipo', undefined, 'El tipo de la cuenta es obligatorio.'],
        ['tipo', null, 'El tipo de la cuenta es obligatorio.'],
        ['tipo', '', 'El tipo de la cuenta es obligatorio.'],
        ['tipo', 5, 'El tipo de la cuenta debe ser texto.'],
        ['tipo', true, 'El tipo de la cuenta debe ser texto.'],
        ['tipo', 'invalido', mensajeTipo],
        ['tipo', 'corriente ', mensajeTipo],
        ['tipo', 'inversion', mensajeTipo],
        ['saldo_actual', 'abc', 'El saldo actual no es válido'],
        ['saldo_actual', '', 'El saldo actual no es válido'],
        ['saldo_actual', '1,5', 'El saldo actual no es válido'],
        ['saldo_actual', '1e3', 'El saldo actual no es válido'],
        ['saldo_actual', '1e-7', 'El saldo actual no es válido'],
        ['saldo_actual', true, 'El saldo actual no es válido'],
        ['saldo_actual', [], 'El saldo actual no es válido'],
        // F-83 (DC-97): hasta entonces respondían 201 y MariaDB redondeaba a 12.35, 0.01 y 0.00
        ['saldo_actual', 12.345, 'El importe admite como máximo 2 decimales.'],
        ['saldo_actual', 0.005, 'El importe admite como máximo 2 decimales.'],
        ['saldo_actual', '0.0000001', 'El importe admite como máximo 2 decimales.'],
        ['saldo_actual', 9999999999.995, 'El saldo actual supera el límite permitido.'],
        ['saldo_actual', 10000000000, 'El saldo actual supera el límite permitido.'],
        ['saldo_actual', 99999999999.99, 'El saldo actual supera el límite permitido.'],
        ['activa', null, 'El campo activa debe ser 0 o 1.'],
        ['activa', true, 'El campo activa debe ser 0 o 1.'],
        ['activa', false, 'El campo activa debe ser 0 o 1.'],
        ['activa', 2, 'El campo activa debe ser 0 o 1.'],
        ['activa', -1, 'El campo activa debe ser 0 o 1.'],
        ['activa', 0.5, 'El campo activa debe ser 0 o 1.'],
        ['activa', 'abc', 'El campo activa debe ser 0 o 1.'],
        ['descripcion', 0, 'La descripción de la cuenta debe ser texto.'],
        ['descripcion', 12345, 'La descripción de la cuenta debe ser texto.'],
        ['descripcion', { a: 1 }, 'La descripción de la cuenta debe ser texto.'],
        ['descripcion', [1], 'La descripción de la cuenta debe ser texto.'],
        ['descripcion', 'ok\ud83d', 'La descripción de la cuenta contiene caracteres no válidos.'],
        ['descripcion', '\ud83d', 'La descripción de la cuenta contiene caracteres no válidos.']
    ];

    try {
        for (const [campo, valor, mensaje] of casosInvalidos) {
            const cuerpo = base();
            if (valor === undefined) delete cuerpo[campo];
            else cuerpo[campo] = valor;
            const antes = await contar();
            const resp = await peticion('POST', '/api/cuentas', { token: banco.tokens.admin, cuerpo });
            const despues = await contar();
            assert.equal(resp.estado, 400, JSON.stringify({ campo, valor, resp }));
            assert.equal(resp.cuerpo?.error, mensaje, JSON.stringify({ campo, valor, resp }));
            assert.equal(despues, antes, `${campo}=${String(valor)} no debe escribir filas`);
        }

        const legitimos = [
            ['tipo', 'CORRIENTE', 'corriente'],
            ['tipo', 'ahorro', 'ahorro'],
            ['saldo_actual', '25.50', 25.5],
            ['saldo_actual', '12.340', 12.34],
            ['saldo_actual', -50, -50],
            ['saldo_actual', 9999999999.99, 9999999999.99],
            ['saldo_actual', null, null],
            ['activa', 0, 0],
            ['activa', '1', 1],
            ['descripcion', '', ''],
            ['descripcion', null, null],
            ['descripcion', 'İ 😀', 'İ 😀'],
            ['descripcion', 'ok\uFFFD', 'ok\uFFFD']
        ];
        const nombresLegit = [];
        for (const [campo, valor, esperado] of legitimos) {
            const cuerpo = base();
            cuerpo[campo] = valor;
            const resp = await peticion('POST', '/api/cuentas', { token: banco.tokens.admin, cuerpo });
            assert.equal(resp.estado, 201, JSON.stringify({ campo, valor, resp }));
            nombresLegit.push({ nombre: cuerpo.nombre, campo, esperado });
        }
        const filasLegit = (await banco.db.query('SELECT nombre, tipo, saldo_actual, activa, descripcion FROM cuentas WHERE nombre LIKE ?', [prefijo + '%']))[0];
        for (const { nombre, campo, esperado } of nombresLegit) {
            const fila = filasLegit.find((f) => f.nombre === nombre);
            assert.ok(fila, 'debe existir ' + nombre);
            if (campo === 'saldo_actual') {
                if (esperado === null) assert.equal(fila.saldo_actual, null);
                else assert.equal(Number(fila.saldo_actual), esperado);
            } else if (campo === 'tipo') assert.equal(fila.tipo, esperado);
            else if (campo === 'activa') assert.equal(fila.activa, esperado);
            else assert.equal(fila.descripcion, esperado);
        }
    } finally {
        await banco.db.query('DELETE FROM cuentas WHERE nombre LIKE ?', [prefijo + '%']);
    }
});

test('POST /api/cuentas valida los campos al editar sin modificar la fila en los rechazos (F-74)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const prefijo = 'http_f74e_' + sufijo + '_';
    const nombre = prefijo + 'base';

    try {
        const alta = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre, tipo: 'corriente', iban: null, saldo_actual: 25, descripcion: 'inicial', activa: 1 }
        });
        assert.equal(alta.estado, 201, JSON.stringify(alta));
        const id = ((await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? []).find((c) => c.nombre === nombre)?.id;
        assert.ok(id, 'la cuenta de edición debe existir');
        const leer = async () => (await banco.db.query('SELECT tipo, saldo_actual, activa, descripcion, modificado_por FROM cuentas WHERE id = ?', [id]))[0][0];
        const antes = await leer();

        for (const [campo, valor, mensaje] of [
            ['tipo', 'invalido', 'El tipo de la cuenta debe ser uno de: corriente, ahorro, inversión, conjunta, efectivo, tja crédito, otros.'],
            ['saldo_actual', 'abc', 'El saldo actual no es válido'],
            ['activa', 2, 'El campo activa debe ser 0 o 1.'],
            ['activa', null, 'El campo activa debe ser 0 o 1.'],
            ['descripcion', 12345, 'La descripción de la cuenta debe ser texto.'],
            ['descripcion', 'ok\ud83d', 'La descripción de la cuenta contiene caracteres no válidos.']
        ]) {
            const cuerpo = { id, nombre, tipo: 'corriente', iban: null, saldo_actual: 25, descripcion: 'inicial', activa: 1, [campo]: valor };
            const resp = await peticion('POST', '/api/cuentas', { token: banco.tokens.admin, cuerpo });
            assert.equal(resp.estado, 400, JSON.stringify({ campo, valor, resp }));
            assert.equal(resp.cuerpo?.error, mensaje, JSON.stringify({ campo, valor, resp }));
            assert.deepEqual(await leer(), antes, `un rechazo de ${campo} no debe modificar la fila`);
        }

        // Edición legítima con el saldo como cadena (lo que devuelve GET) y el nombre capitalizado
        const valida = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id, nombre: '  ' + nombre.toUpperCase() + '  ', tipo: 'ahorro', iban: null, saldo_actual: '30.50', descripcion: '', activa: 0 }
        });
        assert.equal(valida.estado, 201, JSON.stringify(valida));
        let fila = await leer();
        assert.equal(fila.tipo, 'ahorro');
        assert.equal(Number(fila.saldo_actual), 30.5);
        assert.equal(fila.activa, 0);
        assert.equal(fila.descripcion, '');
        assert.equal((await banco.db.query('SELECT nombre FROM cuentas WHERE id = ?', [id]))[0][0].nombre, nombre);

        // Edición sin cambios: 201 (mysql2 usa FOUND_ROWS por defecto, affectedRows cuenta filas encontradas)
        const sinCambios = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id, nombre, tipo: 'ahorro', iban: null, saldo_actual: '30.50', descripcion: '', activa: 0 }
        });
        assert.equal(sinCambios.estado, 201, JSON.stringify(sinCambios));

        // Campos omitidos en edición: se conserva lo guardado (F-77, DC-109)
        const omitidos = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id, nombre, tipo: 'ahorro', iban: null }
        });
        assert.equal(omitidos.estado, 201, JSON.stringify(omitidos));
        fila = await leer();
        assert.equal(Number(fila.saldo_actual), 30.5);
        assert.equal(fila.activa, 0);
        assert.equal(fila.descripcion, '');
    } finally {
        await banco.db.query('DELETE FROM cuentas WHERE nombre LIKE ?', [prefijo + '%']);
    }
});

describe('F-77: editar una cuenta sin enviar un campo opcional lo conserva (DC-109)', () => {
    const prefijo = 'http_f77_' + String(Date.now()).slice(-6) + '_';
    const GUARDADA = { iban: 'ES' + prefijo.slice(-7), saldo_actual: 9999999999.99, descripcion: 'original', activa: 0 };
    const leer = async (id) => {
        const [[fila]] = await banco.db.query('SELECT iban, saldo_actual, descripcion, activa FROM cuentas WHERE id = ?', [id]);
        return { ...fila, saldo_actual: fila.saldo_actual === null ? null : Number(fila.saldo_actual) };
    };
    const guardar = (cuerpo) => peticion('POST', '/api/cuentas', { token: banco.tokens.admin, cuerpo: { nombre: prefijo + 'cta', tipo: 'corriente', ...cuerpo } });
    let id;

    beforeEach(async () => {
        await banco.db.query('DELETE FROM cuentas WHERE nombre LIKE ?', [prefijo + '%']);
        [{ insertId: id }] = await banco.db.query('INSERT INTO cuentas SET ?', { nombre: prefijo + 'cta', tipo: 'corriente', propietario_id: 1, ...GUARDADA });
    });
    after(() => banco.db.query('DELETE FROM cuentas WHERE nombre LIKE ?', [prefijo + '%']));

    for (const campo of Object.keys(GUARDADA)) {
        test('omitir ' + campo + ' lo conserva', async () => {
            const resto = { ...GUARDADA };
            delete resto[campo];
            assert.equal((await guardar({ id, ...resto })).estado, 201);
            assert.deepEqual(await leer(id), GUARDADA);
        });
    }

    test('enviar solo nombre y tipo conserva los cuatro, también si estaban vacíos', async () => {
        assert.equal((await guardar({ id })).estado, 201);
        assert.deepEqual(await leer(id), GUARDADA);

        const vacia = { iban: null, saldo_actual: null, descripcion: null, activa: 1 };
        await banco.db.query('UPDATE cuentas SET ? WHERE id = ?', [vacia, id]);
        assert.equal((await guardar({ id })).estado, 201);
        assert.deepEqual(await leer(id), vacia);
    });

    test('un valor enviado se guarda, incluidos el 0 y los vacíos con los que se borra', async () => {
        for (const [enviado, esperado] of [
            [{ saldo_actual: 0 }, { saldo_actual: 0 }],
            [{ saldo_actual: '-12.34' }, { saldo_actual: -12.34 }],
            [{ saldo_actual: null }, { saldo_actual: null }],
            [{ activa: 1 }, { activa: 1 }],
            [{ activa: 0 }, { activa: 0 }],
            [{ iban: ' ES77 F77 ' }, { iban: 'ES77 F77' }],
            [{ iban: '' }, { iban: null }],
            [{ iban: null }, { iban: null }],
            [{ descripcion: '' }, { descripcion: '' }],
            [{ descripcion: null }, {}] // en la descripción, null conserva y '' borra
        ]) {
            await banco.db.query('UPDATE cuentas SET ? WHERE id = ?', [GUARDADA, id]);
            assert.equal((await guardar({ id, ...enviado })).estado, 201, JSON.stringify(enviado));
            assert.deepEqual(await leer(id), { ...GUARDADA, ...esperado }, JSON.stringify(enviado));
        }
    });

    test('en un alta, lo omitido toma el valor por defecto', async () => {
        assert.equal((await guardar({ nombre: prefijo + 'alta' })).estado, 201);
        const [[alta]] = await banco.db.query('SELECT id FROM cuentas WHERE nombre = ?', [prefijo + 'alta']);
        assert.deepEqual(await leer(alta.id), { iban: null, saldo_actual: 0, descripcion: null, activa: 1 });
    });
});

test('POST /api/cuentas: 65 535 bytes de descripción se guardan íntegros y uno más da 400 sin escribir, en alta y edición (F-71)', async () => {
    const prefijo = 'http_f71_' + String(Date.now()).slice(-6) + '_';
    const guardar = (cuerpo) => peticion('POST', '/api/cuentas', { token: banco.tokens.admin, cuerpo: { tipo: 'corriente', ...cuerpo } });
    const filas = async () => (await banco.db.query('SELECT id, nombre, descripcion FROM cuentas WHERE nombre LIKE ? ORDER BY id', [prefijo + '%']))[0];

    try {
        for (const [i, caracter] of ['a', 'ñ', '€', '😀'].entries()) {
            const cabe = caracter.repeat(Math.floor(65535 / Buffer.byteLength(caracter)));
            const nombre = prefijo + i;
            assert.equal((await guardar({ nombre, descripcion: cabe })).estado, 201, caracter);
            const { id } = (await filas()).find((f) => f.nombre === nombre);
            assert.equal((await guardar({ id, nombre, descripcion: 'corta' })).estado, 201);
            assert.equal((await guardar({ id, nombre, descripcion: cabe })).estado, 201);
            const antes = await filas();
            assert.ok(antes.find((f) => f.id === id).descripcion === cabe, caracter + ' se guarda íntegro');

            for (const cuerpo of [{ nombre: nombre + 'x' }, { id, nombre }, { id: 999999, nombre }]) {
                const respuesta = await guardar({ ...cuerpo, descripcion: cabe + caracter });
                assert.deepEqual([respuesta.estado, respuesta.cuerpo?.error], [400, 'La descripción de la cuenta es demasiado larga.'], caracter);
            }
            assert.ok(JSON.stringify(await filas()) === JSON.stringify(antes), 'un rechazo no escribe nada');
        }
    } finally {
        await banco.db.query('DELETE FROM cuentas WHERE nombre LIKE ?', [prefijo + '%']);
    }
});

test('POST /api/cuentas responde 404 ante un id inexistente, valida antes de la existencia y exige id entero (F-73)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const prefijo = 'http_f73_' + sufijo + '_';
    const contar = async () => Number((await banco.db.query('SELECT COUNT(*) AS n FROM cuentas'))[0][0].n);

    try {
        // 1. id inexistente con datos válidos: 404, sin escribir
        const antes = await contar();
        const noExiste = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, nombre: prefijo + 'noexiste', tipo: 'corriente', iban: null, saldo_actual: 0, activa: 1 }
        });
        assert.equal(noExiste.estado, 404, JSON.stringify(noExiste));
        assert.equal(noExiste.cuerpo?.error, 'Cuenta con ID 999999 no encontrada');
        assert.equal(await contar(), antes, 'un id inexistente no debe escribir filas');
        assert.equal((await banco.db.query('SELECT COUNT(*) AS n FROM cuentas WHERE nombre = ?', [prefijo + 'noexiste']))[0][0].n, 0);

        // 2. La validación va antes que la existencia: 400 con el mensaje del campo
        const invalidTipo = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, nombre: prefijo + 'inv', tipo: 'invalido', iban: null, saldo_actual: 0, activa: 1 }
        });
        assert.equal(invalidTipo.estado, 400, JSON.stringify(invalidTipo));
        assert.match(String(invalidTipo.cuerpo?.error), /^El tipo de la cuenta debe ser uno de:/);
        const invalidNombre = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, nombre: '', tipo: 'corriente', iban: null, saldo_actual: 0, activa: 1 }
        });
        assert.equal(invalidNombre.estado, 400, JSON.stringify(invalidNombre));

        // 3. Rol sin permiso: 403 antes que 400 (autorizar primero)
        const lector = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.reader,
            cuerpo: { id: 999999, nombre: '', tipo: 'invalido' }
        });
        assert.equal(lector.estado, 403, JSON.stringify(lector));

        // 4. id no entero: 400 del parámetro y sin escribir
        for (const id of ['abc', 1.5, -1, true, '007', '00N', '+7']) {
            const antesId = await contar();
            const resp = await peticion('POST', '/api/cuentas', {
                token: banco.tokens.admin,
                cuerpo: { id, nombre: prefijo + 'nonentero', tipo: 'corriente', iban: null, saldo_actual: 0, activa: 1 }
            });
            assert.equal(resp.estado, 400, JSON.stringify({ id, resp }));
            assert.equal(resp.cuerpo?.error, 'El parámetro id debe ser un número entero positivo');
            assert.equal(await contar(), antesId, `id=${String(id)} no debe escribir filas`);
        }

        // 5. id existente (también en texto): edita; con IBAN de otra cuenta: 409
        const altaA = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: prefijo + 'a', tipo: 'corriente', iban: 'ES33E2E' + sufijo + '0000', saldo_actual: 10, descripcion: 'a', activa: 1 }
        });
        const altaB = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: prefijo + 'b', tipo: 'corriente', iban: null, saldo_actual: 10, descripcion: 'b', activa: 1 }
        });
        assert.equal(altaA.estado, 201, JSON.stringify(altaA));
        assert.equal(altaB.estado, 201, JSON.stringify(altaB));
        const lista = (await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? [];
        const idB = lista.find((c) => c.nombre === prefijo + 'b')?.id;
        assert.ok(idB, 'la cuenta B debe existir');
        const editaTexto = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id: String(idB), nombre: prefijo + 'b', tipo: 'ahorro', iban: null, saldo_actual: 12, descripcion: 'b', activa: 1 }
        });
        assert.equal(editaTexto.estado, 201, JSON.stringify(editaTexto));
        const ibanDup = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id: idB, nombre: prefijo + 'b', tipo: 'ahorro', iban: 'ES33E2E' + sufijo + '0000', saldo_actual: 12, descripcion: 'b', activa: 1 }
        });
        assert.equal(ibanDup.estado, 409, JSON.stringify(ibanDup));
        assert.equal(ibanDup.cuerpo?.codigo, 'IBAN_DUPLICADO');

        // 6. id inexistente + IBAN de otra cuenta: 404 (la existencia va antes del UPDATE y del 409)
        const ibanDupNoExiste = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, nombre: prefijo + 'x', tipo: 'corriente', iban: 'ES33E2E' + sufijo + '0000', saldo_actual: 0, activa: 1 }
        });
        assert.equal(ibanDupNoExiste.estado, 404, JSON.stringify(ibanDupNoExiste));

        // 7. id 0, null o ausente: alta (comportamiento actual)
        const altas = [{ id: 0 }, { id: null }, {}];
        for (let i = 0; i < altas.length; i++) {
            const antesAlta = await contar();
            const respAlta = await peticion('POST', '/api/cuentas', {
                token: banco.tokens.admin,
                cuerpo: { nombre: prefijo + 'alta' + i, tipo: 'corriente', iban: null, saldo_actual: 0, activa: 1, ...altas[i] }
            });
            assert.equal(respAlta.estado, 201, JSON.stringify(respAlta));
            assert.equal(await contar(), antesAlta + 1);
        }
    } finally {
        await banco.db.query('DELETE FROM cuentas WHERE nombre LIKE ?', [prefijo + '%']);
    }
});

test('POST /api/cuentas responde 404 si la cuenta se borra entre la lectura y la escritura (F-73)', async () => {
    const mysql = (await import('mysql2/promise')).default;
    const sufijo = String(Date.now()).slice(-6);
    const nombre = 'http_f73c_' + sufijo;
    let c2;

    try {
        const alta = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre, tipo: 'corriente', iban: null, saldo_actual: 5, descripcion: '', activa: 1 }
        });
        assert.equal(alta.estado, 201, JSON.stringify(alta));
        const id = ((await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? []).find((c) => c.nombre === nombre)?.id;
        assert.ok(id, 'la cuenta de la carrera debe existir');

        c2 = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE });
        await c2.beginTransaction();
        await c2.query('SELECT id FROM cuentas WHERE id = ? FOR UPDATE', [id]);
        const [[hilo]] = await c2.query('SELECT CONNECTION_ID() AS id');

        const promesa = peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { id, nombre, tipo: 'ahorro', iban: null, saldo_actual: 6, descripcion: '', activa: 1 }
        });

        // Espera (con tope) a que la petición haya lanzado su UPDATE y quede esperando el bloqueo de c2
        let esperando = false;
        for (let intento = 0; intento < 100 && !esperando; intento++) {
            const [filas] = await c2.query("SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST WHERE DB = DATABASE() AND ID <> ? AND INFO LIKE 'UPDATE cuentas SET%'", [hilo.id]);
            esperando = Number(filas[0].n) > 0;
            if (!esperando) await new Promise((resolver) => setTimeout(resolver, 50));
        }

        await c2.query('DELETE FROM cuentas WHERE id = ?', [id]);
        await c2.commit();
        const resp = await promesa;

        assert.ok(esperando, 'la petición debía quedar esperando el bloqueo de la fila');
        assert.equal(resp.estado, 404, JSON.stringify(resp));
        assert.equal(resp.cuerpo?.error, 'Cuenta con ID ' + id + ' no encontrada');
    } finally {
        if (c2) {
            await c2.rollback().catch(() => {});
            await c2.end().catch(() => {});
        }
        await banco.db.query('DELETE FROM cuentas WHERE nombre LIKE ?', ['http_f73c_' + sufijo + '%']);
    }
});

test('POST /api/recibos valida longitud normalizada, Unicode, tipo estricto y sustitutos sueltos en concepto (F-69)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const catNombre = 'http_f69_rec_cat_' + sufijo;
    const ctaNombre = 'http_f69_rec_cta_' + sufijo;
    let catId = null;
    let ctaId = null;
    const recibosIds = [];

    try {
        const altaCat = await peticion('POST', '/api/categorias', {
            token: banco.tokens.admin,
            cuerpo: { nombre: catNombre, descripcion: null }
        });
        assert.equal(altaCat.estado, 201, JSON.stringify(altaCat));
        catId = ((await peticion('GET', '/api/categorias', { token: banco.tokens.admin })).cuerpo ?? []).find((c) => c.nombre === catNombre)?.id;

        const altaCta = await peticion('POST', '/api/cuentas', {
            token: banco.tokens.admin,
            cuerpo: { nombre: ctaNombre, tipo: 'corriente', iban: null, saldo_actual: 0, activa: 1 }
        });
        assert.equal(altaCta.estado, 201, JSON.stringify(altaCta));
        ctaId = ((await peticion('GET', '/api/cuentas', { token: banco.tokens.admin })).cuerpo ?? []).find((c) => c.nombre === ctaNombre)?.id;

        const base = {
            periodicidad: 'anual',
            importe: 15,
            categoria: catNombre,
            cuenta_id: ctaId,
            fecha_inicial: ANIO + '-06-15',
            modoFechas: 'auto',
            cargo: []
        };

        // 1. Conceptos inválidos: 'İ'x16, >30 emojis, vacíos/espacios/NBSP, no-texto (incl. 0/false/true) y sustitutos sueltos -> 400
        for (const [conceptoInv, msgEsperado] of [
            ['İ'.repeat(16), 'El concepto del recibo no puede superar los 30 caracteres.'],
            ['😀'.repeat(31), 'El concepto del recibo no puede superar los 30 caracteres.'],
            ['', 'El concepto del recibo es obligatorio.'],
            ['   ', 'El concepto del recibo es obligatorio.'],
            ['\u00A0', 'El concepto del recibo es obligatorio.'],
            [null, 'El concepto del recibo es obligatorio.'],
            [undefined, 'El concepto del recibo es obligatorio.'],
            [0, 'El concepto del recibo debe ser texto.'],
            [false, 'El concepto del recibo debe ser texto.'],
            [true, 'El concepto del recibo debe ser texto.'],
            [12345, 'El concepto del recibo debe ser texto.'],
            [{ a: 1 }, 'El concepto del recibo debe ser texto.'],
            ['\ud83d', 'El concepto del recibo contiene caracteres no válidos.'],
            ['a\ud83db', 'El concepto del recibo contiene caracteres no válidos.']
        ]) {
            const resp = await peticion('POST', '/api/recibos', {
                token: banco.tokens.admin,
                cuerpo: { ...base, concepto: conceptoInv }
            });
            assert.equal(resp.estado, 400, JSON.stringify({ conceptoInv, resp }));
            assert.equal(resp.cuerpo?.error, msgEsperado);
        }

        // 2. Cambio de contrato explícito (Opción A): concepto ausente con periodicidad también ausente precede a Faltan campos obligatorios
        const sinConceptoNiPer = await peticion('POST', '/api/recibos', {
            token: banco.tokens.admin,
            cuerpo: { ...base, concepto: undefined, periodicidad: undefined }
        });
        assert.equal(sinConceptoNiPer.estado, 400, JSON.stringify(sinConceptoNiPer));
        assert.equal(sinConceptoNiPer.cuerpo?.error, 'El concepto del recibo es obligatorio.');

        const conConceptoSinPer = await peticion('POST', '/api/recibos', {
            token: banco.tokens.admin,
            cuerpo: { ...base, concepto: 'http_f69_sin_per_' + sufijo, periodicidad: undefined }
        });
        assert.equal(conConceptoSinPer.estado, 400, JSON.stringify(conConceptoSinPer));
        assert.equal(conConceptoSinPer.cuerpo?.error, 'Faltan campos obligatorios: periodicidad.');

        // 3. Altas válidas: 'İ'x15 (CHAR_LENGTH=30), '😀'x16, '😀'x30 (CHAR_LENGTH=30) y '  ' + 'a'x30 + '  '
        const cI15 = 'İ'.repeat(15);
        const cE16 = '😀'.repeat(16);
        const cE30 = '😀'.repeat(30);
        const cPad = '  ' + 'a'.repeat(30) + '  ';

        for (const c of [cI15, cE16, cE30, cPad]) {
            const alta = await peticion('POST', '/api/recibos', {
                token: banco.tokens.admin,
                cuerpo: { ...base, concepto: c, es_privado: 1 }
            });
            assert.equal(alta.estado, 201, JSON.stringify({ c, alta }));
        }

        const lista = (await peticion('GET', '/api/recibos', { token: banco.tokens.admin })).cuerpo ?? [];
        const fI15 = lista.find((r) => r.concepto === cI15.toLowerCase());
        const fE16 = lista.find((r) => r.concepto === cE16);
        const fE30 = lista.find((r) => r.concepto === cE30);
        const fPad = lista.find((r) => r.concepto === 'a'.repeat(30));
        assert.ok(fI15 && fE16 && fE30 && fPad, 'los recibos válidos deben existir');
        recibosIds.push(fI15.id, fE16.id, fE30.id, fPad.id);

        const [[bdI15]] = await banco.db.query('SELECT CHAR_LENGTH(concepto) AS clen FROM recibos WHERE id = ?', [fI15.id]);
        const [[bdE30]] = await banco.db.query('SELECT CHAR_LENGTH(concepto) AS clen FROM recibos WHERE id = ?', [fE30.id]);
        assert.equal(Number(bdI15.clen), 30);
        assert.equal(Number(bdE30.clen), 30);

        // 4. Edición existente con concepto inválido -> 400 sin modificar la fila
        const editInv = await peticion('POST', '/api/recibos', {
            token: banco.tokens.admin,
            cuerpo: { ...base, id: fI15.id, concepto: 'İ'.repeat(16) }
        });
        assert.equal(editInv.estado, 400, JSON.stringify(editInv));
        assert.equal(editInv.cuerpo?.error, 'El concepto del recibo no puede superar los 30 caracteres.');
        const [[trasEdit]] = await banco.db.query('SELECT concepto FROM recibos WHERE id = ?', [fI15.id]);
        assert.equal(trasEdit.concepto, cI15.toLowerCase());

        // 5. Orden: con el concepto no válido, 400 antes que el 404 y el 403 del registro (F-75, DC-91); cuenta_id ausente -> 400, reader -> 403
        const inv999 = await peticion('POST', '/api/recibos', {
            token: banco.tokens.admin,
            cuerpo: { ...base, id: 999999, concepto: 'İ'.repeat(16) }
        });
        assert.equal(inv999.estado, 400, JSON.stringify(inv999));

        const ajenoInv = await peticion('POST', '/api/recibos', {
            token: banco.tokens.limited,
            cuerpo: { ...base, id: fI15.id, concepto: 'İ'.repeat(16) }
        });
        assert.equal(ajenoInv.estado, 400, JSON.stringify(ajenoInv));

        const sinCuenta = await peticion('POST', '/api/recibos', {
            token: banco.tokens.admin,
            cuerpo: { ...base, cuenta_id: undefined, concepto: 'İ'.repeat(16) }
        });
        assert.equal(sinCuenta.estado, 400, JSON.stringify(sinCuenta));
        assert.equal(sinCuenta.cuerpo?.error, 'El campo cuenta_id es obligatorio.');

        const readerInv = await peticion('POST', '/api/recibos', {
            token: banco.tokens.reader,
            cuerpo: { ...base, concepto: '' }
        });
        assert.equal(readerInv.estado, 403, JSON.stringify(readerInv));
    } finally {
        for (const id of recibosIds) {
            await peticion('DELETE', '/api/recibos/' + id, { token: banco.tokens.admin });
        }
        if (ctaId) await peticion('DELETE', '/api/cuentas', { token: banco.tokens.admin, cuerpo: { accounts: [ctaId] } });
        if (catId) await peticion('DELETE', '/api/categorias', { token: banco.tokens.admin, cuerpo: { categoriaIds: [catId] } });
    }
});

test('POST /api/anticipos y /api/anticipos/pagos validan concepto y descripciones (F-69)', async () => {
    const sufijo = String(Date.now()).slice(-6);
    const { cuenta_id } = await datosDeRecibo();
    const ids = [];

    try {
        const conceptoBase = ('http_f69_ant_' + sufijo).slice(0, 30);
        const alta = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.admin,
            cuerpo: { concepto: conceptoBase, importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', descripcion: 'original' }
        });
        assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));
        const lista = (await peticion('GET', '/api/anticipos', { token: banco.tokens.admin })).cuerpo ?? [];
        const anticipo = lista.find((a) => a.concepto === conceptoBase);
        assert.ok(anticipo, 'el anticipo base debe existir');
        ids.push(anticipo.id);

        // 1. Concepto inválido en alta: obligatorio, texto, sustitutos y longitud sobre el normalizado -> 400
        for (const [concepto, msgEsperado] of [
            ['İ'.repeat(16), 'El concepto del anticipo no puede superar los 30 caracteres.'],
            ['😀'.repeat(31), 'El concepto del anticipo no puede superar los 30 caracteres.'],
            ['e\u0301'.repeat(16), 'El concepto del anticipo no puede superar los 30 caracteres.'],
            ['', 'El concepto del anticipo es obligatorio.'],
            ['   ', 'El concepto del anticipo es obligatorio.'],
            ['\u00A0', 'El concepto del anticipo es obligatorio.'],
            [null, 'El concepto del anticipo es obligatorio.'],
            [undefined, 'El concepto del anticipo es obligatorio.'],
            [0, 'El concepto del anticipo debe ser texto.'],
            [false, 'El concepto del anticipo debe ser texto.'],
            [true, 'El concepto del anticipo debe ser texto.'],
            [12345, 'El concepto del anticipo debe ser texto.'],
            [{ a: 1 }, 'El concepto del anticipo debe ser texto.'],
            ['\ud83d', 'El concepto del anticipo contiene caracteres no válidos.'],
            ['a\ud83db', 'El concepto del anticipo contiene caracteres no válidos.']
        ]) {
            const cuerpo = { importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', descripcion: null };
            if (concepto !== undefined) cuerpo.concepto = concepto;
            const resp = await peticion('POST', '/api/anticipos', { token: banco.tokens.admin, cuerpo });
            assert.equal(resp.estado, 400, JSON.stringify({ concepto, resp }));
            assert.equal(resp.cuerpo?.error, msgEsperado, JSON.stringify({ concepto, resp }));
        }

        // 2. Descripción del anticipo inválida en alta -> 400
        for (const [descripcion, msgEsperado] of [
            [12345, 'La descripción del anticipo debe ser texto.'],
            [true, 'La descripción del anticipo debe ser texto.'],
            [{ a: 1 }, 'La descripción del anticipo debe ser texto.'],
            ['\ud83d', 'La descripción del anticipo contiene caracteres no válidos.'],
            ['a'.repeat(256), 'La descripción del anticipo no puede superar los 255 caracteres.'],
            ['İ'.repeat(256), 'La descripción del anticipo no puede superar los 255 caracteres.'],
            ['😀'.repeat(256), 'La descripción del anticipo no puede superar los 255 caracteres.']
        ]) {
            const resp = await peticion('POST', '/api/anticipos', {
                token: banco.tokens.admin,
                cuerpo: { concepto: ('http_f69_ad_' + sufijo).slice(0, 30), importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', descripcion }
            });
            assert.equal(resp.estado, 400, JSON.stringify({ descripcion, resp }));
            assert.equal(resp.cuerpo?.error, msgEsperado, JSON.stringify({ descripcion, resp }));
        }

        // 3. Altas válidas en los límites (30 y 255 puntos de código) y lo que se persiste
        const validos = [
            { concepto: 'İ'.repeat(15), descripcion: 'a'.repeat(255) },
            { concepto: '😀'.repeat(30), descripcion: 'İ'.repeat(255) },
            { concepto: '  ' + 'q'.repeat(30) + '  ', descripcion: '😀'.repeat(255) }
        ];
        for (const v of validos) {
            const resp = await peticion('POST', '/api/anticipos', {
                token: banco.tokens.admin,
                cuerpo: { concepto: v.concepto, importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', descripcion: v.descripcion }
            });
            assert.equal(resp.estado, 201, JSON.stringify({ v, resp }));
            const normalizado = v.concepto.trim().toLowerCase();
            const [[fila]] = await banco.db.query(
                'SELECT id, CHAR_LENGTH(concepto) AS cp, CHAR_LENGTH(descripcion) AS dcp, BINARY descripcion = BINARY ? AS d_igual FROM anticipos WHERE concepto = ? AND propietario_id = 1 ORDER BY id DESC LIMIT 1',
                [v.descripcion, normalizado]
            );
            assert.ok(fila, 'el anticipo válido debe existir');
            assert.equal(Number(fila.cp), 30);
            assert.equal(Number(fila.dcp), 255);
            assert.equal(Number(fila.d_igual), 1, 'la descripción se guarda sin transformar');
            ids.push(fila.id);
        }

        // 4. Edición: concepto inválido -> 400 sin modificar; descripción '' sobrescribe, null/omitida conserva
        const editaConcepto = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.admin,
            cuerpo: { id: anticipo.id, concepto: 'İ'.repeat(16), importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', descripcion: 'original' }
        });
        assert.equal(editaConcepto.estado, 400, JSON.stringify(editaConcepto));
        assert.equal(editaConcepto.cuerpo?.error, 'El concepto del anticipo no puede superar los 30 caracteres.');
        assert.equal((await banco.db.query('SELECT descripcion FROM anticipos WHERE id = ?', [anticipo.id]))[0][0].descripcion, 'original');

        const editaVacia = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.admin,
            cuerpo: { id: anticipo.id, concepto: conceptoBase, importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', descripcion: '' }
        });
        assert.equal(editaVacia.estado, 201, JSON.stringify(editaVacia));
        assert.equal((await banco.db.query('SELECT descripcion FROM anticipos WHERE id = ?', [anticipo.id]))[0][0].descripcion, '');
        await peticion('POST', '/api/anticipos', {
            token: banco.tokens.admin,
            cuerpo: { id: anticipo.id, concepto: conceptoBase, importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', descripcion: 'original' }
        });
        const editaNull = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.admin,
            cuerpo: { id: anticipo.id, concepto: conceptoBase, importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', descripcion: null }
        });
        assert.equal(editaNull.estado, 201, JSON.stringify(editaNull));
        assert.equal((await banco.db.query('SELECT descripcion FROM anticipos WHERE id = ?', [anticipo.id]))[0][0].descripcion, 'original');
        const editaOmitida = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.admin,
            cuerpo: { id: anticipo.id, concepto: conceptoBase, importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo' }
        });
        assert.equal(editaOmitida.estado, 201, JSON.stringify(editaOmitida));
        assert.equal((await banco.db.query('SELECT descripcion FROM anticipos WHERE id = ?', [anticipo.id]))[0][0].descripcion, 'original');
        const editaDescInvalida = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.admin,
            cuerpo: { id: anticipo.id, concepto: conceptoBase, importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', descripcion: 'a'.repeat(256) }
        });
        assert.equal(editaDescInvalida.estado, 400, JSON.stringify(editaDescInvalida));
        assert.equal(editaDescInvalida.cuerpo?.error, 'La descripción del anticipo no puede superar los 255 caracteres.');
        assert.equal((await banco.db.query('SELECT descripcion FROM anticipos WHERE id = ?', [anticipo.id]))[0][0].descripcion, 'original');

        // 5. Pagos: alta, edición y sustitución con descripciones inválidas -> 400; límites -> 201
        const pagoBase = (extra) => ({ anticipo_id: anticipo.id, importe: 10, fecha: ANIO + '-01-02', tipo: 'regular', estado: 'pendiente', cuenta_destino_id: cuenta_id, ...extra });
        for (const [descripcion, msgEsperado] of [
            [12345, 'La descripción del pago debe ser texto.'],
            [false, 'La descripción del pago debe ser texto.'],
            ['\ud83d', 'La descripción del pago contiene caracteres no válidos.'],
            ['a'.repeat(256), 'La descripción del pago no puede superar los 255 caracteres.']
        ]) {
            const altaP = await peticion('POST', '/api/anticipos/pagos', { token: banco.tokens.admin, cuerpo: pagoBase({ descripcion }) });
            assert.equal(altaP.estado, 400, JSON.stringify({ descripcion, altaP }));
            assert.equal(altaP.cuerpo?.error, msgEsperado);
        }
        assert.equal((await banco.db.query('SELECT COUNT(*) AS n FROM anticipos_pagos WHERE anticipo_id = ?', [anticipo.id]))[0][0].n, 0, 'ningún pago inválido debe existir');

        const altaValida = await peticion('POST', '/api/anticipos/pagos', { token: banco.tokens.admin, cuerpo: pagoBase({ descripcion: 'pago original' }) });
        assert.equal(altaValida.estado, 201, JSON.stringify(altaValida));
        const pagoId = Number((await banco.db.query('SELECT MAX(id) AS id FROM anticipos_pagos WHERE anticipo_id = ?', [anticipo.id]))[0][0].id);

        const editaPagoInvalido = await peticion('POST', '/api/anticipos/pagos', { token: banco.tokens.admin, cuerpo: { id: pagoId, ...pagoBase({ descripcion: 'İ'.repeat(256) }) } });
        assert.equal(editaPagoInvalido.estado, 400, JSON.stringify(editaPagoInvalido));
        assert.equal(editaPagoInvalido.cuerpo?.error, 'La descripción del pago no puede superar los 255 caracteres.');
        assert.equal((await banco.db.query('SELECT descripcion FROM anticipos_pagos WHERE id = ?', [pagoId]))[0][0].descripcion, 'pago original');

        const editaPagoVacio = await peticion('POST', '/api/anticipos/pagos', { token: banco.tokens.admin, cuerpo: { id: pagoId, ...pagoBase({ descripcion: '' }) } });
        assert.equal(editaPagoVacio.estado, 201, JSON.stringify(editaPagoVacio));
        assert.equal((await banco.db.query('SELECT descripcion FROM anticipos_pagos WHERE id = ?', [pagoId]))[0][0].descripcion, '');
        await peticion('POST', '/api/anticipos/pagos', { token: banco.tokens.admin, cuerpo: { id: pagoId, ...pagoBase({ descripcion: 'pago original' }) } });
        const editaPagoNull = await peticion('POST', '/api/anticipos/pagos', { token: banco.tokens.admin, cuerpo: { id: pagoId, ...pagoBase({ descripcion: null }) } });
        assert.equal(editaPagoNull.estado, 201, JSON.stringify(editaPagoNull));
        assert.equal((await banco.db.query('SELECT descripcion FROM anticipos_pagos WHERE id = ?', [pagoId]))[0][0].descripcion, 'pago original');

        const sustituyeInvalido = await peticion('POST', '/api/anticipos/pagos/' + pagoId + '/sustituir', {
            token: banco.tokens.admin,
            cuerpo: { importe: 10, fecha: ANIO + '-01-03', tipo: 'regular', cuenta_destino_id: cuenta_id, descripcion: 'a'.repeat(256) }
        });
        assert.equal(sustituyeInvalido.estado, 400, JSON.stringify(sustituyeInvalido));
        assert.equal(sustituyeInvalido.cuerpo?.error, 'La descripción del pago no puede superar los 255 caracteres.');
        assert.equal((await banco.db.query('SELECT COUNT(*) AS n FROM anticipos_pagos WHERE anticipo_id = ?', [anticipo.id]))[0][0].n, 1, 'el pago antiguo sigue y no se crea el nuevo');
        const sustituyeValido = await peticion('POST', '/api/anticipos/pagos/' + pagoId + '/sustituir', {
            token: banco.tokens.admin,
            cuerpo: { importe: 10, fecha: ANIO + '-01-03', tipo: 'regular', cuenta_destino_id: cuenta_id, descripcion: '' }
        });
        assert.equal(sustituyeValido.estado, 201, JSON.stringify(sustituyeValido));
        assert.equal((await banco.db.query('SELECT descripcion FROM anticipos_pagos WHERE id = ?', [sustituyeValido.cuerpo.pagoNuevoId]))[0][0].descripcion, '');

        // 6. Rollback: alta con plan y texto inválido no deja filas
        for (const [etq, extra] of [
            ['concepto', { concepto: 'İ'.repeat(16) }],
            ['descripcion', { concepto: ('http_f69_rb_' + sufijo).slice(0, 30), descripcion: 'a'.repeat(256) }]
        ]) {
            const antes = Number((await banco.db.query('SELECT COALESCE(MAX(id), 0) AS m FROM anticipos'))[0][0].m);
            const resp = await peticion('POST', '/api/anticipos', {
                token: banco.tokens.admin,
                cuerpo: { importe_original: 100, pago_sugerido: 50, periodicidad: 'mensual', fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', ...extra }
            });
            assert.equal(resp.estado, 400, JSON.stringify({ etq, resp }));
            const despues = Number((await banco.db.query('SELECT COALESCE(MAX(id), 0) AS m FROM anticipos'))[0][0].m);
            assert.equal(despues, antes, etq + ': el alta inválida no debe dejar filas');
        }

        // 7. F-76, DC-91 (3): el 400 de campo precede al 404, al 403 de propiedad y a PADRE_INCORRECTO; el 403 de rol va antes
        const MSG_CONCEPTO = 'El concepto del anticipo no puede superar los 30 caracteres.';
        const MSG_DESCRIPCION = 'La descripción del pago no puede superar los 255 caracteres.';
        const idInexistente = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.admin,
            cuerpo: { id: 999999, concepto: 'İ'.repeat(16), importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo' }
        });
        assert.deepEqual([idInexistente.estado, idInexistente.cuerpo?.error], [400, MSG_CONCEPTO]);
        const ajeno = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.limited,
            cuerpo: { id: anticipo.id, concepto: 'İ'.repeat(16), importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo' }
        });
        assert.deepEqual([ajeno.estado, ajeno.cuerpo?.error], [400, MSG_CONCEPTO]);
        const privacidad = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.usuario,
            cuerpo: { id: anticipo.id, concepto: 'İ'.repeat(16), importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', es_privado: 1 }
        });
        assert.deepEqual([privacidad.estado, privacidad.cuerpo?.error], [400, MSG_CONCEPTO]);
        const lector = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.reader,
            cuerpo: { concepto: '', importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo' }
        });
        assert.equal(lector.estado, 403, JSON.stringify(lector));

        const pagoInexistente = await peticion('POST', '/api/anticipos/pagos', { token: banco.tokens.admin, cuerpo: { id: 999999, ...pagoBase({ descripcion: 'a'.repeat(256) }) } });
        assert.deepEqual([pagoInexistente.estado, pagoInexistente.cuerpo?.error], [400, MSG_DESCRIPCION]);

        const segundo = await peticion('POST', '/api/anticipos', {
            token: banco.tokens.admin,
            cuerpo: { concepto: ('http_f69_b_' + sufijo).slice(0, 30), importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo' }
        });
        assert.equal(segundo.estado, 201, JSON.stringify(segundo));
        const lista2 = (await peticion('GET', '/api/anticipos', { token: banco.tokens.admin })).cuerpo ?? [];
        const segundoId = lista2.find((a) => a.concepto === ('http_f69_b_' + sufijo).slice(0, 30)).id;
        ids.push(segundoId);
        const padreIncorrecto = await peticion('POST', '/api/anticipos/pagos', {
            token: banco.tokens.admin,
            cuerpo: { id: sustituyeValido.cuerpo.pagoNuevoId, anticipo_id: segundoId, importe: 10, fecha: ANIO + '-01-02', tipo: 'regular', estado: 'pendiente', cuenta_destino_id: cuenta_id, descripcion: 'a'.repeat(256) }
        });
        assert.deepEqual([padreIncorrecto.estado, padreIncorrecto.cuerpo?.error], [400, MSG_DESCRIPCION]);

        const sustituirInexistente = await peticion('POST', '/api/anticipos/pagos/999999/sustituir', {
            token: banco.tokens.admin,
            cuerpo: { importe: 10, fecha: ANIO + '-01-03', tipo: 'regular', cuenta_destino_id: cuenta_id, descripcion: 'a'.repeat(256) }
        });
        assert.deepEqual([sustituirInexistente.estado, sustituirInexistente.cuerpo?.error], [400, MSG_DESCRIPCION]);
    } finally {
        if (ids.length) {
            await peticion('DELETE', '/api/anticipos', { token: banco.tokens.admin, cuerpo: { advances: ids } });
        }
    }
});

test('POST /api/anticipos/pagos/:id/sustituir rechaza fechas inexistentes con 400 antes de transacción (F-72)', async () => {
    // Instantánea medida el 2026-12-22 sobre `conta_hogar_http_test` (no es un modelo vivo de MariaDB):
    // las fechas inexistentes del grupo (a) daban 500 y las legítimas 201; el grupo (b) devolvía el
    // mensaje posterior o 500. Ver la tabla del contrato en `doc/routes/anticipos.md`.
    const sufijo = String(Date.now()).slice(-6);
    const { cuenta_id } = await datosDeRecibo();
    const ids = [];
    const MSG = 'La fecha del pago nuevo debe ser una fecha válida con el formato AAAA-MM-DD';
    const base = { importe: 10, tipo: 'regular', cuenta_destino_id: cuenta_id, descripcion: 'medicion' };
    const contar = async () => Number((await banco.db.query('SELECT COUNT(*) AS n FROM anticipos_pagos WHERE anticipo_id = ?', [ids[0]]))[0][0].n);
    const leer = async (pagoId) => (await banco.db.query("SELECT id, importe, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, estado, descripcion FROM anticipos_pagos WHERE id = ?", [pagoId]))[0][0] ?? null;
    const sustituir = (pagoId, cuerpo, token = banco.tokens.admin) => peticion('POST', '/api/anticipos/pagos/' + pagoId + '/sustituir', { token, cuerpo });
    const sustituirCapturando = (pagoId, cuerpo) => conCapturaDeConsola(() => sustituir(pagoId, cuerpo));

    try {
        const concepto = ('http_f72_ant_' + sufijo).slice(0, 30);
        const alta = await peticion('POST', '/api/anticipos', { token: banco.tokens.admin, cuerpo: { concepto, importe_original: 100, fecha_inicio: ANIO + '-01-01', cuenta_origen_id: cuenta_id, estado: 'activo' } });
        assert.equal(alta.estado, 201, JSON.stringify(alta.cuerpo));
        const anticipo = ((await peticion('GET', '/api/anticipos', { token: banco.tokens.admin })).cuerpo ?? []).find((a) => a.concepto === concepto);
        assert.ok(anticipo, 'el anticipo base debe existir');
        ids.push(anticipo.id);
        const altaPago = await peticion('POST', '/api/anticipos/pagos', { token: banco.tokens.admin, cuerpo: { anticipo_id: anticipo.id, importe: 25, fecha: '2026-02-01', tipo: 'regular', estado: 'pendiente', cuenta_destino_id: cuenta_id, descripcion: 'original' } });
        assert.equal(altaPago.estado, 201, JSON.stringify(altaPago.cuerpo));
        let pagoId = ((await peticion('GET', '/api/anticipos/' + anticipo.id + '/pagos', { token: banco.tokens.admin })).cuerpo ?? [])[0].id;

        // (a) inexistentes que pasaban Date.parse y años anteriores a 1000 (DC-96): 400, sin transacción y sin escribir
        for (const fecha of ['2026-02-31', '2026-02-29', '2100-02-29', '2026-04-31', '2026-06-31', '2026-02-30', '1900-02-29', '0999-12-31']) {
            const antes = await contar();
            const pagoAntes = await leer(pagoId);
            const { resultado: res, lineas } = await sustituirCapturando(pagoId, { ...base, fecha });
            assert.equal(res.estado, 400, JSON.stringify({ fecha, res }));
            assert.equal(res.cuerpo?.error, MSG, fecha);
            assert.equal(await contar(), antes, fecha + ': no debe escribir');
            assert.deepEqual(await leer(pagoId), pagoAntes, fecha + ': pago original intacto');
            assert.equal(lineas.some((l) => l.includes('enTransaccion')), false, fecha + ': sin enTransaccion');
            assert.ok(lineas.includes('L anticipos - sustitución de pago rechazada: ' + MSG), fecha + ': traza DC-09');
        }

        // (b) con otra invalidación posterior (tipo o cuenta), la fecha sale primero y sin transacción
        for (const [etiqueta, extra] of [['tipo_otro', { tipo: 'otro' }], ['tipo_null', { tipo: null }], ['cuenta_vacia', { cuenta_destino_id: '' }], ['cuenta_omitida', { cuenta_destino_id: undefined }], ['cuenta_999999', { cuenta_destino_id: 999999 }], ['cuenta_abc', { cuenta_destino_id: 'abc' }]]) {
            const antes = await contar();
            const { resultado: res, lineas } = await sustituirCapturando(pagoId, { ...base, ...extra, fecha: '2026-02-31' });
            assert.equal(res.estado, 400, JSON.stringify({ etiqueta, res }));
            assert.equal(res.cuerpo?.error, MSG, etiqueta);
            assert.equal(await contar(), antes, etiqueta + ': no debe escribir');
            assert.equal(lineas.some((l) => l.includes('enTransaccion')), false, etiqueta);
        }
        // (c) lo anterior sigue saliendo antes y (d) las fechas válidas siguen dando 201
        for (const [etiqueta, peticionMala, estado, mensaje] of [
            ['importe_0', () => sustituir(pagoId, { ...base, importe: 0, fecha: '2026-02-31' }), 400, 'El importe del pago nuevo debe ser un número mayor que 0'],
            ['desc_256', () => sustituir(pagoId, { ...base, descripcion: 'a'.repeat(256), fecha: '2026-02-31' }), 400, 'La descripción del pago no puede superar los 255 caracteres.'],
            // F-76, DC-91 (3): la fecha inválida precede al 404 y al 403 de propiedad; con datos válidos se conservan
            ['inexistente', () => sustituir(999999, { ...base, fecha: '2026-02-31' }), 400, MSG],
            ['limited_ajeno', () => sustituir(pagoId, { ...base, fecha: '2026-02-31' }, banco.tokens.limited), 400, MSG],
            ['inexistente_valida', () => sustituir(999999, { ...base, fecha: '2026-03-01' }), 404, 'No se ha encontrado el registro.'],
            ['limited_ajeno_valida', () => sustituir(pagoId, { ...base, fecha: '2026-03-01' }, banco.tokens.limited), 403, 'No tienes permisos para modificar este registro.'],
            ['reader', () => sustituir(pagoId, { ...base, fecha: '2026-02-31' }, banco.tokens.reader), 403, 'No tienes permisos para realizar esta acción'],
            ['sin_sesion', () => peticion('POST', '/api/anticipos/pagos/' + pagoId + '/sustituir', { cuerpo: { ...base, fecha: '2026-02-31' } }), 401, 'Se requiere token de autenticación'],
            ['id_abc', () => peticion('POST', '/api/anticipos/pagos/abc/sustituir', { token: banco.tokens.admin, cuerpo: { ...base, fecha: '2026-02-31' } }), 400, 'El parámetro id debe ser un número entero positivo'],
            ['fecha_valida_tipo_otro', () => sustituir(pagoId, { ...base, tipo: 'otro', fecha: '2026-03-01' }), 400, 'El tipo del pago nuevo debe ser regular o extraordinario']
        ]) {
            const res = await peticionMala();
            assert.equal(res.estado, estado, JSON.stringify({ etiqueta, res }));
            assert.equal(res.cuerpo?.error ?? res.cuerpo?.message, mensaje, etiqueta);
        }
        for (const fecha of ['2024-02-29', '2026-12-31', '1000-01-01']) {
            const antes = await contar();
            const res = await sustituir(pagoId, { ...base, fecha });
            assert.equal(res.estado, 201, JSON.stringify({ fecha, res }));
            assert.equal(await contar(), antes, fecha);
            const nuevo = ((await peticion('GET', '/api/anticipos/' + anticipo.id + '/pagos', { token: banco.tokens.admin })).cuerpo ?? []).find((p) => p.id === res.cuerpo.pagoNuevoId);
            assert.ok(nuevo, fecha + ': pago nuevo');
            assert.equal(nuevo.fecha, fecha, fecha);
            assert.equal(typeof nuevo.fecha, 'string');
            pagoId = res.cuerpo.pagoNuevoId;
        }
    } finally {
        if (ids.length) await peticion('DELETE', '/api/anticipos', { token: banco.tokens.admin, cuerpo: { advances: ids } });
    }
});

// F-76 (#314), DC-97: validación completa de Anticipos y Pagos. Los rechazos se midieron antes del cambio en
// `conta_hogar_http_test` (2026-12-25): eran 500 o 201 salvo los que ya daban 400.
describe('F-76: validación completa de Anticipos y Pagos por HTTP', () => {
    const FORMATO = ' debe ser una fecha válida con el formato AAAA-MM-DD';
    let cuenta;
    let anticipoId;
    let pagoId;
    const anticipoBase = (extra = {}) => ({ concepto: 'http_f76_base', importe_original: 100, pago_sugerido: 0, fecha_inicio: '2026-01-01', fecha_fin_prevista: null, estado: 'activo', cuenta_origen_id: cuenta, periodicidad: null, ...extra });
    const pagoBase = (extra = {}) => ({ anticipo_id: anticipoId, importe: 10, fecha: '2026-02-01', tipo: 'regular', estado: 'pendiente', cuenta_destino_id: cuenta, ...extra });
    const enviar = (ruta, cuerpo, token = banco.tokens.admin) => peticion('POST', '/api/anticipos' + ruta, { token, cuerpo });
    const maximo = async (tabla) => Number((await banco.db.query('SELECT COALESCE(MAX(id), 0) AS m FROM ' + tabla))[0][0].m);
    const foto = async () => JSON.stringify([(await banco.db.query('SELECT * FROM anticipos ORDER BY id'))[0], (await banco.db.query('SELECT * FROM anticipos_pagos ORDER BY id'))[0]]);
    const leerAnticipo = async (id) => (await banco.db.query('SELECT importe_original, pago_sugerido, estado, periodicidad FROM anticipos WHERE id = ?', [id]))[0][0];
    const leerPagos = async (id) => (await banco.db.query('SELECT id, importe, tipo, estado FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY id', [id]))[0];
    const crear = async (ruta, cuerpo) => {
        const alta = await enviar(ruta, cuerpo);
        assert.equal(alta.estado, 201, JSON.stringify({ cuerpo, alta }));
        return maximo(ruta === '' ? 'anticipos' : 'anticipos_pagos');
    };

    before(async () => {
        cuenta = (await datosDeRecibo()).cuenta_id;
        anticipoId = await crear('', anticipoBase());
        pagoId = await crear('/pagos', pagoBase());
    });

    after(async () => {
        const [filas] = await banco.db.query("SELECT id FROM anticipos WHERE concepto LIKE 'http\\_f76\\_%'");
        if (filas.length) await peticion('DELETE', '/api/anticipos', { token: banco.tokens.admin, cuerpo: { advances: filas.map((f) => f.id) } });
    });

    const importes = (nombre, mensaje) => [
        ['abc', mensaje], ['', mensaje], [-5, mensaje], ['\u00a05', mensaje], [true, mensaje], [[5], mensaje], ['1e3', mensaje],
        [1e12, nombre + ' supera el límite permitido.'], [100000000, nombre + ' supera el límite permitido.'],
        [12.345, nombre + ' admite como máximo 2 decimales.'], ['0.001', nombre + ' admite como máximo 2 decimales.']
    ];
    const fechas = (nombre) => ['2026-02-31', 'no-fecha', '', '2026-1-2', '0999-12-31'].map((v) => [v, nombre + FORMATO]);
    const cuentas = (campo, falta, inexistente) => [
        [999999, inexistente], [99999999999, inexistente], ['', falta], [null, falta], [undefined, falta],
        ['abc', 'El parámetro ' + campo + ' debe ser un número entero positivo'], [1.5, 'El parámetro ' + campo + ' debe ser un número entero positivo']
    ];
    const INICIAL = 'El importe del anticipo debe ser un número mayor o igual que 0';
    const IMPORTE = 'El importe del pago debe ser un número mayor que 0';
    const NUEVO = 'El importe del pago nuevo debe ser un número mayor que 0';
    const ESTADO_A = 'El estado del anticipo debe ser uno de: activo, pausado, cancelado, completado.';
    const ESTADO_P = 'El estado del pago debe ser uno de: pendiente, pagado, cancelado.';
    const TIPO = 'El tipo del pago debe ser regular o extraordinario.';
    const PERIODICIDAD = 'La periodicidad debe ser una de: mensual, bimestral, trimestral, anual.';
    const ANTICIPO = {
        importe_original: [...importes('El importe del anticipo', INICIAL), [null, INICIAL], [undefined, INICIAL]],
        pago_sugerido: importes('El pago sugerido', 'El pago sugerido debe ser un número mayor o igual que 0'),
        fecha_inicio: [...fechas('La fecha de inicio'), [null, 'La fecha de inicio' + FORMATO], [undefined, 'La fecha de inicio' + FORMATO]],
        fecha_fin_prevista: fechas('La fecha fin prevista'),
        estado: ['invalido', '', null, 1].map((v) => [v, ESTADO_A]),
        cuenta_origen_id: cuentas('cuenta_origen_id', 'La cuenta de origen es obligatoria', 'La cuenta indicada no existe'),
        periodicidad: ['semanal', '', 1].map((v) => [v, PERIODICIDAD])
    };
    const PAGO = {
        importe: [...importes('El importe del pago', IMPORTE), [0, IMPORTE], [null, IMPORTE], [undefined, IMPORTE]],
        fecha: [...fechas('La fecha del pago'), [null, 'La fecha del pago' + FORMATO], [undefined, 'La fecha del pago' + FORMATO]],
        tipo: ['otro', '', null, undefined, 1].map((v) => [v, TIPO]),
        estado: ['otro', '', null, 1].map((v) => [v, ESTADO_P]),
        cuenta_destino_id: cuentas('cuenta_destino_id', 'La cuenta destino es obligatoria', 'La cuenta indicada no existe')
    };
    const SUSTITUCION = {
        importe: [...importes('El importe del pago nuevo', NUEVO), [0, NUEVO], [null, NUEVO]],
        tipo: ['otro', 'REGULAR', null].map((v) => [v, 'El tipo del pago nuevo debe ser regular o extraordinario']),
        cuenta_destino_id: cuentas('cuenta_destino_id', 'La cuenta destino del pago nuevo es obligatoria', 'La cuenta destino indicada no existe')
    };

    for (const [operacion, tabla, preparar] of [
        ['alta de anticipo', ANTICIPO, (extra) => ['', anticipoBase(extra)]],
        ['edición de anticipo', ANTICIPO, (extra) => ['', { id: anticipoId, ...anticipoBase(extra) }]],
        ['alta de pago', PAGO, (extra) => ['/pagos', pagoBase(extra)]],
        ['edición de pago', PAGO, (extra) => ['/pagos', { id: pagoId, ...pagoBase(extra) }]],
        ['sustitución de pago', SUSTITUCION, (extra) => ['/pagos/' + pagoId + '/sustituir', pagoBase(extra)]]
    ]) {
        test(operacion + ': cada valor inválido responde 400 con su mensaje, sin escribir', async () => {
            const antes = await foto();
            for (const [campo, casos] of Object.entries(tabla)) for (const [valor, mensaje] of casos) {
                const { resultado, lineas } = await conCapturaDeConsola(() => enviar(...preparar({ [campo]: valor })));
                const etiqueta = operacion + ' ' + campo + '=' + JSON.stringify(valor);
                assert.deepEqual([resultado.estado, resultado.cuerpo?.error], [400, mensaje], etiqueta);
                if (valor !== 999999) assert.equal(lineas.some((l) => l.includes('enTransaccion')), false, etiqueta + ': sin transacción');
                assert.ok(lineas.some((l) => l.includes(mensaje) || l.includes('ER_NO_REFERENCED_ROW_2')), etiqueta + ': traza DC-09 ' + JSON.stringify(lineas));
            }
            assert.equal(await foto(), antes, 'ninguna fila cambia');
        });
    }

    test('los valores válidos se guardan igual que antes y los ENUM se normalizan (DC-38, DC-97)', async () => {
        for (const [extra, esperado] of [
            [{ importe_original: 0 }, { importe_original: '0.00' }],
            [{ importe_original: '12.340', pago_sugerido: ' 25 ' }, { importe_original: '12.34', pago_sugerido: '25.00' }],
            [{ importe_original: 99999999.99, pago_sugerido: 99999999.99 }, { importe_original: '99999999.99', pago_sugerido: '99999999.99' }],
            [{ pago_sugerido: null }, { pago_sugerido: null }],
            [{ pago_sugerido: undefined }, { pago_sugerido: null }],
            [{ estado: undefined }, { estado: 'activo' }],
            [{ estado: 'completado' }, { estado: 'activo' }],
            [{ estado: 'COMPLETADO' }, { estado: 'activo' }],
            [{ estado: 'PAUSADO' }, { estado: 'pausado' }],
            [{ periodicidad: 'MENSUAL' }, { periodicidad: 'mensual' }],
            [{ fecha_inicio: '2026-06-01', fecha_fin_prevista: '2026-01-01' }, {}]
        ]) {
            const fila = await leerAnticipo(await crear('', anticipoBase({ concepto: 'http_f76_valido', ...extra })));
            for (const [campo, valor] of Object.entries(esperado)) assert.equal(fila[campo], valor, JSON.stringify(extra) + ' ' + campo);
        }
        const id = await crear('', anticipoBase({ concepto: 'http_f76_pagos', pago_sugerido: 20, periodicidad: 'anual' }));
        await banco.db.query('DELETE FROM anticipos_pagos WHERE anticipo_id = ?', [id]);
        await crear('/pagos', pagoBase({ anticipo_id: id, importe: '10.50', tipo: 'EXTRAORDINARIO', estado: undefined, cuenta_destino_id: String(cuenta) }));
        const pagos = await leerPagos(id);
        assert.deepEqual([pagos[0].importe, pagos[0].tipo, pagos[0].estado], ['10.50', 'extraordinario', 'pendiente']);
        assert.equal(pagos.reduce((s, p) => s + Math.round(Number(p.importe) * 100), 0), 10000, 'EXTRAORDINARIO completa el plan como extraordinario');
    });

    test('un pago pagado no se cancela tampoco con el estado en mayúsculas (DC-38)', async () => {
        const id = await crear('', anticipoBase({ concepto: 'http_f76_dc38' }));
        const pagado = await crear('/pagos', pagoBase({ anticipo_id: id, estado: 'PAGADO' }));
        for (const estado of ['cancelado', 'CANCELADO', 'Cancelado']) {
            const r = await enviar('/pagos', { id: pagado, ...pagoBase({ anticipo_id: id, estado }) });
            assert.deepEqual([r.estado, r.cuerpo?.error], [400, 'Un pago pagado no puede cancelarse: vuelve a pendiente si hay que rectificarlo'], estado);
        }
        assert.equal((await leerPagos(id))[0].estado, 'pagado');
    });

    test('orden: el rol va antes; el 400 de campo precede al 404, al 403 de propiedad y a PADRE_INCORRECTO', async () => {
        const otro = await crear('', anticipoBase({ concepto: 'http_f76_otro' }));
        const L = banco.tokens.limited;
        for (const [nombre, ruta, cuerpo, token, conValido] of [
            ['anticipo inexistente', '', { id: 999999, ...anticipoBase() }, undefined, [404, 'REGISTRO_NO_ENCONTRADO']],
            ['anticipo ajeno', '', { id: anticipoId, ...anticipoBase() }, L, [403, 'SIN_PERMISO']],
            ['privacidad ajena', '', { id: anticipoId, ...anticipoBase({ es_privado: 1 }) }, banco.tokens.usuario, [403, 'PRIVACIDAD_NO_PERMITIDA']],
            ['pago inexistente', '/pagos', { id: 999999, ...pagoBase() }, undefined, [404, 'REGISTRO_NO_ENCONTRADO']],
            ['pago ajeno', '/pagos', { id: pagoId, ...pagoBase() }, L, [403, 'SIN_PERMISO']],
            ['padre incorrecto', '/pagos', { id: pagoId, ...pagoBase({ anticipo_id: otro }) }, undefined, [400, 'PADRE_INCORRECTO']],
            ['sustituir inexistente', '/pagos/999999/sustituir', pagoBase(), undefined, [404, 'REGISTRO_NO_ENCONTRADO']],
            ['sustituir ajeno', '/pagos/' + pagoId + '/sustituir', pagoBase(), L, [403, 'SIN_PERMISO']]
        ]) {
            const valido = await enviar(ruta, cuerpo, token);
            assert.deepEqual([valido.estado, valido.cuerpo?.codigo ?? null], conValido, nombre + ' con datos válidos: ' + JSON.stringify(valido));
            const campo = ruta === '' ? 'importe_original' : 'importe';
            const invalido = await enviar(ruta, { ...cuerpo, [campo]: 'abc' }, token);
            assert.deepEqual([invalido.estado, invalido.cuerpo?.codigo ?? null], [400, null], nombre + ' con dato inválido');
            assert.match(invalido.cuerpo.error, /^El importe del /, nombre);
        }
        assert.equal((await enviar('', anticipoBase({ importe_original: 'abc' }), banco.tokens.reader)).estado, 403);
    });

    test('las constantes coinciden con el esquema: ENUM y DECIMAL(10,2)', async () => {
        const val = await import('../src/utils/validacionAnticipos.mjs');
        const [columnas] = await banco.db.query("SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS c, COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('anticipos', 'anticipos_pagos')");
        const tipo = Object.fromEntries(columnas.map((x) => [x.c, x.t]));
        const comoEnum = (valores) => 'enum(' + valores.map((v) => "'" + v + "'").join(',') + ')';
        assert.equal(tipo['anticipos.estado'], comoEnum(val.ESTADOS_ANTICIPO));
        assert.equal(tipo['anticipos_pagos.estado'], comoEnum(val.ESTADOS_PAGO));
        assert.equal(tipo['anticipos_pagos.tipo'], comoEnum(val.TIPOS_PAGO));
        for (const c of ['anticipos.importe_original', 'anticipos.pago_sugerido', 'anticipos_pagos.importe']) assert.equal(tipo[c], 'decimal(10,2)', c);
        assert.equal(val.IMPORTE_MAXIMO_ANTICIPO, 99999999.99);
    });
});

// F-83 (#360), DC-97. Medido antes del cambio en `conta_hogar_http_test` (2026-12-25): todos estos valores
// respondían 201 y MariaDB los redondeaba.
describe('F-83: más de dos decimales en Ahorros y Cuentas por HTTP', () => {
    const MENSAJE = 'El importe admite como máximo 2 decimales.';
    const token = () => banco.tokens.admin;
    const enviar = (ruta, cuerpo, t = token()) => peticion('POST', ruta, { token: t, cuerpo });
    const filas = async (tabla) => (await banco.db.query('SELECT * FROM ' + tabla + ' ORDER BY id'))[0];
    const foto = async () => JSON.stringify([await filas('ahorros'), await filas('ahorros_movimientos'), await filas('cuentas')]);
    const ultimo = async (tabla) => (await filas(tabla)).at(-1);
    const ahorro = (extra) => ({ concepto: 'http_f83_ahorro', ahorrado: 10, importe_periodico: 5, activo: 1, ...extra });
    const cuenta = (extra) => ({ nombre: 'http_f83_cuenta', tipo: 'corriente', iban: null, saldo_actual: 10, activa: 1, ...extra });
    let libre;
    let padre;
    const movimiento = (extra) => ({ ahorro_id: padre, importe: 10, fecha: '2026-01-02', tipo: 'regular', ...extra });
    let campos;

    before(async () => {
        const crear = async (ruta, tabla, cuerpo) => {
            const alta = await enviar(ruta, cuerpo);
            assert.equal(alta.estado, 201, JSON.stringify(alta));
            return (await ultimo(tabla)).id;
        };
        libre = await crear('/api/ahorros', 'ahorros', ahorro());
        padre = await crear('/api/ahorros', 'ahorros', ahorro({ concepto: 'http_f83_padre', ahorrado: 0 }));
        const mov = await crear('/api/ahorros/movimientos', 'ahorros_movimientos', movimiento());
        const cta = await crear('/api/cuentas', 'cuentas', cuenta());
        campos = [
            ['ahorrado', '/api/ahorros', 'ahorros', ahorro, libre],
            ['importe_periodico', '/api/ahorros', 'ahorros', ahorro, libre],
            ['importe', '/api/ahorros/movimientos', 'ahorros_movimientos', movimiento, mov],
            ['saldo_actual', '/api/cuentas', 'cuentas', cuenta, cta]
        ];
    });

    after(async () => {
        await banco.db.query("DELETE FROM ahorros WHERE concepto LIKE 'http\\_f83\\_%'");
        await banco.db.query("DELETE FROM cuentas WHERE nombre LIKE 'http\\_f83\\_%'");
    });

    test('alta y edición responden 400 con el mensaje de la pantalla, sin escribir ni abrir transacción', async () => {
        const antes = await foto();
        for (const [campo, ruta, , base, id] of campos) for (const valor of [12.345, '12.345', 0.001, 0.1 + 0.2, 1e-7, ...(campo === 'importe_periodico' ? [] : [-12.345])]) for (const extra of [{}, { id }]) {
            const { resultado, lineas } = await conCapturaDeConsola(() => enviar(ruta, { ...base({ [campo]: valor }), ...extra }));
            const etiqueta = campo + '=' + JSON.stringify(valor) + (extra.id ? ' edición' : ' alta');
            assert.deepEqual([resultado.estado, resultado.cuerpo], [400, { error: MENSAJE }], etiqueta);
            assert.equal(lineas.some((l) => /[Tt]ransacción/.test(l)), false, etiqueta + ': sin transacción');
        }
        assert.equal(await foto(), antes, 'ninguna fila cambia');
    });

    test('con dos decimales se sigue guardando igual y el ahorro sugerido negativo conserva su mensaje', async () => {
        for (const [campo, ruta, tabla, base, id] of campos) {
            for (const [valor, guardado] of [[12.34, '12.34'], ['12.340', '12.34'], [0, '0.00']]) {
                const r = await enviar(ruta, { id, ...base({ [campo]: valor }) });
                assert.equal(r.estado, 201, campo + ' ' + valor + JSON.stringify(r));
                assert.equal((await filas(tabla)).find((f) => f.id === id)[campo], guardado, campo + ' ' + valor);
            }
        }
        const negativo = await enviar('/api/ahorros', ahorro({ importe_periodico: -0.001 }));
        assert.deepEqual([negativo.estado, negativo.cuerpo?.error], [400, 'El ahorro sugerido no puede ser negativo.']);
    });

    test('el 400 de decimales precede al 404, al 403 de propiedad, a PADRE_INCORRECTO y al 409; el 403 de rol va antes', async () => {
        const L = banco.tokens.limited;
        const mov = campos[2][4];
        for (const [nombre, ruta, cuerpo, campo, t, conValido] of [
            ['ahorro inexistente', '/api/ahorros', { id: 999999, ...ahorro() }, 'ahorrado', undefined, 404],
            ['ahorro ajeno', '/api/ahorros', { id: libre, ...ahorro() }, 'ahorrado', L, 403],
            ['ahorro con movimientos', '/api/ahorros', { id: padre, ...ahorro({ concepto: 'http_f83_padre', ahorrado: 50 }) }, 'ahorrado', undefined, 409],
            ['movimiento inexistente', '/api/ahorros/movimientos', { id: 999999, ...movimiento() }, 'importe', undefined, 404],
            ['movimiento ajeno', '/api/ahorros/movimientos', { id: mov, ...movimiento() }, 'importe', L, 403],
            ['movimiento de otro ahorro', '/api/ahorros/movimientos', { id: mov, ...movimiento({ ahorro_id: libre }) }, 'importe', undefined, 400],
            ['cuenta inexistente', '/api/cuentas', { id: 999999, ...cuenta() }, 'saldo_actual', undefined, 404]
        ]) {
            const valido = await enviar(ruta, cuerpo, t);
            assert.equal(valido.estado, conValido, nombre + ' con importe válido: ' + JSON.stringify(valido));
            assert.notEqual(valido.cuerpo?.error, MENSAJE, nombre);
            const invalido = await enviar(ruta, { ...cuerpo, [campo]: 12.345 }, t);
            assert.deepEqual([invalido.estado, invalido.cuerpo], [400, { error: MENSAJE }], nombre + ' con tres decimales');
        }
        for (const [campo, ruta, , base] of campos) assert.equal((await enviar(ruta, base({ [campo]: 12.345 }), banco.tokens.reader)).estado, 403, campo + ': rol lector');
    });
});

// F-84 (#361), DC-97. Medido antes del cambio (2026-12-26): en Ahorros y Cuentas, los espacios no ASCII respondían 500 y
// el tabulador vertical y el salto de página, 201. Anticipos y Pagos ya respondían 400.
describe('F-84: espacios no admitidos en los importes por HTTP', () => {
    const enviar = (ruta, cuerpo) => peticion('POST', ruta, { token: banco.tokens.admin, cuerpo });
    const filas = async (tabla) => (await banco.db.query('SELECT * FROM ' + tabla + ' ORDER BY id'))[0];
    const foto = async () => JSON.stringify(await Promise.all(['ahorros', 'ahorros_movimientos', 'cuentas', 'anticipos', 'anticipos_pagos'].map(filas)));
    let campos;

    before(async () => {
        const crear = async (ruta, tabla, cuerpo) => {
            const alta = await enviar(ruta, cuerpo);
            assert.equal(alta.estado, 201, JSON.stringify(alta));
            return (await filas(tabla)).at(-1).id;
        };
        const { cuenta_id } = await datosDeRecibo();
        const ahorro = (extra) => ({ concepto: 'http_f84_a', ahorrado: 10, importe_periodico: 5, activo: 1, ...extra });
        const cuenta = (extra) => ({ nombre: 'http_f84_c', tipo: 'corriente', iban: null, saldo_actual: 10, activa: 1, ...extra });
        const anticipo = (extra) => ({ concepto: 'http_f84_t', importe_original: 100, fecha_inicio: '2026-01-01', cuenta_origen_id: cuenta_id, estado: 'activo', ...extra });
        const libre = await crear('/api/ahorros', 'ahorros', ahorro());
        const padre = await crear('/api/ahorros', 'ahorros', ahorro({ concepto: 'http_f84_p', ahorrado: 0 }));
        const movimiento = (extra) => ({ ahorro_id: padre, importe: 10, fecha: '2026-01-02', tipo: 'regular', ...extra });
        const mov = await crear('/api/ahorros/movimientos', 'ahorros_movimientos', movimiento());
        const cta = await crear('/api/cuentas', 'cuentas', cuenta());
        const ant = await crear('/api/anticipos', 'anticipos', anticipo());
        const pago = (extra) => ({ anticipo_id: ant, importe: 10, fecha: '2026-01-02', tipo: 'regular', cuenta_destino_id: cuenta_id, ...extra });
        const pag = await crear('/api/anticipos/pagos', 'anticipos_pagos', pago());
        campos = [
            ['ahorrado', '/api/ahorros', 'ahorros', ahorro, libre, 'El importe ahorrado no es válido'],
            ['importe_periodico', '/api/ahorros', 'ahorros', ahorro, libre, 'El ahorro sugerido no es válido.'],
            ['importe', '/api/ahorros/movimientos', 'ahorros_movimientos', movimiento, mov, 'El importe del movimiento no es válido'],
            ['saldo_actual', '/api/cuentas', 'cuentas', cuenta, cta, 'El saldo actual no es válido'],
            ['importe_original', '/api/anticipos', 'anticipos', anticipo, ant, 'El importe del anticipo debe ser un número mayor o igual que 0'],
            ['importe', '/api/anticipos/pagos', 'anticipos_pagos', pago, pag, 'El importe del pago debe ser un número mayor que 0']
        ];
    });

    after(async () => {
        await banco.db.query("DELETE FROM ahorros WHERE concepto LIKE 'http\\_f84\\_%'");
        await banco.db.query("DELETE FROM anticipos WHERE concepto LIKE 'http\\_f84\\_%'");
        await banco.db.query("DELETE FROM cuentas WHERE nombre LIKE 'http\\_f84\\_%'");
    });

    test('alta y edición responden 400 con el mensaje de importe no válido, sin escribir ni abrir transacción', async () => {
        const antes = await foto();
        for (const [campo, ruta, , base, id, mensaje] of campos) for (const espacio of ['\u00a0', '\u2003', '\u2009', '\u2028', '\ufeff', '\v', '\f']) for (const [valor, extra] of [[espacio + '5.25', {}], ['5.25' + espacio, { id }]]) {
            const { resultado, lineas } = await conCapturaDeConsola(() => enviar(ruta, { ...base({ [campo]: valor }), ...extra }));
            const etiqueta = ruta + ' ' + campo + ' U+' + espacio.charCodeAt(0).toString(16) + (extra.id ? ' edición' : ' alta');
            assert.deepEqual([resultado.estado, resultado.cuerpo], [400, { error: mensaje }], etiqueta);
            assert.equal(lineas.some((l) => /[Tt]ransacción/.test(l)), false, etiqueta + ': sin transacción');
        }
        assert.equal(await foto(), antes, 'ninguna fila cambia');
    });

    test('espacio, tabulador, salto de línea y retorno de carro por fuera se siguen guardando igual', async () => {
        for (const [campo, ruta, tabla, base, id] of campos) for (const espacio of [' ', '\t', '\n', '\r']) {
            const r = await enviar(ruta, { id, ...base({ [campo]: espacio + '5.25' + espacio }) });
            assert.equal(r.estado, 201, ruta + ' ' + campo + ' ' + JSON.stringify([espacio, r]));
            assert.equal((await filas(tabla)).find((f) => f.id === id)[campo], '5.25', ruta + ' ' + campo);
        }
    });
});

// F-85 (#362). Medido antes del cambio (2026-12-26): los cinco caminos respondían 500 (ER_TRUNCATED_WRONG_VALUE) y, con el
// último pago en diciembre de 9999, tardaban unos 3 s, también al guardar sin nada que planificar.
describe('F-85: un plan de pagos que pasa del año 9999', () => {
    const MENSAJE = 'El plan tendría pagos posteriores al año 9999. Ajusta el importe, el pago sugerido o las fechas.';
    const INICIO = '9999-11-15';
    let cuenta;
    const pedir = (metodo, ruta, cuerpo) => peticion(metodo, '/api/anticipos' + ruta, { token: banco.tokens.admin, cuerpo });
    const cuerpo = (importe, extra = {}) => ({ concepto: 'http_f85_plan', importe_original: importe, pago_sugerido: 10, fecha_inicio: INICIO, estado: 'activo', cuenta_origen_id: cuenta, periodicidad: 'mensual', ...extra });
    const fechas = async (id) => (await banco.db.query("SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS f FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha, id", [id]))[0].map((p) => p.f);
    const fin = async (id) => (await banco.db.query("SELECT DATE_FORMAT(fecha_fin_prevista, '%Y-%m-%d') AS f FROM anticipos WHERE id = ?", [id]))[0][0].f;
    const foto = async () => JSON.stringify([(await banco.db.query('SELECT * FROM anticipos ORDER BY id'))[0], (await banco.db.query('SELECT * FROM anticipos_pagos ORDER BY id'))[0]]);
    /** Siembra por SQL un anticipo con pagos pendientes de 10 € en las fechas dadas, sin generar plan. */
    const sembrar = async (importe, inicio, pagos) => {
        const [a] = await banco.db.query("INSERT INTO anticipos (concepto, importe_original, pago_sugerido, fecha_inicio, estado, cuenta_origen_id, periodicidad, propietario_id) VALUES ('http_f85_plan', ?, 10, ?, 'activo', ?, 'mensual', ?)", [importe, inicio, cuenta, USUARIOS.admin.id]);
        const ids = [];
        for (const fecha of pagos) ids.push((await banco.db.query("INSERT INTO anticipos_pagos (anticipo_id, importe, fecha, tipo, estado, cuenta_destino_id) VALUES (?, 10, ?, 'regular', 'pendiente', ?)", [a.insertId, fecha, cuenta]))[0].insertId);
        return { id: a.insertId, pagos: ids };
    };
    /** Los cinco caminos de generarPlanDePagos; `cabe` elige el plan que termina en 9999-12-15 o el que lo pasa. */
    const CAMINOS = [
        ['alta', async (cabe) => ({ id: null, lanzar: () => pedir('POST', '', cuerpo(cabe ? 20 : 30)) })],
        ['edición', async (cabe) => {
            const { id } = await sembrar(10, INICIO, [INICIO]);
            return { id, lanzar: () => pedir('POST', '', { id, ...cuerpo(cabe ? 20 : 30) }) };
        }],
        ['pago extraordinario', async (cabe) => {
            const { id } = await sembrar(cabe ? 20 : 30, INICIO, [INICIO]);
            return { id, lanzar: () => pedir('POST', '/pagos', { anticipo_id: id, importe: 5, fecha: '9999-11-20', tipo: 'extraordinario', cuenta_destino_id: cuenta }) };
        }],
        ['recalcular', async (cabe) => {
            const { id } = await sembrar(cabe ? 20 : 30, INICIO, []);
            return { id, lanzar: () => pedir('POST', '/recalculate-payment-plan', { anticipoId: id }) };
        }],
        ['borrar con reparto', async (cabe) => {
            const { id, pagos } = await sembrar(30, '9999-09-15', cabe ? ['9999-09-15', '9999-10-15', INICIO] : ['9999-10-15', INICIO, '9999-12-15']);
            return { id, lanzar: () => pedir('DELETE', '/pagos/' + pagos[0] + '?redistribuir=true') };
        }]
    ];

    before(async () => {
        cuenta = (await datosDeRecibo()).cuenta_id;
    });

    after(async () => {
        await banco.db.query("DELETE FROM anticipos WHERE concepto LIKE 'http\\_f85\\_%'");
    });

    for (const [camino, preparar] of CAMINOS) {
        test(camino + ': 400 con el motivo y sin cambiar ninguna fila; si termina en 9999-12-15, se guarda', async () => {
            const pasa = await preparar(false);
            const antes = await foto();
            const { resultado, lineas } = await conCapturaDeConsola(pasa.lanzar);
            assert.deepEqual([resultado.estado, resultado.cuerpo], [400, { error: MENSAJE }]);
            assert.equal(await foto(), antes, 'ninguna fila cambia');
            assert.ok(lineas.includes('L enTransaccion - Transacción deshecha: ' + MENSAJE), 'la transacción se deshace');
            assert.ok(lineas.includes('ERR Error en recalculatePaymentPlan: ' + MENSAJE), 'traza DC-09');

            const cabe = await preparar(true);
            const r = await cabe.lanzar();
            assert.ok([200, 201].includes(r.estado), JSON.stringify(r));
            const id = cabe.id ?? (await banco.db.query('SELECT MAX(id) AS id FROM anticipos'))[0][0].id;
            assert.equal((await fechas(id)).at(-1), '9999-12-15');
            assert.equal(await fin(id), '9999-12-15');
        });
    }

    test('el 31-12-9999 es la última fecha válida y un anticipo ya cubierto en diciembre de 9999 se puede editar', async () => {
        assert.equal((await pedir('POST', '', cuerpo(10, { fecha_inicio: '9999-12-31' }))).estado, 201);
        const { id } = await sembrar(10, '9999-12-15', ['9999-12-15']);
        assert.equal((await pedir('POST', '', { id, ...cuerpo(10, { fecha_inicio: '9999-12-15' }) })).estado, 201);
        assert.deepEqual(await fechas(id), ['9999-12-15']);
    });
});

// F-82 (#356), DC-98. Medido antes del cambio (2026-12-26): todas estas ediciones respondían 201 y muchas dejaban el plan
// descuadrado; fecha_fin_prevista nunca cambiaba.
describe('F-82: el plan se concilia al editar o cancelar un pago', () => {
    let cuenta;
    const SUPERA = (max) => 'El importe supera lo que queda por pagar. El máximo es ' + max + ' €. Si el importe es correcto, sube antes el importe del anticipo.';
    const fechaN = (i) => new Date(Date.UTC(2027, i, 3)).toISOString().slice(0, 10);
    const pedir = (metodo, ruta, cuerpo) => peticion(metodo, '/api/anticipos' + ruta, { token: banco.tokens.admin, cuerpo });
    /** Siembra por SQL un anticipo; cada pago es [importe, estado, fecha], mensual desde 2027-01-03. */
    const sembrar = async ({ orig, sug = 100, per = 'mensual', inicio = '2027-01-03', pagos }) => {
        const [a] = await banco.db.query("INSERT INTO anticipos (concepto, importe_original, pago_sugerido, fecha_inicio, fecha_fin_prevista, estado, cuenta_origen_id, periodicidad, propietario_id) VALUES ('http_f82_plan', ?, ?, ?, '2030-01-01', 'activo', ?, ?, ?)", [orig, sug, inicio, cuenta, per, USUARIOS.admin.id]);
        const valores = pagos.map(([importe, estado = 'pendiente', fecha], i) => [a.insertId, importe, fecha ?? fechaN(i), 'regular', estado, cuenta, USUARIOS.admin.id]);
        await banco.db.query('INSERT INTO anticipos_pagos (anticipo_id, importe, fecha, tipo, estado, cuenta_destino_id, modificado_por) VALUES ?', [valores]);
        return { id: a.insertId, pagos: await leer(a.insertId) };
    };
    const leer = async (id) => (await banco.db.query("SELECT id, importe, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, estado, modificado_por FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha, id", [id]))[0];
    const fin = async (id) => (await banco.db.query("SELECT DATE_FORMAT(fecha_fin_prevista, '%Y-%m-%d') AS f FROM anticipos WHERE id = ?", [id]))[0][0].f;
    const foto = async (id) => JSON.stringify([(await banco.db.query('SELECT * FROM anticipos WHERE id = ?', [id]))[0], (await banco.db.query('SELECT * FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY id', [id]))[0]]);
    const cuerpo = (a, n, cambios) => ({ id: a.pagos[n].id, anticipo_id: a.id, importe: Number(a.pagos[n].importe), fecha: a.pagos[n].fecha, tipo: 'regular', estado: a.pagos[n].estado, cuenta_destino_id: cuenta, ...cambios });
    const editar = async (a, n, cambios) => {
        const r = await pedir('POST', '/pagos', cuerpo(a, n, cambios));
        return { ...r, plan: r.cuerpo?.plan, filas: await leer(a.id) };
    };
    /** Importes en orden de fecha; P = pagado, C = cancelado. */
    const ver = (filas) => filas.map((p) => Number(p.importe) + { pendiente: '', pagado: 'P', cancelado: 'C' }[p.estado]).join(' ');
    const hueco = async (id) => {
        const [[a]] = await banco.db.query("SELECT ROUND(a.importe_original - COALESCE(SUM(IF(p.estado <> 'cancelado', p.importe, 0)), 0), 2) AS h FROM anticipos a LEFT JOIN anticipos_pagos p ON p.anticipo_id = a.id WHERE a.id = ? GROUP BY a.id", [id]);
        return Number(a.h);
    };
    const TRES = [[100], [100], [100]];
    const NUEVE = Array.from({ length: 9 }, () => [100]);
    const A32 = { orig: 950, pagos: [[66, 'pagado'], ...NUEVE] };
    const A33 = { orig: 1000, pagos: [[150, 'pagado'], ...NUEVE] };

    before(async () => {
        cuenta = (await datosDeRecibo()).cuenta_id;
    });
    after(async () => {
        await banco.db.query("DELETE FROM anticipos WHERE concepto LIKE 'http\\_f82\\_%'");
    });

    for (const [nombre, datos, n, cambios, pagos, { creados = 0, modificados = 0, eliminados = 0, finPrevista }] of [
        ['reparto normal', { orig: 300, pagos: TRES }, 0, { importe: 10 }, '10 145 145', { modificados: 2, finPrevista: '2027-03-03' }],
        ['un posterior que pasaría de 1,5: cuota nueva', { orig: 300, pagos: [[100], [100, 'pagado'], [100]] }, 0, { importe: 10 }, '10 100P 100 90', { creados: 1, finPrevista: '2027-04-03' }],
        ['sin posteriores: cuota nueva', { orig: 300, pagos: TRES }, 2, { importe: 50 }, '100 100 50 50', { creados: 1, finPrevista: '2027-04-03' }],
        ['pagado con menos importe', { orig: 100, pagos: [[100]] }, 0, { importe: 60, estado: 'pagado' }, '60P 40', { creados: 1, finPrevista: '2027-02-03' }],
        ['sobra: se eliminan las cuotas a cero', { orig: 300, pagos: TRES }, 0, { importe: 300 }, '300', { eliminados: 2, finPrevista: '2027-01-03' }],
        ['sobra: se recorta y se elimina', { orig: 22, sug: 10, pagos: [[10], [10], [2]] }, 0, { importe: 16 }, '16 6', { modificados: 1, eliminados: 1, finPrevista: '2027-02-03' }],
        ['cancelar un pago intermedio', { orig: 300, pagos: TRES }, 0, { estado: 'cancelado' }, '100C 150 150', { modificados: 2, finPrevista: '2027-03-03' }],
        ['cancelar el último', { orig: 300, pagos: TRES }, 2, { estado: 'cancelado' }, '100 100 100C 100', { creados: 1, finPrevista: '2027-04-03' }],
        ['volver de cancelado', { orig: 300, pagos: [[100, 'cancelado'], [150], [150]] }, 0, { estado: 'pendiente' }, '100 100 100', { modificados: 2, finPrevista: '2027-03-03' }],
        ['falta importe de antes', { orig: 400, pagos: TRES }, 0, { importe: 90 }, '90 100 100 100 10', { creados: 2, finPrevista: '2027-05-03' }],
        ['resto menor de 1 € unido', { orig: 300.5, pagos: TRES }, 2, { importe: 50, estado: 'pagado' }, '100 100 50P 50.5', { creados: 1, finPrevista: '2027-04-03' }],
        ['anticipo 32: pagado de 66 a 100', A32, 0, { importe: 100 }, '100P 96 96 96 96 96 96 96 97 81', { modificados: 9, finPrevista: '2027-10-03' }],
        ['anticipo 33: pagado de 150 a 200', A33, 0, { importe: 200 }, '200P 94 94 94 94 94 95 95 95 45', { modificados: 9, finPrevista: '2027-10-03' }],
        ['anticipo 32: último a 84', A32, 9, { importe: 84 }, '66P 100 100 100 100 100 100 100 100 84', { finPrevista: '2027-10-03' }],
        ['anticipo 33: último a 50', A33, 9, { importe: 50 }, '150P 100 100 100 100 100 100 100 100 50', { finPrevista: '2027-10-03' }],
        ['anticipo 32: último a 50', A32, 9, { importe: 50 }, '66P 100 100 100 100 100 100 100 100 50 34', { creados: 1, finPrevista: '2027-11-03' }]
    ]) {
        test(nombre + ': concilia y la respuesta resume los cambios', async () => {
            const a = await sembrar(datos);
            const r = await editar(a, n, cambios);
            assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
            assert.equal(ver(r.filas), pagos);
            assert.equal(await hueco(a.id), 0);
            assert.deepEqual([r.plan.conciliado, r.plan.sinPlanificar, r.plan.sobrante], [true, 0, 0]);
            assert.deepEqual([r.plan.creados.length, r.plan.modificados.length, r.plan.eliminados.length], [creados, modificados, eliminados]);
            assert.deepEqual([await fin(a.id), r.plan.fechaFinPrevista], [finPrevista, finPrevista]);

            // El resumen coincide con lo que ha cambiado en la base
            const antes = new Map(a.pagos.map((p) => [p.id, p]));
            const despues = new Map(r.filas.map((p) => [p.id, p]));
            const importe = (p) => Number(p.importe);
            assert.deepEqual(r.plan.creados, r.filas.filter((p) => !antes.has(p.id)).map((p) => ({ id: p.id, fecha: p.fecha, importe: importe(p) })));
            assert.deepEqual(r.plan.eliminados, a.pagos.filter((p) => !despues.has(p.id)).map((p) => ({ id: p.id, fecha: p.fecha, importe: importe(p) })));
            assert.deepEqual(
                r.plan.modificados,
                a.pagos.filter((p) => p.id !== a.pagos[n].id && despues.has(p.id) && importe(despues.get(p.id)) !== importe(p)).map((p) => ({ id: p.id, fecha: p.fecha, importeAnterior: importe(p), importe: importe(despues.get(p.id)) }))
            );
            for (const p of [...r.plan.creados, ...r.plan.modificados]) assert.equal(despues.get(p.id).modificado_por, null, 'DC-74: autoría derivada');
        });
    }

    test('rechazos: 400 con el motivo, ninguna fila cambia y la transacción se deshace', async () => {
        const muchos = Array.from({ length: 1200 }, () => [10]);
        const casos = [
            ['pendiente que supera', { orig: 300, pagos: TRES }, 0, { importe: 300.01 }, SUPERA('300,00')],
            ['pagado que supera', { orig: 100, pagos: [[100]] }, 0, { importe: 130, estado: 'pagado' }, SUPERA('100,00')],
            ['anticipo 32, último a 90', A32, 9, { importe: 90 }, SUPERA('84,00')],
            ['anticipo 33, último a 90', A33, 9, { importe: 90 }, SUPERA('50,00')],
            ['volver de cancelado sin sitio', { orig: 100, pagos: [[100], [50, 'cancelado']] }, 1, { estado: 'pendiente' }, 'No queda importe por pagar. Sube antes el importe del anticipo.'],
            ['año 9999', { orig: 300, inicio: '9999-10-03', pagos: [[100, 'pendiente', '9999-10-03'], [100, 'pendiente', '9999-11-03'], [100, 'pendiente', '9999-12-03']] }, 2, { importe: 50 }, 'El plan tendría pagos posteriores al año 9999. Ajusta el importe, el pago sugerido o las fechas.'],
            ['más de 1200 pagos en total', { orig: 12000, sug: 10, pagos: muchos }, 1199, { importe: 5 }, 'El anticipo tendría más de 1200 pagos. Ajusta el importe o el pago sugerido.']
        ];
        for (const [nombre, datos, n, cambios, mensaje] of casos) {
            const a = await sembrar(datos);
            const antes = await foto(a.id);
            const { resultado, lineas } = await conCapturaDeConsola(() => pedir('POST', '/pagos', cuerpo(a, n, cambios)));
            assert.deepEqual([resultado.estado, resultado.cuerpo], [400, { error: mensaje }], nombre);
            assert.equal(await foto(a.id), antes, nombre + ': ninguna fila cambia');
            assert.ok(lineas.includes('L enTransaccion - Transacción deshecha: ' + mensaje), nombre);
        }
    });

    test('tope de 1200, límite exacto: el total de pagos al conciliar; solo las cuotas nuevas al planificar', async () => {
        const total = await sembrar({ orig: 11990, sug: 10, pagos: Array.from({ length: 1199 }, () => [10]) });
        const r = await editar(total, 1198, { importe: 5 });
        assert.deepEqual([r.estado, r.filas.length, r.plan.creados.length], [201, 1200, 1]);

        const nuevas = await sembrar({ orig: 12010, sug: 10, pagos: [[10]] });
        assert.equal((await pedir('POST', '/recalculate-payment-plan', { anticipoId: nuevas.id })).estado, 200);
        assert.equal((await leer(nuevas.id)).length, 1201, 'planificar cuenta solo las 1200 nuevas');
    });

    test('lo que no dispara la conciliación no toca otros pagos, aunque el plan no cuadre (D1); la fecha fin es la del último (DC-110)', async () => {
        const [[otra]] = await banco.db.query('SELECT MAX(id) AS id FROM cuentas');
        for (const [nombre, n, cambios] of [
            ['descripción', 0, { descripcion: 'x' }],
            ['fecha', 0, { fecha: '2027-01-20' }],
            ['tipo', 0, { tipo: 'extraordinario' }],
            ['cuenta', 0, { cuenta_destino_id: otra.id }],
            ['pendiente a pagado', 0, { estado: 'pagado' }],
            ['pagado a pendiente', 1, { estado: 'pendiente' }],
            ['importe de un cancelado', 2, { importe: 900 }]
        ]) {
            const a = await sembrar({ orig: 700, pagos: [[100], [100, 'pagado'], [100, 'cancelado'], [100]] });
            const resto = (filas) => JSON.stringify(filas.filter((p) => p.id !== a.pagos[n].id));
            const r = await editar(a, n, cambios);
            assert.deepEqual([r.estado, r.plan], [201, null], nombre + JSON.stringify(r.cuerpo));
            assert.equal(resto(r.filas), resto(a.pagos), nombre);
            assert.equal(await fin(a.id), '2027-04-03', nombre);
        }
    });

    test('sin sugerido o sin periodicidad no crea cuotas y declara lo que queda sin planificar (D6)', async () => {
        for (const [datos, n, cambios, pagos, sinPlanificar] of [
            [{ orig: 300, per: null, pagos: TRES }, 2, { importe: 50 }, '100 100 50', 50],
            [{ orig: 200, per: null, pagos: [[100], [100]] }, 0, { importe: 10 }, '10 150', 40],
            [{ orig: 300, sug: 0, pagos: TRES }, 2, { importe: 50 }, '100 100 50', 50],
            [{ orig: 200, sug: null, pagos: [[100], [100]] }, 0, { importe: 10 }, '10 190', 0]
        ]) {
            const a = await sembrar(datos);
            const r = await editar(a, n, cambios);
            assert.equal(r.estado, 201, JSON.stringify(r.cuerpo));
            assert.equal(ver(r.filas), pagos);
            assert.deepEqual([r.plan.conciliado, r.plan.sinPlanificar, r.plan.creados], [sinPlanificar === 0, sinPlanificar, []]);
            assert.equal(await hueco(a.id), sinPlanificar);
        }
    });

    test('cancelar cuando los demás pagos superan el principal se guarda y declara el sobrante (N1)', async () => {
        const a = await sembrar({ orig: 100, pagos: [[120, 'pagado'], [50], [30]] });
        const r = await editar(a, 1, { estado: 'cancelado' });
        assert.deepEqual([r.estado, ver(r.filas)], [201, '120P 50C']);
        assert.deepEqual([r.plan.conciliado, r.plan.sobrante, r.plan.eliminados.length], [false, 20, 1]);
        assert.equal(await fin(a.id), '2027-01-03');
    });

    test('fecha_fin_prevista es la del último pago no cancelado; si no queda ninguno, no se toca (D10)', async () => {
        const varios = await sembrar({ orig: 300, sug: null, pagos: TRES });
        await editar(varios, 2, { estado: 'cancelado' });
        assert.equal(await fin(varios.id), '2027-02-03');
        const solo = await sembrar({ orig: 100, sug: null, pagos: [[100]] });
        const r = await editar(solo, 0, { estado: 'cancelado' });
        assert.deepEqual([await fin(solo.id), r.plan.fechaFinPrevista, r.plan.sinPlanificar], ['2030-01-01', '2030-01-01', 100]);
    });

    test('dos ediciones simultáneas del mismo anticipo dejan el plan conciliado', async () => {
        for (const [n, m] of [[0, 1], [0, 0], [5, 0]]) for (let i = 0; i < 4; i += 1) {
            const a = await sembrar({ orig: 600, pagos: NUEVE.slice(0, 6) });
            const [x, y] = await Promise.all([pedir('POST', '/pagos', cuerpo(a, n, { importe: 80 })), pedir('POST', '/pagos', cuerpo(a, m, { importe: 130 }))]);
            for (const r of [x, y]) assert.ok(r.estado === 201 || /^El importe supera/.test(r.cuerpo?.error), JSON.stringify(r));
            assert.ok(x.estado === 201 || y.estado === 201);
            assert.equal(await hueco(a.id), 0, [n, m, x.estado, y.estado].join(' '));
        }
    });

    test('el borrado, la sustitución y el alta de un pago no concilian', async () => {
        const borrar = await sembrar({ orig: 300, pagos: TRES });
        assert.equal((await pedir('DELETE', '/pagos/' + borrar.pagos[0].id)).estado, 200);
        assert.deepEqual([ver(await leer(borrar.id)), await fin(borrar.id)], ['100 100', '2027-03-03']);

        const reparto = await sembrar({ orig: 300.01, pagos: [[100], [80], [100]] });
        assert.equal((await pedir('DELETE', '/pagos/' + reparto.pagos[0].id + '?redistribuir=true')).estado, 200);
        assert.equal(ver(await leer(reparto.id)), '100 100 100 0.01', 'DC-12 no une restos');

        const sustituir = await sembrar({ orig: 300, pagos: TRES });
        assert.equal((await pedir('POST', '/pagos/' + sustituir.pagos[2].id + '/sustituir', cuerpo(sustituir, 2, { importe: 250 }))).estado, 201);
        assert.equal(ver(await leer(sustituir.id)), '100 100 250');

        const alta = await sembrar({ orig: 300, pagos: TRES });
        const r = await pedir('POST', '/pagos', cuerpo(alta, 0, { id: undefined, importe: 500, fecha: '2027-04-03' }));
        assert.deepEqual([r.estado, r.cuerpo.plan, ver(await leer(alta.id))], [201, null, '100 100 100 500']);
    });
});

describe('F-99 y F-104: guardar ahorros y movimientos (DC-39, DC-109)', () => {
    const prefijo = 'http_f99_' + String(Date.now()).slice(-6) + '_';
    const token = () => banco.tokens.admin;
    const q = async (sql, datos) => (await banco.db.query(sql, datos))[0];
    const GUARDADO = { descripcion: 'original', ahorrado: '25.00', fecha_objetivo: '2027-05-01', periodicidad: 'mensual', importe_periodico: '10.00', activo: 0 };
    const VACIO = { descripcion: null, ahorrado: null, fecha_objetivo: null, periodicidad: null, importe_periodico: null, activo: 1 };
    let numero = 0;

    after(() => q('DELETE FROM ahorros WHERE concepto LIKE ?', [prefijo + '%']));

    async function sembrar(datos = {}, movimientos = []) {
        const concepto = prefijo + ++numero;
        const { insertId: id } = await q('INSERT INTO ahorros SET ?', { ...GUARDADO, concepto, propietario_id: 1, ...datos });
        for (const importe of movimientos) await q('INSERT INTO ahorros_movimientos SET ?', { ahorro_id: id, importe, fecha: '2027-01-15', tipo: 'regular' });
        return { id, concepto };
    }

    async function leer(id) {
        const [fila] = await q("SELECT descripcion, CAST(ahorrado AS CHAR) AS ahorrado, DATE_FORMAT(fecha_objetivo, '%Y-%m-%d') AS fecha_objetivo, periodicidad, CAST(importe_periodico AS CHAR) AS importe_periodico, activo FROM ahorros WHERE id = ?", [id]);
        return { ...fila };
    }

    const guardar = (a, cuerpo = {}) => peticion('POST', '/api/ahorros', { token: token(), cuerpo: { ...a, ...cuerpo } });
    const mover = (a, importe) => peticion('POST', '/api/ahorros/movimientos', { token: token(), cuerpo: { ahorro_id: a.id, importe, fecha: '2027-02-15', tipo: 'regular' } });

    /** Edita un ahorro sembrado y comprueba el estado de la respuesta y todos los campos guardados. */
    async function comprueba({ datos, movimientos, cuerpo, estado = 201, queda = {} }) {
        const a = await sembrar(datos, movimientos);
        const respuesta = await guardar(a, cuerpo);
        assert.equal(respuesta.estado, estado, JSON.stringify(respuesta.cuerpo));
        assert.deepEqual(await leer(a.id), { ...GUARDADO, ...datos, ...queda });
    }

    for (const campo of Object.keys(GUARDADO)) {
        test(`omitir ${campo}`, () => comprueba({ cuerpo: { ...GUARDADO, [campo]: undefined } }));
    }

    test('enviar solo el concepto conserva todo, también si estaba vacío o tiene movimientos', async () => {
        await comprueba({});
        await comprueba({ datos: VACIO });
        await comprueba({ movimientos: [5, -2] });
    });

    test('null borra importes, fecha y periodicidad, conserva la descripción y no vale como activo', async () => {
        for (const campo of ['ahorrado', 'fecha_objetivo', 'periodicidad', 'importe_periodico']) await comprueba({ cuerpo: { [campo]: null }, queda: { [campo]: null } });
        await comprueba({ cuerpo: { descripcion: null } });
        await comprueba({ cuerpo: { descripcion: '' }, queda: { descripcion: '' } });
        await comprueba({ cuerpo: { activo: null }, estado: 400 });
    });

    test('cero e inactivo son valores, no omisiones', async () => {
        await comprueba({ cuerpo: { ahorrado: 0, importe_periodico: 0 }, queda: { ahorrado: '0.00', importe_periodico: '0.00' } });
        await comprueba({ datos: { activo: 1 }, cuerpo: { activo: 0 }, queda: { activo: 0 } });
    });

    test('con movimientos, ahorrado null cuenta como 0: 409 si cambia el saldo y se conserva si ya es 0 (DC-10)', async () => {
        for (const ahorrado of [null, 0, 30]) await comprueba({ movimientos: [25], cuerpo: { ahorrado }, estado: 409 });
        await comprueba({ datos: { ahorrado: '0.00' }, movimientos: [5, -5], cuerpo: { ahorrado: null } });
    });

    test('la periodicidad se sigue validando', () => comprueba({ cuerpo: { periodicidad: 'semanal' }, estado: 400 }));

    test('en un alta, lo omitido toma el valor por defecto', async () => {
        const concepto = prefijo + 'alta';
        assert.equal((await guardar({ concepto })).estado, 201);
        const [{ id }] = await q('SELECT id FROM ahorros WHERE concepto = ?', [concepto]);
        assert.deepEqual(await leer(id), { ...VACIO, ahorrado: '0.00' });
    });

    /** Lanza `operacion` mientras otra conexión tiene `cambio` sin confirmar; `espero` indica si quedó bloqueada. */
    async function mientrasOtraConexion(cambio, operacion) {
        const c2 = await (await import('mysql2/promise')).default.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE });
        try {
            await c2.beginTransaction();
            await cambio(c2);
            const promesa = operacion();
            let espero = false;
            for (let intento = 0; intento < 200 && !espero; intento++) {
                const [[{ n }]] = await c2.query("SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST WHERE DB = DATABASE() AND ID <> CONNECTION_ID() AND COMMAND = 'Execute' AND TIME_MS > 100 AND INFO LIKE '%ahorros%'");
                espero = Number(n) > 0;
                if (!espero) await new Promise((resolver) => setTimeout(resolver, 50));
            }
            await c2.commit();
            return { respuesta: await promesa, espero };
        } finally {
            await c2.rollback().catch(() => {});
            await c2.end().catch(() => {});
        }
    }

    test('un movimiento en curso no se pierde al editar sin enviar ahorrado', async () => {
        const a = await sembrar();
        const { respuesta, espero } = await mientrasOtraConexion(async (c2) => {
            await c2.query("INSERT INTO ahorros_movimientos (ahorro_id, importe, fecha, tipo) VALUES (?, 5, '2027-02-15', 'regular')", [a.id]);
            await c2.query('UPDATE ahorros SET ahorrado = ahorrado + 5 WHERE id = ?', [a.id]);
        }, () => guardar(a, { descripcion: 'otra' }));
        assert.equal(respuesta.estado, 201);
        assert.ok(espero, 'el guardado debía esperar al movimiento');
        assert.deepEqual(await leer(a.id), { ...GUARDADO, descripcion: 'otra', ahorrado: '30.00' });
    });

    test('una edición y un movimiento a la vez, varias veces: el saldo es el inicial más los movimientos', async () => {
        const a = await sembrar();
        for (let i = 1; i <= 10; i += 1) {
            const respuestas = await Promise.all([guardar(a, { descripcion: 'x' + i }), mover(a, 5)]);
            assert.deepEqual(respuestas.map((r) => r.estado), [201, 201]);
            assert.deepEqual(await leer(a.id), { ...GUARDADO, descripcion: 'x' + i, ahorrado: (25 + 5 * i).toFixed(2) });
        }
    });

    describe('movimientos simultáneos en el mismo ahorro (F-104)', () => {
        const RONDAS = 5;
        const editarMov = (a, id, importe) => peticion('POST', '/api/ahorros/movimientos', { token: token(), cuerpo: { id, ahorro_id: a.id, importe, fecha: '2027-01-15', tipo: 'regular' } });
        const borrarMov = (id) => peticion('DELETE', '/api/ahorros/movimientos/' + id, { token: token() });
        const importes = async (id) => (await q('SELECT importe FROM ahorros_movimientos WHERE ahorro_id = ? ORDER BY importe', [id])).map((m) => Number(m.importe));

        for (const [caso, lanzar, estados, quedan] of [
            ['dos altas', (a) => [mover(a, 5), mover(a, -2)], [201, 201], [-2, 3, 5]],
            ['cuatro altas', (a) => [mover(a, 1), mover(a, 2), mover(a, 4), mover(a, 8)], [201, 201, 201, 201], [1, 2, 3, 4, 8]],
            ['un alta y la edición de otro', (a, m) => [mover(a, 5), editarMov(a, m, 9)], [201, 201], [5, 9]],
            ['un alta y el borrado de otro', (a, m) => [mover(a, 5), borrarMov(m)], [201, 200], [5]],
            ['un alta y la edición del ahorro', (a) => [mover(a, 5), guardar(a)], [201, 201], [3, 5]]
        ]) {
            test(`${caso}: se guarda todo una vez y el saldo cuadra`, async () => {
                for (let i = 0; i < RONDAS; i += 1) {
                    const a = await sembrar({ ahorrado: '28.00' }, [3]); // 25 de valor inicial más el movimiento
                    const [{ id: movimiento }] = await q('SELECT id FROM ahorros_movimientos WHERE ahorro_id = ?', [a.id]);
                    const respuestas = await Promise.all(lanzar(a, movimiento));
                    assert.deepEqual(respuestas.map((r) => r.estado), estados);
                    assert.deepEqual(await importes(a.id), quedan);
                    assert.equal(Number((await leer(a.id)).ahorrado), 25 + quedan.reduce((suma, n) => suma + n, 0));
                }
            });
        }

        test('un alta en un ahorro que se está borrando responde 404', async () => {
            const a = await sembrar();
            const { respuesta, espero } = await mientrasOtraConexion((c2) => c2.query('DELETE FROM ahorros WHERE id = ?', [a.id]), () => mover(a, 5));
            assert.ok(espero, 'el alta debía esperar al borrado');
            assert.equal(respuesta.estado, 404, JSON.stringify(respuesta.cuerpo));
            assert.deepEqual(await importes(a.id), []);
        });
    });
});

describe('F-99, F-100, F-101 y F-102: guardar anticipos y pagos (DC-109, DC-110)', () => {
    const prefijo = 'http_f101_' + String(Date.now()).slice(-6) + '_';
    const token = () => banco.tokens.admin;
    const q = async (sql, datos) => (await banco.db.query(sql, datos))[0];
    const GUARDADO = { importe_original: 300, pago_sugerido: 100, fecha_inicio: '2027-01-15', fecha_fin_prevista: '2027-03-15', descripcion: 'original', estado: 'pausado', periodicidad: 'mensual' };
    let cuenta;
    let numero = 0;

    const limpiar = async () => {
        await q('DELETE p FROM anticipos_pagos p JOIN anticipos a ON a.id = p.anticipo_id WHERE a.concepto LIKE ?', [prefijo + '%']);
        await q('DELETE FROM anticipos WHERE concepto LIKE ?', [prefijo + '%']);
        await q('DELETE FROM cuentas WHERE nombre LIKE ?', [prefijo + '%']);
    };

    before(async () => {
        ({ insertId: cuenta } = await q('INSERT INTO cuentas SET ?', { nombre: prefijo + 'cta', tipo: 'corriente', propietario_id: 1 }));
    });
    after(limpiar);

    /** Siembra un anticipo con pagos de 100 € el día 15 de meses seguidos desde enero, uno por estado indicado. */
    async function sembrar(estados = ['pendiente', 'pendiente', 'pendiente'], datos = {}) {
        numero += 1;
        const { insertId: id } = await q('INSERT INTO anticipos SET ?', { ...GUARDADO, estado: 'activo', concepto: prefijo + numero, cuenta_origen_id: cuenta, propietario_id: 1, ...datos });
        for (const [i, estado] of estados.entries()) await q('INSERT INTO anticipos_pagos SET ?', { anticipo_id: id, importe: 100, fecha: `2027-0${i + 1}-15`, tipo: 'regular', descripcion: 'nota', estado, cuenta_destino_id: cuenta });
        return { id, concepto: prefijo + numero, pagos: await leerPagos(id) };
    }

    const leerPagos = (id) => q("SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, importe, estado, tipo, descripcion FROM anticipos_pagos WHERE anticipo_id = ? ORDER BY fecha, id", [id]);
    async function leer(id) {
        const [fila] = await q("SELECT importe_original, pago_sugerido, DATE_FORMAT(fecha_inicio, '%Y-%m-%d') AS fecha_inicio, DATE_FORMAT(fecha_fin_prevista, '%Y-%m-%d') AS fecha_fin_prevista, descripcion, estado, periodicidad FROM anticipos WHERE id = ?", [id]);
        return { ...fila, importe_original: Number(fila.importe_original), pago_sugerido: fila.pago_sugerido === null ? null : Number(fila.pago_sugerido) };
    }
    const foto = async (id) => JSON.stringify([await leer(id), await leerPagos(id)]);

    const guardar = (a, cuerpo = {}) => peticion('POST', '/api/anticipos', { token: token(), cuerpo: { id: a.id, concepto: a.concepto, importe_original: 300, fecha_inicio: '2027-01-15', cuenta_origen_id: cuenta, ...cuerpo } });
    const alta = (id, cuerpo = {}) => peticion('POST', '/api/anticipos/pagos', { token: token(), cuerpo: { anticipo_id: id, importe: 100, fecha: '2027-08-15', tipo: 'regular', cuenta_destino_id: cuenta, ...cuerpo } });
    const editar = (a, pago, cuerpo = {}) => alta(a.id, { id: pago.id, importe: Number(pago.importe), fecha: pago.fecha, estado: pago.estado, ...cuerpo });

    /** Comprueba el rechazo por exceso y que no se ha escrito nada. */
    async function rechaza(id, operacion, pagado, principal) {
        const antes = await foto(id);
        const respuesta = await operacion();
        assert.equal(respuesta.estado, 400, JSON.stringify(respuesta.cuerpo));
        assert.equal(respuesta.cuerpo.error, `Los pagos ya pagados sumarían ${pagado} €, más que el importe del anticipo (${principal} €). Sube antes el importe del anticipo o revisa los pagos.`);
        assert.equal(await foto(id), antes, 'un rechazo no escribe nada');
    }

    describe('ids (F-100)', () => {
        for (const [forma, malformado] of [['0N', (id) => '0' + id], ['N.0', (id) => id + '.0'], ['Nabc', (id) => id + 'abc']]) {
            test(`${forma} responde 400 sin escribir, al editar un anticipo o un pago y como anticipo_id de un alta`, async () => {
                const a = await sembrar();
                const antes = await foto(a.id);
                for (const [operacion, campo] of [
                    [() => guardar({ ...a, id: malformado(a.id) }, { importe_original: 500 }), 'id'],
                    [() => editar(a, { ...a.pagos[2], id: malformado(a.pagos[2].id) }, { importe: 40 }), 'id'],
                    [() => alta(malformado(a.id)), 'anticipo_id']
                ]) {
                    const { resultado, lineas } = await conCapturaDeConsola(operacion);
                    assert.deepEqual([resultado.estado, resultado.cuerpo?.error], [400, `El parámetro ${campo} debe ser un número entero positivo`]);
                    assert.ok(lineas.some((l) => l.includes('rechazado: El parámetro ' + campo)), JSON.stringify(lineas));
                    assert.equal(await foto(a.id), antes);
                }
            });
        }

        test('un alta sin anticipo_id da 400, y el 400 del id precede al 404 y al 403 del registro', async () => {
            for (const vacio of [undefined, null, '', 0]) assert.equal((await alta(vacio)).estado, 400, String(vacio));
            assert.equal((await alta(999999999)).estado, 404);
            assert.equal((await alta('0999999999')).estado, 400);
            assert.equal((await guardar({ id: '0999999999', concepto: prefijo + 'x' })).estado, 400);
        });

        test('un id correcto, como número o como texto, sigue valiendo', async () => {
            const a = await sembrar();
            assert.equal((await guardar({ ...a, id: String(a.id) })).estado, 201);
            assert.equal((await editar(a, { ...a.pagos[0], id: String(a.pagos[0].id) })).estado, 201);
            assert.equal((await alta(String(a.id))).estado, 201);
        });
    });

    describe('omitir un campo al editar lo conserva (F-99)', () => {
        const OPCIONALES = ['pago_sugerido', 'periodicidad', 'fecha_fin_prevista', 'estado', 'descripcion'];
        const completo = () => Object.fromEntries(OPCIONALES.map((campo) => [campo, GUARDADO[campo]]));

        for (const campo of OPCIONALES) {
            test(`anticipo: ${campo}`, async () => {
                const a = await sembrar(undefined, { estado: 'pausado' });
                const cuerpo = completo();
                delete cuerpo[campo];
                assert.equal((await guardar(a, cuerpo)).estado, 201);
                assert.deepEqual(await leer(a.id), GUARDADO);
            });
        }

        test('anticipo: solo los obligatorios conserva todo, también si estaba vacío', async () => {
            const a = await sembrar(undefined, { estado: 'cancelado' });
            assert.equal((await guardar(a)).estado, 201);
            assert.deepEqual(await leer(a.id), { ...GUARDADO, estado: 'cancelado' });

            const vacio = await sembrar([], { pago_sugerido: null, periodicidad: null, fecha_fin_prevista: null, descripcion: null });
            assert.equal((await guardar(vacio)).estado, 201);
            assert.deepEqual(await leer(vacio.id), { ...GUARDADO, pago_sugerido: null, periodicidad: null, fecha_fin_prevista: null, descripcion: null, estado: 'activo' });
        });

        test('anticipo: null borra sugerido, periodicidad y fecha fin, y no vale como estado', async () => {
            for (const campo of ['pago_sugerido', 'periodicidad', 'fecha_fin_prevista']) {
                const a = await sembrar();
                assert.equal((await guardar(a, { [campo]: null })).estado, 201);
                assert.deepEqual(await leer(a.id), { ...GUARDADO, estado: 'activo', [campo]: null });
            }
            assert.equal((await guardar(await sembrar(), { estado: null })).estado, 400);
        });

        test('en un alta, lo omitido toma el valor por defecto', async () => {
            const concepto = prefijo + 'alta';
            assert.equal((await guardar({ concepto })).estado, 201);
            const [{ id }] = await q('SELECT id FROM anticipos WHERE concepto = ?', [concepto]);
            assert.deepEqual(await leer(id), { ...GUARDADO, estado: 'activo', pago_sugerido: null, periodicidad: null, fecha_fin_prevista: null, descripcion: null });
            assert.equal((await alta(id)).estado, 201);
            assert.equal((await leerPagos(id))[0].estado, 'pendiente');
        });

        for (const estado of ['pagado', 'cancelado', 'pendiente']) {
            test(`pago ${estado}: editarlo sin estado lo deja ${estado}`, async () => {
                const a = await sembrar([estado, 'pendiente', 'pendiente'], { importe_original: estado === 'cancelado' ? 200 : 300 });
                assert.equal((await editar(a, a.pagos[0], { estado: undefined, descripcion: 'otra' })).estado, 201);
                assert.deepEqual(await leerPagos(a.id), [{ ...a.pagos[0], descripcion: 'otra' }, a.pagos[1], a.pagos[2]]);
            });
        }

        test('al omitir sugerido y periodicidad, el plan se completa con los guardados; repetirlo no duplica nada', async () => {
            for (const enviados of [{}, { pago_sugerido: 100, periodicidad: 'mensual', estado: 'activo' }]) {
                const a = await sembrar(['pendiente']);
                assert.equal((await guardar(a, enviados)).estado, 201);
                assert.deepEqual((await leerPagos(a.id)).map((p) => [p.fecha, Number(p.importe)]), [['2027-01-15', 100], ['2027-02-15', 100], ['2027-03-15', 100]]);
                const primera = await foto(a.id);
                for (let i = 0; i < 2; i += 1) assert.equal((await guardar(a, enviados)).estado, 201);
                assert.equal(await foto(a.id), primera, 'guardar otra vez no cambia pagos, importes ni fecha fin');
            }
        });
    });

    describe('lo pagado no supera el principal (F-101)', () => {
        test('alta de un pago pagado: el valor exacto cabe y un céntimo más no', async () => {
            const a = await sembrar(['pagado', 'pendiente']);
            await rechaza(a.id, () => alta(a.id, { importe: 200.01, estado: 'pagado' }), '300,01', '300,00');
            assert.equal((await alta(a.id, { importe: 200, estado: 'pagado' })).estado, 201);
        });

        test('bajar el principal: hasta lo pagado cabe y un céntimo menos no', async () => {
            const a = await sembrar(['pagado', 'pendiente', 'pendiente']);
            await rechaza(a.id, () => guardar(a, { importe_original: 99.99 }), '100,00', '99,99');
            assert.equal((await guardar(a, { importe_original: 100 })).estado, 201);
        });

        test('marcar pagados: el que pasaría del principal se rechaza', async () => {
            const a = await sembrar(['pendiente', 'pendiente', 'pendiente', 'pendiente']);
            for (const pago of a.pagos.slice(0, 3)) assert.equal((await editar(a, pago, { estado: 'pagado' })).estado, 201);
            await rechaza(a.id, () => editar(a, a.pagos[3], { estado: 'pagado' }), '400,00', '300,00');
        });

        test('los pendientes y los cancelados no cuentan como pagados', async () => {
            const a = await sembrar(['cancelado', 'cancelado', 'pendiente', 'pendiente', 'pendiente'], { importe_original: 100 });
            assert.equal((await alta(a.id, { importe: 100, estado: 'pagado' })).estado, 201);
        });

        test('un exceso que ya existía se puede reducir o dejar igual, pero no aumentar', async () => {
            const a = await sembrar(['pagado', 'pagado', 'pagado'], { importe_original: 200 });
            assert.equal((await editar(a, a.pagos[0], { descripcion: 'otra' })).estado, 201, 'igual');
            assert.equal((await guardar(a, { importe_original: 250 })).estado, 201, 'sube el principal y el exceso baja');
            await rechaza(a.id, () => guardar(a, { importe_original: 249.99 }), '300,00', '249,99');
            await rechaza(a.id, () => alta(a.id, { importe: 0.01, estado: 'pagado' }), '300,01', '250,00');
            assert.equal((await editar(a, a.pagos[0], { estado: 'pendiente' })).estado, 201, 'devolver un pago a pendiente');
        });

        test('dos altas pagadas a la vez: solo cabe una', async () => {
            for (let i = 0; i < 5; i += 1) {
                const a = await sembrar([]);
                const respuestas = await Promise.all([1, 2].map(() => alta(a.id, { importe: 200, estado: 'pagado' })));
                assert.deepEqual(respuestas.map((r) => r.estado).sort(), [201, 400]);
                assert.equal((await leerPagos(a.id)).length, 1);
            }
        });

        test('bajar el principal y pagar a la vez no deja exceso', async () => {
            for (let i = 0; i < 5; i += 1) {
                const a = await sembrar(['pendiente']);
                const respuestas = await Promise.all([guardar(a, { importe_original: 50, pago_sugerido: null }), editar(a, a.pagos[0], { estado: 'pagado' })]);
                assert.deepEqual(respuestas.map((r) => r.estado).sort(), [201, 400]);
            }
        });
    });

    describe('la fecha fin es la del último pago no cancelado (F-102)', () => {
        const fin = async (id) => (await leer(id)).fecha_fin_prevista;
        const borrar = (pago, redistribuir = '') => peticion('DELETE', '/api/anticipos/pagos/' + pago.id + redistribuir, { token: token() });

        const CASOS = [
            ['alta de un pago posterior', (a) => alta(a.id), '2027-08-15'],
            ['alta de un pago cancelado posterior', (a) => alta(a.id, { estado: 'cancelado' }), '2027-03-15'],
            ['mover el último más tarde', (a) => editar(a, a.pagos[2], { fecha: '2027-09-15' }), '2027-09-15'],
            ['mover el último antes', (a) => editar(a, a.pagos[2], { fecha: '2027-02-20' }), '2027-02-20'],
            ['borrar el último sin repartir', (a) => borrar(a.pagos[2]), '2027-02-15'],
            ['borrar el primero repartiendo', (a) => borrar(a.pagos[0], '?redistribuir=true'), '2027-04-15'],
            ['sustituir el último por uno posterior', (a) => peticion('POST', `/api/anticipos/pagos/${a.pagos[2].id}/sustituir`, { token: token(), cuerpo: { importe: 40, fecha: '2027-09-15', cuenta_destino_id: cuenta } }), '2027-09-15'],
            ['recalcular un plan que no necesita pagos', (a) => peticion('POST', '/api/anticipos/recalculate-payment-plan', { token: token(), cuerpo: { anticipoId: a.id } }), '2027-03-15']
        ];
        for (const [nombre, operacion, esperada] of CASOS) {
            test(nombre, async () => {
                const a = await sembrar(undefined, { fecha_fin_prevista: '2030-01-01' });
                const { resultado, lineas } = await conCapturaDeConsola(() => operacion(a));
                assert.ok([200, 201].includes(resultado.estado), JSON.stringify(resultado.cuerpo));
                assert.equal(await fin(a.id), esperada);
                assert.ok(lineas.some((l) => l.includes(`anticipos - fecha fin: anticipo ${a.id}, 2030-01-01 -> ${esperada}`)) || nombre.startsWith('borrar el primero'), JSON.stringify(lineas));
            });
        }

        test('si no queda ningún pago, o todos están cancelados, se conserva la que había', async () => {
            const uno = await sembrar(['pendiente'], { fecha_fin_prevista: '2030-01-01' });
            assert.equal((await borrar(uno.pagos[0])).estado, 200);
            assert.equal(await fin(uno.id), '2030-01-01');

            const cancelados = await sembrar(['cancelado', 'cancelado'], { fecha_fin_prevista: '2030-01-01' });
            assert.equal((await editar(cancelados, cancelados.pagos[1], { descripcion: 'otra' })).estado, 201);
            assert.equal(await fin(cancelados.id), '2030-01-01');
        });

        test('al editar solo el anticipo se respeta la fecha escrita a mano', async () => {
            const a = await sembrar();
            assert.equal((await guardar(a, { fecha_fin_prevista: '2031-05-05' })).estado, 201);
            assert.equal(await fin(a.id), '2031-05-05');
        });
    });
});

// F-75 (#312), F-71 (#300, solo Recibos), DC-91, DC-97. Medido antes del cambio en esta misma base (2026-12-26): los
// rechazos respondían 500, o 201 guardando un valor redondeado o convertido, salvo donde se indica.
describe('F-75: validación completa de Recibos y sus cargos por HTTP', () => {
    const A = 'http_f75_alta';
    const IMPORTE_CARGO = 'El importe del cargo debe ser un número mayor o igual que 0.';
    const FECHA_CARGO = 'La fecha del cargo debe ser una fecha válida con el formato AAAA-MM-DD.';
    const LARGO = 'El comentario del cargo es demasiado largo.';
    const FALTA_FECHA = 'Indica al menos una fecha de cargo.';
    let cat;
    let cta;
    const q = async (sql, p) => (await banco.db.query(sql, p))[0];
    const guardar = (cuerpo, token = banco.tokens.admin) => peticion('POST', '/api/recibos', { token, cuerpo });
    const foto = async () => JSON.stringify([await q('SELECT * FROM recibos ORDER BY id'), await q('SELECT * FROM fechas_cargo ORDER BY id')]);
    const cargo = (extra) => ({ fecha: '2099-04-10', estado: 'pendiente', comentario: 'c', activo: 1, ...extra });
    const recibo = (extra) => ({ concepto: A, periodicidad: 'anual', importe: 50, categoria: 'http_f75_cat', cuenta_id: cta, modoFechas: 'manual', cargo: [cargo()], ...extra });
    /** Recibo de 2099 con un cargo pendiente personalizado en 33 €. */
    const sembrar = async () => {
        const r = (await q("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES ('http_f75_orig', 'anual', 50, ?, ?, 1, '2099-03-10')", [cat, cta])).insertId;
        const c = (await q("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario, importe) VALUES (?, '2099-03-10', 'pendiente', 'orig', 33)", [r])).insertId;
        return { r, c };
    };
    const leerCargos = (r) => q("SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, importe, estado, (SELECT r.activo FROM recibos r WHERE r.id = recibo_id) AS activo, comentario, LENGTH(comentario) AS bytes FROM fechas_cargo WHERE recibo_id = ? ORDER BY id", [r]);
    const leerRecibo = async (r) => (await q("SELECT importe, cuenta_id, DATE_FORMAT(fecha_inicial, '%Y-%m-%d') AS inicial FROM recibos WHERE id = ?", [r]))[0];
    /** Da de alta y devuelve el recibo creado con sus cargos. */
    const alta = async (cuerpo) => {
        const r = await guardar(recibo(cuerpo));
        assert.equal(r.estado, 201, JSON.stringify(r));
        const { id } = (await q('SELECT MAX(id) AS id FROM recibos WHERE concepto = ?', [A]))[0];
        return { ...(await leerRecibo(id)), id, cargos: await leerCargos(id) };
    };
    /** Las tres formas de guardar un cargo: alta, edición con fecha y edición sin fecha. */
    const operaciones = ({ r, c }) => [
        ['alta', (rx, cx) => recibo({ ...rx, cargo: [cargo(cx)] })],
        ['edición', (rx, cx) => recibo({ id: r, ...rx, cargo: [cargo({ id: c, ...cx })] })],
        ['edición sin fecha', (rx, cx) => recibo({ id: r, ...rx, cargo: [{ ...cargo({ id: c, ...cx }), fecha: undefined }] })]
    ];
    const rechaza = async (cuerpo, mensaje, etiqueta) => {
        const r = await guardar(cuerpo);
        assert.deepEqual([r.estado, r.cuerpo], [400, { error: mensaje }], etiqueta);
    };

    before(async () => {
        cat = (await q("INSERT INTO categorias (nombre, propietario_id) VALUES ('http_f75_cat', 1)")).insertId;
        cta = (await q("INSERT INTO cuentas (nombre, tipo, propietario_id) VALUES ('http_f75_cta', 'corriente', 1)")).insertId;
    });

    after(async () => {
        await q("DELETE FROM fechas_cargo WHERE recibo_id IN (SELECT id FROM recibos WHERE concepto LIKE 'http\\_f75\\_%')");
        await q("DELETE FROM recibos WHERE concepto LIKE 'http\\_f75\\_%'");
        await q('DELETE FROM categorias WHERE id = ?', [cat]);
        await q('DELETE FROM cuentas WHERE id = ?', [cta]);
    });

    test('importe y cargo[].importe no válidos: 400 en las tres operaciones, sin escribir nada', async () => {
        const ops = operaciones(await sembrar());
        const antes = await foto();
        for (const [op, cuerpo] of ops) {
            for (const [valor, m] of [[12.345, 'El importe admite como máximo 2 decimales.'], ['12.345', 'El importe admite como máximo 2 decimales.'], [0.001, 'El importe admite como máximo 2 decimales.'], [100000000, 'El importe supera el límite permitido.'], ['0', 'El importe debe ser un número positivo.'], ['\u00a05', 'El importe debe ser un número positivo.'], [-5, 'El importe debe ser un número positivo.'], ['1e3', 'El importe debe ser un número positivo.'], [0, 'Faltan campos obligatorios: importe (vacío o 0).']]) {
                await rechaza(cuerpo({ importe: valor }), m, op + ' importe ' + JSON.stringify(valor));
            }
            for (const [valor, m] of [[' ', IMPORTE_CARGO], ['\u00a0', IMPORTE_CARGO], ['\u00a05', IMPORTE_CARGO], ['5\v', IMPORTE_CARGO], ['5.', IMPORTE_CARGO], ['1e3', IMPORTE_CARGO], ['0x10', IMPORTE_CARGO], [true, IMPORTE_CARGO], [false, IMPORTE_CARGO], [[], IMPORTE_CARGO], [[5], IMPORTE_CARGO], [-0.01, IMPORTE_CARGO], ['abc', IMPORTE_CARGO], [12.345, 'El importe del cargo admite como máximo 2 decimales.'], [0.001, 'El importe del cargo admite como máximo 2 decimales.'], [100000000, 'El importe del cargo supera el límite permitido.']]) {
                for (const estado of ['pendiente', 'cargado']) await rechaza(cuerpo({}, { importe: valor, estado }), m, op + ' cargo.importe ' + estado + ' ' + JSON.stringify(valor));
            }
        }
        assert.equal(await foto(), antes);
    });

    test('importe en texto se guarda como número y cargo[].importe conserva DC-15 si es omitido, null, vacío o 0', async () => {
        for (const [valor, guardado] of [['10', '10.00'], ['10.00', '10.00'], [' 5 ', '5.00'], ['12.340', '12.34'], ['99999999.99', '99999999.99'], [99999999.99, '99999999.99'], [0.01, '0.01']]) {
            assert.equal((await alta({ importe: valor })).importe, guardado, JSON.stringify(valor));
        }
        // [valor, alta pendiente, alta cargado, edición de un pendiente personalizado en 33]
        for (const [valor, pendiente, cargado, editado] of [[undefined, null, '50.00', '33.00'], [null, null, '50.00', '33.00'], ['', null, '50.00', '33.00'], [0, '0.00', '0.00', '0.00'], ['0.00', '0.00', '0.00', '0.00'], ['12.34', '12.34', '12.34', '12.34'], ['50.00', null, '50.00', null]]) {
            const etiqueta = String(JSON.stringify(valor));
            assert.equal((await alta({ cargo: [cargo({ importe: valor })] })).cargos[0].importe, pendiente, 'alta pendiente ' + etiqueta);
            assert.equal((await alta({ cargo: [cargo({ importe: valor, estado: 'cargado' })] })).cargos[0].importe, cargado, 'alta cargado ' + etiqueta);
            const s = await sembrar();
            for (const [op, cuerpo] of operaciones(s).slice(1)) {
                await q('UPDATE fechas_cargo SET importe = 33 WHERE id = ?', [s.c]);
                assert.equal((await guardar(cuerpo({}, { importe: valor }))).estado, 201, op + ' ' + etiqueta);
                assert.equal((await leerCargos(s.r))[0].importe, editado, op + ' ' + etiqueta);
            }
        }
        // Un cargo pendiente sigue al recibo también cuando el importe del recibo llega en texto
        assert.equal((await alta({ importe: '50.00', cargo: [cargo({ importe: 50 })] })).cargos[0].importe, null);
    });

    test('fechas, cuenta, comentario, estado, activo e identificadores no válidos: 400 sin escribir nada', async () => {
        const s = await sembrar();
        const ops = operaciones(s);
        const antes = await foto();
        const FECHAS = ['2099-02-31', '2099-13-01', 'no-fecha', '2099-3-5', '2099/03/05', ' 2099-03-05', '2099-03-05 ', '2099-03-05 10:00:00', '2099-03-05T22:00:00.000Z', '0999-01-01', 20260305, true, ['2099-03-05']];
        for (const [op, cuerpo] of ops) {
            for (const v of FECHAS) {
                await rechaza(cuerpo({ fecha_inicial: v }), 'La fecha inicial debe ser una fecha válida con el formato AAAA-MM-DD.', op + ' fecha_inicial ' + JSON.stringify(v));
                if (op !== 'edición sin fecha') await rechaza(cuerpo({}, { fecha: v }), FECHA_CARGO, op + ' fecha ' + JSON.stringify(v));
            }
            for (const v of ['0', 'abc', '1.0', '0' + cta, cta + 'x', cta + 0.5, -1, true, [cta]]) await rechaza(cuerpo({ cuenta_id: v }), 'El parámetro cuenta_id debe ser un número entero positivo', op + ' cuenta ' + JSON.stringify(v));
            for (const v of [999999, 2147483648]) await rechaza(cuerpo({ cuenta_id: v }), 'La cuenta indicada no existe', op + ' cuenta ' + v);
            for (const v of [12345, 0, false, true, ['a'], {}]) await rechaza(cuerpo({}, { comentario: v }), 'El comentario del cargo debe ser texto.', op + ' comentario ' + JSON.stringify(v));
            await rechaza(cuerpo({}, { comentario: 'ok\ud83d' }), 'El comentario del cargo contiene caracteres no válidos.', op);
            for (const v of ['', '0', '1', 'true', 'false', 2, -1, 'abc', [], {}]) await rechaza(cuerpo({}, { activo: v }), 'El campo activo del cargo debe ser 0 o 1.', op + ' activo ' + JSON.stringify(v));
            for (const v of [null, 0, ...(op === 'edición sin fecha' ? [''] : [undefined])]) await rechaza(cuerpo({}, { estado: v }), 'El estado del cargo es obligatorio.', op + ' estado ' + JSON.stringify(v));
            assert.match((await guardar(cuerpo({}, { estado: 'otro' }))).cuerpo.error, /^El estado del cargo debe ser uno de/, op);
            for (const v of ['xxx', 'AUTO', 1]) await rechaza(cuerpo({ modoFechas: v }), 'El campo modoFechas debe ser auto o manual.', op + ' modoFechas ' + v);
            for (const v of [null, 'x', 5, []]) await rechaza({ ...cuerpo(), cargo: [v] }, 'Cada elemento de cargo debe ser un objeto.', op + ' cargo [' + JSON.stringify(v) + ']');
        }
        for (const [, cuerpo] of ops.slice(1)) for (const v of ['0', 'abc', '21x', '0' + s.c, s.c + '.0', 21.5, -1, true, [s.c]]) {
            await rechaza(cuerpo({}, { id: v }), 'El parámetro cargo.id debe ser un número entero positivo', 'cargo.id ' + JSON.stringify(v));
            await rechaza(cuerpo({ id: v }), 'El parámetro id debe ser un número entero positivo', 'id ' + JSON.stringify(v));
        }
        for (const v of [undefined, null, '']) await rechaza(recibo({ id: s.r, modoFechas: undefined, fecha_inicial: '2099-05-05', cargo: v }), 'Para editar un recibo en modo manual hay que indicar cargo.', String(v));
        // fecha null con id: la pantalla lo envía al vaciar la fecha; el estado no llegaba a comprobarse
        assert.match((await guardar(recibo({ id: s.r, cargo: [{ id: s.c, fecha: null, estado: 'otro' }] }))).cuerpo.error, /^El estado del cargo debe ser uno de/);
        assert.equal(await foto(), antes);
    });

    test('lo que la operación no usa se ignora: cargo[].id en el alta y cargo en modo automático', async () => {
        for (const v of ['abc', '0', '21x', 21.5, -1, true, [21], 999999]) assert.equal((await alta({ cargo: [cargo({ id: v })] })).cargos.length, 1, 'alta cargo.id ' + JSON.stringify(v));
        const basura = [undefined, null, [], 'abc', {}, 5, ['x'], [null], [[]], [{ fecha: 'no-fecha', importe: 'abc', comentario: 5, estado: 'otro', id: 'abc' }]];
        for (const v of basura) {
            const creado = await alta({ modoFechas: 'auto', fecha_inicial: '2099-05-05', cargo: v });
            assert.deepEqual(creado.cargos.map((c) => [c.fecha, c.importe, c.comentario, c.activo]), [['2099-05-05', null, '', 1]], 'alta auto ' + JSON.stringify(v));
        }
        for (const v of basura) {
            const s = await sembrar();
            const r = await guardar(recibo({ id: s.r, modoFechas: 'auto', fecha_inicial: '2099-05-05', cargo: v }));
            assert.equal(r.estado, 201, 'edición auto ' + JSON.stringify(v) + JSON.stringify(r));
            assert.deepEqual((await leerCargos(s.r)).map((c) => [c.fecha, c.importe, c.comentario, c.activo]), [['2099-05-05', '33.00', 'orig', 1]], 'edición auto ' + JSON.stringify(v));
        }
        // Un cargo sin fecha y sin id no se guarda: sus demás campos tampoco se comprueban
        const creado = await alta({ cargo: [cargo(), { id: null, fecha: null, estado: 'otro', importe: 'abc', comentario: 5 }] });
        assert.equal(creado.cargos.length, 1);
    });

    test('activo: 0, 1 y booleanos se conservan en manual y en la edición automática; el texto se rechaza', async () => {
        for (const [valor, guardado] of [[0, 0], [1, 1], [false, 0], [true, 1], [null, 1], [undefined, 1]]) {
            assert.equal((await alta({ cargo: [cargo({ activo: valor })] })).cargos[0].activo, guardado, 'alta ' + valor);
            const s = await sembrar();
            for (const [op, cuerpo] of [...operaciones(s).slice(1), ['auto', () => recibo({ id: s.r, modoFechas: 'auto', fecha_inicial: '2099-05-05', cargo: [{ activo: valor }] })]]) {
                await q('UPDATE recibos SET activo = 1 WHERE id = ?', [s.r]);
                assert.equal((await guardar(cuerpo({}, { activo: valor }))).estado, 201, op + ' ' + valor);
                assert.equal((await leerCargos(s.r))[0].activo, guardado, op + ' ' + valor);
            }
        }
        // Con fecha null y sin activo se conserva el guardado
        for (const extra of [{}, { activo: null }]) {
            const inactivo = await sembrar();
            await q('UPDATE recibos SET activo = 0 WHERE id = ?', [inactivo.r]);
            assert.equal((await guardar(recibo({ id: inactivo.r, cargo: [{ id: inactivo.c, fecha: null, ...extra }] }))).estado, 201);
            assert.equal((await leerCargos(inactivo.r))[0].activo, 0);
        }
        const s = await sembrar();
        const antes = await foto();
        for (const v of ['0', '1', 'abc', 2]) await rechaza(recibo({ id: s.r, modoFechas: 'auto', fecha_inicial: '2099-05-05', cargo: [{ activo: v }] }), 'El campo activo del cargo debe ser 0 o 1.', 'auto ' + v);
        assert.equal(await foto(), antes);
    });

    test('alta automática: el activo del primer elemento vale para todos los cargos que se generan; sin él, nacen activos (U-37)', async () => {
        const auto = (cargo) => ({ periodicidad: 'trimestral', modoFechas: 'auto', fecha_inicial: '2099-05-05', cargo });
        const VACIO = { id: null, fecha: null };
        for (const [lista, guardado] of [
            [undefined, 1],
            [null, 1],
            [[], 1],
            [[VACIO], 1],
            [[{ ...VACIO, activo: null }], 1],
            [[{ ...VACIO, activo: 1 }], 1],
            [[{ ...VACIO, activo: true }], 1],
            [[{ ...VACIO, activo: 0 }], 0],
            [[{ ...VACIO, activo: false }], 0],
            [[{ activo: 0 }, { activo: 1 }], 0]
        ]) {
            const { cargos } = await alta(auto(lista));
            assert.deepEqual(cargos.map((c) => [c.fecha, c.estado, c.activo]), ['05', '08', '11'].map((mes) => [`2099-${mes}-05`, 'pendiente', guardado]), JSON.stringify(lista));
        }
        const antes = await foto();
        for (const activo of ['0', '1', '', 'abc', 2, -1, [], {}]) await rechaza(recibo(auto([{ ...VACIO, activo }])), 'El campo activo del cargo debe ser 0 o 1.', 'activo ' + JSON.stringify(activo));
        assert.equal(await foto(), antes);
    });

    test('al editar, el activo del primer elemento es el del recibo; sin él, el recibo conserva el suyo (U-44, F-91, DC-118)', async () => {
        const editar = async (r, cuerpo) => assert.equal((await guardar(recibo({ id: r, ...cuerpo }))).estado, 201);
        for (const previo of [0, 1]) {
            const con = async () => {
                const s = await sembrar();
                await q('UPDATE recibos SET activo = ? WHERE id = ?', [previo, s.r]);
                return { ...s, antes: await leerCargos(s.r) };
            };
            const activos = async (r) => (await leerCargos(r)).map((c) => c.activo);

            // La pantalla depende de esto: un primer elemento sin fecha ni activo no cambia el recibo
            for (const primero of [{ id: null, fecha: null, activo: null }, { id: null, fecha: null }]) {
                const s = await con();
                await editar(s.r, { cargo: [primero] });
                assert.deepEqual(await leerCargos(s.r), s.antes, 'solo el recibo');
                await editar(s.r, { cargo: [primero, cargo({ id: s.c, fecha: '2099-03-10', comentario: 'nuevo' }), cargo({ fecha: '2099-12-10' })] });
                assert.deepEqual((await leerCargos(s.r)).map((c) => [c.activo, c.comentario]), [[previo, 'nuevo'], [previo, 'c']], 'un cargo y una fecha nueva');
            }
            const auto = await con();
            await editar(auto.r, { modoFechas: 'auto', fecha_inicial: '2099-03-10', cargo: [{ activo: null }] });
            assert.deepEqual(await activos(auto.r), [previo], 'automático');

            // Con activo, cambia el recibo
            for (const activo of [0, 1]) {
                const s = await con();
                await editar(s.r, { cargo: [{ id: null, fecha: null, activo }] });
                assert.deepEqual(await activos(s.r), [activo]);
            }
            // Comportamiento anterior no deseado (hasta F-91): con fecha y sin activo valía 1 y reactivaba el recibo
            for (const activo of [undefined, null]) for (const extra of [{}, { id: true }]) {
                const s = await con();
                await editar(s.r, { cargo: [{ ...cargo(extra.id ? { id: s.c, fecha: '2099-03-10' } : { fecha: '2099-12-10' }), activo }] });
                assert.deepEqual([...new Set(await activos(s.r))], [previo], JSON.stringify([activo, extra]));
            }
        }
    });

    test('comentario: 65 535 bytes se guardan íntegros y 65 536 dan 400, en alta y edición (F-71)', async () => {
        const s = await sembrar();
        for (const [nombre, cabe, sobra] of [
            ['ASCII', 'a'.repeat(65535), 'a'.repeat(65536)],
            ['2 bytes', 'ñ'.repeat(32767) + 'a', 'ñ'.repeat(32768)],
            ['3 bytes', '€'.repeat(21845), '€'.repeat(21845) + 'a'],
            ['4 bytes', '😀'.repeat(16383) + 'abc', '😀'.repeat(16384)]
        ]) {
            assert.deepEqual([Buffer.byteLength(cabe), Buffer.byteLength(sobra)], [65535, 65536], nombre);
            for (const [op, cuerpo] of operaciones(s)) {
                // Si falla, el error interno queda en `lineas`: en el paso 0 hubo un 500 sin explicar en esta frontera
                const { resultado, lineas } = await conCapturaDeConsola(() => guardar(cuerpo({}, { comentario: cabe })));
                assert.equal(resultado.estado, 201, nombre + ' ' + op + ' ' + lineas.filter((l) => l.startsWith('ERR')).map((l) => l.slice(0, 300)).join('\n'));
                const id = op === 'alta' ? (await q('SELECT MAX(id) AS id FROM recibos WHERE concepto = ?', [A]))[0].id : s.r;
                const [guardado] = await leerCargos(id);
                assert.equal(guardado.bytes, 65535, nombre + ' ' + op);
                assert.ok(guardado.comentario === cabe, nombre + ' ' + op + ': contenido distinto');
                const antes = await foto();
                await rechaza(cuerpo({}, { comentario: sobra }), LARGO, nombre + ' ' + op);
                assert.ok((await foto()) === antes, nombre + ' ' + op + ': no cambia nada');
            }
        }
        // `null`: un alta lo guarda vacío y una edición conserva el que había (DC-109, F-99)
        const [{ comentario: previo }] = await leerCargos(s.r);
        for (const [op, cuerpo] of operaciones(s)) {
            assert.equal((await guardar(cuerpo({}, { comentario: null }))).estado, 201, op + ' null');
            const id = op === 'alta' ? (await q('SELECT MAX(id) AS id FROM recibos WHERE concepto = ?', [A]))[0].id : s.r;
            assert.ok((await leerCargos(id))[0].comentario === (op === 'alta' ? '' : previo), op + ' null');
        }
    });

    test('el límite del JSON completo (100 KB) es otro: actúa antes de llegar a Recibos', async () => {
        const dos = recibo({ cargo: [cargo({ comentario: 'a'.repeat(65535) }), cargo({ fecha: '2099-05-10', comentario: 'a'.repeat(65535) })] });
        const antes = await foto();
        const { resultado, lineas } = await conCapturaDeConsola(() => guardar(dos));
        assert.deepEqual([resultado.estado, lineas.some((l) => /entity too large/.test(l)), lineas.some((l) => /recibos/.test(l))], [500, true, false]);
        // Por debajo de ese límite, el rechazo sí es del validador de Recibos y queda en el log
        const cerca = await conCapturaDeConsola(() => guardar(recibo({ cargo: [cargo({ comentario: 'a'.repeat(102000) })] })));
        assert.deepEqual([cerca.resultado.estado, cerca.resultado.cuerpo.error], [400, LARGO]);
        assert.ok(cerca.lineas.some((l) => l.includes('recibos - alta o edición: ' + LARGO)));
        assert.ok((await foto()) === antes);
    });

    test('sin escrituras parciales: segundo cargo no válido y cuenta inexistente con cargos válidos', async () => {
        const s = await sembrar();
        const antes = await foto();
        for (const id of [undefined, s.r]) {
            const primero = cargo({ id: id && s.c, estado: 'cargado', comentario: 'cambiado' });
            await rechaza(recibo({ id, concepto: 'http_f75_parcial', importe: 60, cargo: [primero, cargo({ fecha: '2099-05-10', importe: 100000000 })] }), 'El importe del cargo supera el límite permitido.', 'segundo cargo');
            const { resultado, lineas } = await conCapturaDeConsola(() => guardar(recibo({ id, concepto: 'http_f75_parcial', importe: 60, cuenta_id: 999999, cargo: [primero, cargo({ fecha: '2099-05-10' })] })));
            assert.deepEqual([resultado.estado, resultado.cuerpo], [400, { error: 'La cuenta indicada no existe' }]);
            assert.ok(lineas.some((l) => l.includes('ER_NO_REFERENCED_ROW_2')), 'la clave foránea falla con la transacción abierta');
            // Aquí el fallo llega después de actualizar el recibo y su primer cargo
            if (id) await rechaza(recibo({ id, concepto: 'http_f75_parcial', importe: 60, cargo: [primero, cargo({ id: 999999, fecha: '2099-05-10' })] }), 'El cargo indicado no pertenece a este recibo.', 'rollback');
        }
        assert.equal(await foto(), antes);
    });

    test('alta sin `modoFechas` ni cargos: 400 sin escribir nada, igual que con cargos sin fecha (F-86, DC-105)', async () => {
        const s = await sembrar();
        const antes = await foto();
        const MANUAL = 'En modo manual, el campo cargo es obligatorio y debe ser un array no vacío.';
        const NINGUNO = 'Se debe proporcionar al menos uno de estos campos: cargo o fecha_inicial.';
        for (const lista of [undefined, null, []]) {
            const etiqueta = String(JSON.stringify(lista));
            for (const modoFechas of [undefined, null, '']) {
                await rechaza(recibo({ modoFechas, fecha_inicial: '2099-05-05', cargo: lista }), FALTA_FECHA, JSON.stringify(modoFechas) + ' ' + etiqueta);
                await rechaza(recibo({ modoFechas, cargo: lista }), lista ? FALTA_FECHA : NINGUNO, 'sin fecha_inicial ' + etiqueta);
            }
            await rechaza(recibo({ fecha_inicial: '2099-05-05', cargo: lista }), MANUAL, 'manual ' + etiqueta);
        }
        assert.equal(await foto(), antes);
        // Lo demás no cambia: con una fecha no hace falta el modo, y al editar una lista vacía sigue sin tocar los cargos
        assert.deepEqual((await alta({ modoFechas: undefined })).cargos.map((c) => c.fecha), ['2099-04-10']);
        assert.equal((await guardar(recibo({ id: s.r, concepto: 'http_f75_orig', modoFechas: undefined, cargo: [] }))).estado, 201);
        assert.deepEqual((await leerCargos(s.r)).map((c) => [c.fecha, c.importe]), [['2099-03-10', '33.00']]);
    });

    test('alta manual sin fechas: 400; con ellas, fecha_inicial es la primera informada de la lista y se mantiene DC-14', async () => {
        const antes = await foto();
        for (const fechas of [[null], [null, null], [undefined], [''], ['1970-01-01']]) for (const extra of [{}, { modoFechas: undefined }, { fecha_inicial: '2099-05-05' }]) {
            await rechaza(recibo({ ...extra, cargo: fechas.map((fecha) => cargo({ fecha })) }), FALTA_FECHA, JSON.stringify([fechas, extra]));
        }
        for (const fechas of [['2099-12-12', '2100-01-01'], ['2100-01-01', '2099-12-12'], [null, '2100-01-01', '2099-12-12']]) {
            const r = await guardar(recibo({ cargo: fechas.map((fecha) => cargo({ fecha })) }));
            const [primera, otra] = fechas.filter(Boolean);
            assert.equal(r.estado, 400);
            assert.ok(r.cuerpo.error.startsWith('Todas las fechas de un recibo deben ser del año ' + primera.slice(0, 4) + ' (DC-14). Fuera de ese año: ' + otra + '.'), r.cuerpo.error);
        }
        assert.equal(await foto(), antes);
        for (const [fechas, inicial] of [[['2099-09-09', '2099-02-02'], '2099-09-09'], [[null, '2099-09-09', '2099-02-02'], '2099-09-09'], [['1970-01-01', '2099-05-05'], '2099-05-05']]) {
            const creado = await alta({ cargo: fechas.map((fecha) => cargo({ fecha })) });
            assert.equal(creado.inicial, inicial, JSON.stringify(fechas));
            assert.deepEqual(creado.cargos.map((c) => c.fecha), fechas.filter((f) => f && f !== '1970-01-01'));
        }
        assert.equal((await alta({ fecha_inicial: '2099-01-02' })).inicial, '2099-01-02', 'fecha_inicial informada manda');
        // Edición: sin fechas no se rechaza y no cambian ni fecha_inicial ni los cargos
        const s = await sembrar();
        for (const lista of [[{ id: null, fecha: null }], [{ id: s.c, fecha: null, estado: 'pendiente', comentario: 'orig', activo: 1 }]]) {
            assert.equal((await guardar(recibo({ id: s.r, concepto: 'http_f75_orig', cargo: lista }))).estado, 201);
            assert.equal((await leerRecibo(s.r)).inicial, '2099-03-10');
            assert.deepEqual((await leerCargos(s.r)).map((c) => [c.fecha, c.importe, c.comentario]), [['2099-03-10', '33.00', 'orig']]);
        }
    });

    test('orden: el rol va antes; el 400 de campo precede al 404, al 403 y a los valores que se comprueban en la base', async () => {
        const s = await sembrar();
        for (const [nombre, cuerpo, token, valido] of [
            ['inexistente', { id: 999999 }, undefined, [404, 'REGISTRO_NO_ENCONTRADO']],
            ['ajeno', { id: s.r }, banco.tokens.limited, [403, 'SIN_PERMISO']],
            ['privacidad ajena', { id: s.r, es_privado: 1 }, banco.tokens.usuario, [403, 'PRIVACIDAD_NO_PERMITIDA']]
        ]) {
            const ok = await guardar(recibo({ ...cuerpo, cargo: [cargo({ id: s.c })] }), token);
            assert.deepEqual([ok.estado, ok.cuerpo.codigo], valido, nombre);
            for (const [campo, mal] of [['cargo', { cargo: [cargo({ id: s.c, importe: 'abc' })] }], ['importe', { importe: 'abc' }]]) {
                const r = await guardar(recibo({ ...cuerpo, ...mal }), token);
                assert.deepEqual([r.estado, r.cuerpo.codigo ?? null], [400, null], nombre + ' ' + campo);
            }
        }
        await rechaza(recibo({ periodicidad: 'otra', categoria: 'otra', importe: 'abc' }), 'El importe debe ser un número positivo.');
        assert.match((await guardar(recibo({ periodicidad: 'otra' }))).cuerpo.error, /^La periodicidad debe ser una de/);
        assert.equal((await guardar(recibo({ importe: 'abc' }), banco.tokens.reader)).estado, 403);
    });

    test('los límites coinciden con el esquema', async () => {
        const val = await import('../src/utils/validacionRecibos.mjs');
        const columnas = await q("SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) AS c, COLUMN_TYPE AS t, CHARACTER_OCTET_LENGTH AS bytes FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('recibos', 'fechas_cargo')");
        const col = Object.fromEntries(columnas.map((x) => [x.c, x]));
        for (const c of ['recibos.importe', 'fechas_cargo.importe']) assert.equal(col[c].t, 'decimal(10,2)', c);
        assert.equal(val.IMPORTE_MAXIMO_RECIBO, 99999999.99);
        assert.deepEqual([col['fechas_cargo.comentario'].t, Number(col['fechas_cargo.comentario'].bytes)], ['text', val.BYTES_MAXIMOS_COMENTARIO_CARGO]);
    });
});

// F-87 (#369). Medido antes del cambio en esta misma base (2026-12-26): `2026-02-31` borraba el cargo del 3 de marzo,
// `fecha=` vacía y un id como `12x` borraban el recibo entero, y sin cargo en la fecha se respondía 200.
describe('F-87: el borrado de un recibo solo afecta a la fecha y al id pedidos', () => {
    const FECHA = 'La fecha del cargo debe ser una fecha válida con el formato AAAA-MM-DD.';
    const ID = 'El parámetro id debe ser un número entero positivo';
    const SIN_CARGO = 'El recibo no tiene ningún cargo en esa fecha.';
    let cat;
    let cta;
    const q = async (sql, p) => (await banco.db.query(sql, p))[0];
    const borrar = (resto, token = banco.tokens.admin) => peticion('DELETE', '/api/recibos/' + resto, { token });
    /** Las dos tablas completas: también detecta un `modificado_por` o un `updated_at` cambiados. */
    const foto = async () => JSON.stringify([await q('SELECT * FROM recibos ORDER BY id'), await q('SELECT * FROM fechas_cargo ORDER BY id')]);
    const crear = async (cargos, { propietario = 1, privado = 0, origen = null } = {}) => {
        const id = (await q("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, es_privado, fecha_inicial, recibo_origen_id, updated_at) VALUES ('http_f87', 'mensual', 50, ?, ?, ?, ?, '2026-03-10', ?, '2026-01-01 00:00:00')", [cat, cta, propietario, privado, origen])).insertId;
        for (const [fecha, estado = 'pendiente'] of cargos) await q("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) VALUES (?, ?, ?, '')", [id, fecha, estado]);
        return id;
    };
    const quedan = async (id) => (await q("SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS f FROM fechas_cargo WHERE recibo_id = ? ORDER BY id", [id])).map((c) => c.f);
    const existe = async (id) => (await q('SELECT id FROM recibos WHERE id = ?', [id])).length === 1;
    const rechaza = async (resto, esperado, token) => {
        const antes = await foto();
        const r = await borrar(resto, token);
        assert.deepEqual([r.estado, r.cuerpo?.message], esperado, resto);
        assert.equal(await foto(), antes, resto + ': nada escrito');
    };

    before(async () => {
        cat = (await q("INSERT INTO categorias (nombre, propietario_id) VALUES ('http_f87_cat', 1)")).insertId;
        cta = (await q("INSERT INTO cuentas (nombre, tipo, propietario_id) VALUES ('http_f87_cta', 'corriente', 1)")).insertId;
    });

    after(async () => {
        await q("DELETE FROM fechas_cargo WHERE recibo_id IN (SELECT id FROM recibos WHERE concepto = 'http_f87')");
        await q("UPDATE recibos SET recibo_origen_id = NULL WHERE concepto = 'http_f87'");
        await q("DELETE FROM recibos WHERE concepto = 'http_f87'");
        await q('DELETE FROM categorias WHERE id = ?', [cat]);
        await q('DELETE FROM cuentas WHERE id = ?', [cta]);
    });

    test('una fecha no válida, vacía o repetida responde 400 sin borrar ni escribir nada', async () => {
        const unico = await crear([['2026-03-03']]);
        await rechaza(unico + '?fecha=2026-02-31', [400, FECHA]);
        const id = await crear([['2026-03-03'], ['2026-03-10']]);
        for (const fecha of ['fecha=2026-02-31', 'fecha=', 'fecha=%20', 'fecha=no-fecha', 'fecha=0', 'fecha=null', 'fecha=undefined', 'fecha=2026-3-10', 'fecha=2026/03/10', 'fecha=%202026-03-10', 'fecha=2026-03-10%20', 'fecha=2026-03-10T10:00:00Z', 'fecha=0999-01-01', 'fecha=2026-03-03&fecha=2026-03-10', 'fecha=2026-03-10&fecha=2026-03-10', 'fecha[]=2026-03-10', 'fecha[x]=2026-03-10']) {
            await rechaza(id + '?' + fecha, [400, FECHA]);
        }
    });

    test('un id mal formado responde 400: antes `12x` borraba el recibo 12', async () => {
        const id = await crear([['2026-03-10']]);
        for (const malo of [id + 'x', id + '.0', '0' + id, 'abc', '0', '-1', '1e1', '99999999999999999999']) await rechaza(malo, [400, ID]);
    });

    test('una fecha válida sin cargo responde 404 y no toca el recibo', async () => {
        const id = await crear([['2026-03-10'], ['2026-06-10']]);
        await rechaza(id + '?fecha=2026-05-05', [404, SIN_CARGO]);
        await rechaza((await crear([])) + '?fecha=2026-05-05', [404, SIN_CARGO]);
        const origen = await crear([['2025-03-10']]);
        await crear([['2026-03-10']], { origen });
        await rechaza(origen + '?fecha=2025-05-05', [404, SIN_CARGO]);
    });

    test('lo válido se borra igual que antes', async () => {
        const id = await crear([['2026-03-10'], ['2026-06-10']]);
        assert.equal((await borrar(id + '?fecha=2026-03-10')).estado, 200);
        assert.deepEqual([await quedan(id), await existe(id)], [['2026-06-10'], true]);
        assert.equal((await q('SELECT modificado_por FROM recibos WHERE id = ?', [id]))[0].modificado_por, USUARIOS.admin.id);
        assert.equal((await borrar(id + '?fecha=2026-06-10&periodicidad=mensual')).estado, 200);
        assert.equal(await existe(id), false, 'el último cargo se lleva el recibo');
        for (const cargos of [[['2026-03-10'], ['2026-06-10']], []]) {
            const entero = await crear(cargos);
            assert.equal((await borrar(entero + '?periodicidad=mensual')).estado, 200);
            assert.deepEqual([await quedan(entero), await existe(entero)], [[], false], 'sin fecha se borra entero');
        }
    });

    test('los 409 no cambian', async () => {
        const CERRADO = 'Un cargo pagado solo se puede borrar durante el mes en que vence. Para hacerlo ahora, activa «Permitir editar/borrar recibos pagados» en Ajustes › Administrar recibos.';
        const id = await crear([['2020-03-10', 'cargado'], ['2020-06-10']]);
        await rechaza(id + '?fecha=2020-03-10', [409, CERRADO]);
        await rechaza(String(id), [409, 'No se puede borrar un recibo con cargos pagados. Para quitar solo lo que quedó sin pagar, desactívalo y usa «Limpiar cargos sin pagar» en «Inactivos». Para borrarlo entero, activa «Permitir editar/borrar recibos pagados» en Ajustes › Administrar recibos.']);
        const origen = await crear([['2025-03-10']]);
        await crear([['2026-03-10']], { origen });
        await rechaza(origen + '?fecha=2025-03-10', [409, 'No se puede borrar un recibo que tiene recibos de años posteriores.']);
        assert.equal((await borrar(id + '?fecha=2020-03-10&permitirPagados=1')).estado, 200, 'el administrador lo fuerza (DC-21)');
        assert.deepEqual(await quedan(id), ['2020-06-10']);
    });

    test('orden y traza: rol, 400 de campo, 404 y 403 del registro; cada borrado y cada rechazo quedan en el log', async () => {
        const ajeno = await crear([['2026-03-10']], { privado: 1 });
        const { usuario, reader } = banco.tokens;
        for (const fecha of ['no-fecha', '2026-05-05']) assert.equal((await borrar(ajeno + '?fecha=' + fecha, reader)).estado, 403);
        await rechaza('999999?fecha=no-fecha', [400, FECHA]);
        await rechaza('999999?fecha=2026-03-10', [404, 'No se ha encontrado el registro.']);
        await rechaza(ajeno + '?fecha=no-fecha', [400, FECHA], usuario);
        await rechaza(ajeno + '?fecha=2026-05-05', [403, 'No tienes permisos para borrar este registro.'], usuario);

        const lineas = async (resto) => (await conCapturaDeConsola(() => borrar(resto))).lineas;
        assert.ok((await lineas(ajeno + '?fecha=2026-05-05')).some((l) => l.includes('recibos - borrado rechazado: ' + SIN_CARGO)));
        assert.ok((await lineas(ajeno + '?fecha=no-fecha')).some((l) => l.includes('recibos - borrado rechazado: ' + FECHA)));
        assert.ok((await lineas(ajeno + '?fecha=2026-03-10')).some((l) => l.includes('recibos - borrado: recibo ' + ajeno + ', cargo del 2026-03-10')));
        const entero = await crear([['2026-03-10']]);
        assert.ok((await lineas(String(entero))).some((l) => l.includes('recibos - borrado: recibo ' + entero + ' entero')));
    });
});

// F-98 (#399), DC-117. Medido antes del cambio (2026-12-30): todos los rechazos de aquí respondían 201 y dejaban dos cargos el mismo día.
describe('F-98: un recibo no puede tener dos cargos en la misma fecha', () => {
    const q = async (sql, p) => (await banco.db.query(sql, p))[0];
    const [ENE, FEB, MAR, ABR, MAY] = ['01', '02', '03', '04', '05'].map((mes) => `2099-${mes}-05`);
    const REPETIDO = (fecha) => `El recibo ya tiene un cargo el ${fecha.split('-').reverse().join('/')}.`;
    let cat;
    let cta;

    before(async () => {
        cat = (await q("INSERT INTO categorias (nombre, propietario_id) VALUES ('http_f98_cat', 1)")).insertId;
        cta = (await q("INSERT INTO cuentas (nombre, tipo, propietario_id) VALUES ('http_f98_cta', 'corriente', 1)")).insertId;
    });

    after(async () => {
        await q("DELETE FROM fechas_cargo WHERE recibo_id IN (SELECT id FROM recibos WHERE concepto LIKE 'http_f98%')");
        await q("DELETE FROM recibos WHERE concepto LIKE 'http_f98%'");
        await q('DELETE FROM categorias WHERE id = ?', [cat]);
        await q('DELETE FROM cuentas WHERE id = ?', [cta]);
    });

    async function sembrar(...cargos) {
        const id = (await q("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES ('http_f98', 'mensual', 50, ?, ?, 1, ?)", [cat, cta, cargos[0][0]])).insertId;
        const c = [];
        for (const [fecha, estado = 'pendiente'] of cargos) {
            const { insertId } = await q("INSERT INTO fechas_cargo (recibo_id, fecha, estado, importe, comentario) VALUES (?, ?, ?, ?, '')", [id, fecha, estado, estado === 'cargado' ? 50 : null]);
            c.push({ id: insertId, fecha, estado, comentario: '' });
        }
        return { id, c };
    }

    const enviar = (cuerpo) => peticion('POST', '/api/recibos', { token: banco.tokens.admin, cuerpo: { concepto: 'http_f98', periodicidad: 'mensual', importe: 50, categoria: 'http_f98_cat', cuenta_id: cta, modoFechas: 'manual', ...cuerpo } });
    const guardar = (r, cargo, resto) => enviar({ id: r.id, cargo, ...resto });
    const automatico = (r, fecha_inicial) => guardar(r, [], { modoFechas: 'auto', fecha_inicial });
    const nuevo = (fecha) => ({ fecha, estado: 'pendiente', comentario: '' });
    const quedan = async (id) => (await q("SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, estado FROM fechas_cargo WHERE recibo_id = ? ORDER BY fecha, id", [id])).map((c) => ({ ...c }));
    const fechas = async (id) => (await quedan(id)).map((c) => c.fecha);
    const foto = async () => JSON.stringify([await q('SELECT * FROM recibos ORDER BY id'), await q('SELECT * FROM fechas_cargo ORDER BY id')]);

    async function rechaza(operacion, fecha) {
        const antes = await foto();
        const r = await operacion();
        assert.deepEqual([r.estado, r.cuerpo?.error], [400, REPETIDO(fecha)]);
        assert.equal(await foto(), antes, 'un rechazo no escribe nada');
    }

    test('rechaza mover un cargo a la fecha de otro, esté pendiente, pagado o rechazado, también en un recibo inactivo', async () => {
        for (const otro of [[MAR], [MAR, 'cargado'], [MAR, 'rechazado']]) {
            const r = await sembrar([FEB], otro);
            for (const activo of [1, 0]) {
                await q('UPDATE recibos SET activo = ? WHERE id = ?', [activo, r.id]);
                await rechaza(() => guardar(r, [{ ...r.c[0], fecha: MAR }]), MAR);
            }
        }
    });

    test('rechaza añadir una fecha que ya existe, en cualquier estado, y un alta con la fecha repetida', async () => {
        for (const otro of [[MAR], [MAR, 'cargado'], [MAR, 'rechazado']]) {
            const r = await sembrar([FEB], otro);
            await rechaza(() => guardar(r, [nuevo(MAR)]), MAR);
        }
        await rechaza(() => enviar({ cargo: [nuevo(FEB), nuevo(FEB)] }), FEB);
    });

    test('un cargo rechazado se resuelve en él mismo: vuelve a pendiente o se paga, sin añadir otro', async () => {
        for (const estado of ['pendiente', 'cargado']) {
            const r = await sembrar([MAR, 'rechazado']);
            assert.equal((await guardar(r, [{ ...r.c[0], estado }])).estado, 201);
            assert.deepEqual(await quedan(r.id), [{ id: r.c[0].id, fecha: MAR, estado }]);
        }
    });

    test('el modo automático corre las fechas y rechaza entero el cambio que cae en un pagado', async () => {
        const r = await sembrar([FEB], [MAR], [ABR]);
        assert.equal((await automatico(r, MAR)).estado, 201);
        assert.deepEqual((await quedan(r.id)).map((c) => [c.id, c.fecha]), [[r.c[0].id, MAR], [r.c[1].id, ABR], [r.c[2].id, MAY]]);
        assert.deepEqual((await q('SELECT DISTINCT modificado_por FROM fechas_cargo WHERE recibo_id = ?', [r.id])).map((c) => c.modificado_por), [USUARIOS.admin.id]);

        const pagado = await sembrar([FEB], [MAR, 'cargado'], [ABR]);
        await rechaza(() => automatico(pagado, MAR), MAR);
    });

    test('intercambiar fechas, correrlas y reutilizar la que queda libre se guarda en una sola vez', async () => {
        const cruce = await sembrar([FEB], [MAR]);
        assert.equal((await guardar(cruce, [{ ...cruce.c[0], fecha: MAR }, { ...cruce.c[1], fecha: FEB }])).estado, 201);
        assert.deepEqual((await quedan(cruce.id)).map((c) => c.id), [cruce.c[1].id, cruce.c[0].id]);

        const corridas = await sembrar([FEB], [MAR]);
        assert.equal((await guardar(corridas, [{ ...corridas.c[0], fecha: MAR }, { ...corridas.c[1], fecha: ABR }])).estado, 201);
        assert.deepEqual((await quedan(corridas.id)).map((c) => [c.id, c.fecha]), [[corridas.c[0].id, MAR], [corridas.c[1].id, ABR]]);

        const libre = await sembrar([FEB], [MAR]);
        assert.equal((await guardar(libre, [nuevo(MAR), { ...libre.c[1], fecha: ENE }])).estado, 201);
        assert.deepEqual(await fechas(libre.id), [ENE, FEB, MAR]);
    });

    test('un mismo cargo enviado dos veces se queda con la última fecha, como antes', async () => {
        for (const ultima of [ABR, FEB]) {
            const r = await sembrar([FEB]);
            assert.equal((await guardar(r, [{ ...r.c[0], fecha: MAR }, { ...r.c[0], fecha: ultima }])).estado, 201);
            assert.deepEqual(await fechas(r.id), [ultima]);
        }
    });

    test('mover un cargo guarda también su autor y el resto de campos', async () => {
        const r = await sembrar([FEB], [MAR]);
        assert.equal((await guardar(r, [{ ...r.c[0], fecha: ABR, comentario: 'movido' }])).estado, 201);
        const [fila] = await q("SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, comentario, modificado_por FROM fechas_cargo WHERE id = ?", [r.c[0].id]);
        assert.deepEqual({ ...fila }, { fecha: ABR, comentario: 'movido', modificado_por: USUARIOS.admin.id });
    });

    test('dos altas de la misma fecha a la vez: entra una', async () => {
        for (let i = 0; i < 5; i += 1) {
            const r = await sembrar([FEB]);
            const respuestas = await Promise.all([guardar(r, [nuevo(MAR)]), guardar(r, [nuevo(MAR)])]);
            assert.deepEqual(respuestas.map((x) => x.estado).sort(), [201, 400]);
            assert.deepEqual(await fechas(r.id), [FEB, MAR]);
        }
    });

    test('borrar un cargo por su fecha deja los demás', async () => {
        const r = await sembrar([FEB], [MAR], [ABR]);
        assert.equal((await peticion('DELETE', `/api/recibos/${r.id}?fecha=${MAR}`, { token: banco.tokens.admin })).estado, 200);
        assert.deepEqual(await fechas(r.id), [FEB, ABR]);
    });
});

// F-91 (#379), DC-21, DC-100. Medido antes del cambio (2026-12-27): cualquiera con permiso de escritura cambiaba el
// estado, la fecha, el importe o el comentario de un pagado de otro mes, con o sin `permitirPagados`: 201.
describe('F-91: un cargo pagado solo cambia durante el mes en que vence', () => {
    const REGLA = (verbo) => `Un cargo pagado solo se puede ${verbo} durante el mes en que vence. `;
    const SIGUE = { admin: 'Para hacerlo ahora, activa «Permitir editar/borrar recibos pagados» en Ajustes › Administrar recibos.', usuario: 'Pide a un administrador que lo haga.' };
    const VACIO = { id: null, fecha: null, activo: null };
    let cat;
    let cta;
    let mesActual;
    const q = async (sql, p) => (await banco.db.query(sql, p))[0];
    const foto = async () => JSON.stringify([await q('SELECT * FROM recibos ORDER BY id'), await q('SELECT * FROM fechas_cargo ORDER BY id')]);
    const leer = (r) => q("SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, estado, importe, comentario, (SELECT r.activo FROM recibos r WHERE r.id = recibo_id) AS activo FROM fechas_cargo WHERE recibo_id = ? ORDER BY id", [r]);
    /** Recibo de 50 € con cargos `[fecha, estado, importe, comentario]`, del año del primero. */
    const sembrar = async (...cargos) => {
        const r = (await q("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, fecha_inicial) VALUES ('http_f91', 'trimestral', 50, ?, ?, ?, ?)", [cat, cta, USUARIOS.usuario.id, cargos[0][0]])).insertId;
        for (const [fecha, estado = 'cargado', importe = null, comentario = 'orig'] of cargos) await q('INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario, importe) VALUES (?, ?, ?, ?, ?)', [r, fecha, estado, comentario, importe]);
        return { r, c: await leer(r) };
    };
    const tal = ({ id, fecha, estado, comentario, activo }, cambios) => ({ id, fecha, estado, comentario, activo, ...cambios });
    const guardar = (r, cargo, extra, rol = 'usuario') => peticion('POST', '/api/recibos', { token: banco.tokens[rol], cuerpo: { id: r, concepto: 'http_f91', periodicidad: 'trimestral', importe: 50, categoria: 'http_f91_cat', cuenta_id: cta, modoFechas: 'manual', cargo, ...extra } });
    const PAGADO = { estado: 'cargado', importe: '42.00' };
    const rechaza = async (r, cargo, extra, rol, etiqueta) => {
        const antes = await foto();
        const res = await guardar(r, cargo, extra, rol);
        assert.deepEqual([res.estado, res.cuerpo?.error], [409, REGLA('cambiar') + SIGUE[rol ?? 'usuario']], etiqueta);
        assert.equal(await foto(), antes, etiqueta + ': nada escrito');
    };

    before(async () => {
        const { hoyEnZona } = await import('../src/db/db_ajustes.mjs');
        const hoy = await hoyEnZona();
        mesActual = hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0');
        cat = (await q("INSERT INTO categorias (nombre, propietario_id) VALUES ('http_f91_cat', 1)")).insertId;
        cta = (await q("INSERT INTO cuentas (nombre, tipo, propietario_id) VALUES ('http_f91_cta', 'corriente', 1)")).insertId;
    });

    after(async () => {
        await q('DELETE FROM fechas_cargo WHERE recibo_id IN (SELECT id FROM recibos WHERE categoria_id = ?)', [cat]);
        await q('DELETE FROM recibos WHERE categoria_id = ?', [cat]);
        await q('DELETE FROM categorias WHERE id = ?', [cat]);
        await q('DELETE FROM cuentas WHERE id = ?', [cta]);
    });

    /** Los cambios protegidos: [nombre, elemento de `cargo`]. */
    const CAMBIOS = [
        ['a pendiente', (c) => tal(c, { estado: 'pendiente' })],
        ['a pendiente con estado vacío', (c) => tal(c, { estado: '' })],
        ['a rechazado', (c) => tal(c, { estado: 'rechazado' })],
        ['fecha', (c) => tal(c, { fecha: c.fecha.slice(0, 8) + '20' })],
        ['fecha al mes en curso', (c) => tal(c, { fecha: mesActual + '-10' }), { permitirFueraDeAnio: true }],
        ['importe', (c) => tal(c, { importe: 77 })],
        ['importe 0', (c) => tal(c, { importe: 0 })],
        ['comentario', (c) => tal(c, { comentario: 'x' })],
        ['comentario vacío', (c) => tal(c, { comentario: '' })],
        ['sin fecha, estado', (c) => ({ id: c.id, estado: 'pendiente' })],
        ['sin fecha, importe', (c) => ({ id: c.id, importe: 77 })],
        ['sin fecha, comentario vacío', (c) => ({ id: c.id, comentario: '' })]
    ];

    test('en un mes pasado, futuro o de otro año da 409 sin escribir nada; el permiso solo vale para un administrador', async () => {
        for (const fecha of ['2020-03-10', '2099-03-10', String(Number(mesActual.slice(0, 4)) - 1) + mesActual.slice(4) + '-10']) {
            for (const [nombre, cambio, extra] of CAMBIOS) {
                const s = await sembrar([fecha, 'cargado', 42]);
                // Sin permiso de fechas fuera de año, el 400 de DC-14 va antes que el 409
                const rol = extra ? 'admin' : 'usuario';
                await rechaza(s.r, [cambio(s.c[0])], extra, rol, fecha + ' ' + nombre);
            }
            const s = await sembrar([fecha, 'cargado', 42]);
            const cambio = [tal(s.c[0], { comentario: 'x' })];
            await rechaza(s.r, cambio, { permitirPagados: true }, 'usuario', fecha + ' usuario con permiso');
            for (const valor of [undefined, false, 1, '1', 'true']) await rechaza(s.r, cambio, { permitirPagados: valor }, 'admin', fecha + ' admin ' + valor);
        }
    });

    test('con el interruptor, un administrador hace cualquiera de esos cambios y queda traza', async () => {
        for (const [nombre, cambio, extra] of CAMBIOS) {
            const s = await sembrar(['2099-03-10', 'cargado', 42]);
            const { resultado, lineas } = await conCapturaDeConsola(() => guardar(s.r, [cambio(s.c[0])], { ...extra, permitirPagados: true }, 'admin'));
            assert.equal(resultado.estado, 201, nombre + JSON.stringify(resultado));
            assert.notDeepEqual(await leer(s.r), s.c, nombre);
            assert.ok(lineas.includes(`L recibos - edición de pagado fuera de su mes: recibo ${s.r}, cargo ${s.c[0].id} del 2099-03-10, con permitirPagados`), nombre);
        }
        // El rol es el vigente, no el del token
        const s = await sembrar(['2099-03-10', 'cargado', 42]);
        try {
            await q("UPDATE users SET rol = 'user' WHERE id = ?", [USUARIOS.admin.id]);
            await q('UPDATE recibos SET propietario_id = ? WHERE id = ?', [USUARIOS.admin.id, s.r]);
            const r = await guardar(s.r, [tal(s.c[0], { comentario: 'x' })], { permitirPagados: true }, 'admin');
            assert.deepEqual([r.estado, r.cuerpo.error], [409, REGLA('cambiar') + SIGUE.usuario]);
        } finally {
            await q("UPDATE users SET rol = 'admin' WHERE id = ?", [USUARIOS.admin.id]);
        }
        assert.deepEqual(await leer(s.r), s.c);
    });

    test('en el mes en curso se rectifica todo, sin permiso', async () => {
        for (const [nombre, cambio] of CAMBIOS.filter(([, , extra]) => !extra)) {
            const s = await sembrar([mesActual + '-10', 'cargado', 42]);
            assert.equal((await guardar(s.r, [cambio(s.c[0])])).estado, 201, nombre);
            assert.notDeepEqual(await leer(s.r), s.c, nombre);
        }
    });

    test('un pagado cerrado enviado sin cambios se admite y queda igual, aunque cambie el recibo', async () => {
        for (const [nombre, importe, cambio] of [
            ['igual', 42, {}],
            ['importe número', 42, { importe: 42 }],
            ['importe texto', 42, { importe: '42.00' }],
            ['importe vacío', 42, { importe: '' }],
            ['importe null', 42, { importe: null }],
            ['sin importe guardado', null, {}],
            ['sin importe guardado, el que se veía', null, { importe: '50.00' }]
        ]) for (const [forma, sinFecha] of [['con fecha', {}], ['sin fecha', { fecha: undefined }]]) {
            const s = await sembrar(['2099-03-10', 'cargado', importe]);
            assert.equal((await guardar(s.r, [tal(s.c[0], { ...cambio, ...sinFecha })], { importe: 99 })).estado, 201, nombre + ' ' + forma);
            assert.deepEqual(await leer(s.r), s.c, nombre + ' ' + forma);
        }
        // Sin importe guardado, uno distinto del que se veía sí es un cambio
        const s = await sembrar(['2099-03-10']);
        await rechaza(s.r, [tal(s.c[0], { importe: 99 })], { importe: 99 }, 'usuario', 'el importe nuevo del recibo');
        // Omitir el comentario conserva el guardado, lo haya o no (DC-109)
        for (const [guardado, comentario] of [['', undefined], ['', null], ['', ''], ['orig', undefined], ['orig', null]]) {
            const v = await sembrar(['2099-03-10', 'cargado', 42, guardado]);
            assert.equal((await guardar(v.r, [tal(v.c[0], { comentario })])).estado, 201);
            assert.deepEqual(await leer(v.r), v.c);
        }
        const p = await sembrar(['2099-03-10', 'cargado', 42]);
        assert.equal((await guardar(p.r, [{ id: p.c[0].id }])).estado, 201);
        assert.deepEqual(await leer(p.r), p.c);
        // La fecha con hora no llega a compararse: es un 400 de campo
        const hora = await guardar(p.r, [tal(p.c[0], { fecha: '2099-03-10T00:00:00Z' })]);
        assert.equal(hora.estado, 400);
    });

    test('F-99: editar un cargo sin comentario, o con null, lo conserva; vacío lo borra', async () => {
        for (const sinFecha of [{}, { fecha: undefined }]) for (const [comentario, queda] of [[undefined, 'orig'], [null, 'orig'], ['', ''], ['nuevo', 'nuevo']]) {
            const s = await sembrar(['2099-03-10', 'pendiente']);
            assert.equal((await guardar(s.r, [VACIO, tal(s.c[0], { importe: 7, comentario, ...sinFecha })])).estado, 201);
            assert.deepEqual(await leer(s.r), [{ ...s.c[0], importe: '7.00', comentario: queda }], JSON.stringify([comentario, sinFecha]));
        }
    });

    test('no se bloquea pagar otro cargo, editar uno sin pagar, los datos del recibo, su activo ni una fecha nueva', async () => {
        const s = await sembrar(['2099-03-10', 'cargado', 42], ['2099-06-10', 'pendiente'], ['2099-09-10', 'rechazado']);
        assert.equal((await guardar(s.r, [VACIO, tal(s.c[1], { estado: 'cargado', importe: 45 }), tal(s.c[2], { comentario: 'x', estado: 'pendiente' }), { fecha: '2099-12-10', estado: 'pendiente', comentario: '', activo: 1 }], { importe: 60 })).estado, 201);
        const [a, b, c, d] = await leer(s.r);
        assert.deepEqual([a, [b.estado, b.importe], [c.estado, c.comentario], d.fecha], [s.c[0], ['cargado', '45.00'], ['pendiente', 'x'], '2099-12-10']);
        assert.equal((await guardar(s.r, [{ ...VACIO, activo: 0 }])).estado, 201);
        assert.deepEqual((await leer(s.r))[0], { ...s.c[0], activo: 0 });
        // Recién pagado, ya queda protegido
        await rechaza(s.r, [tal(b, { estado: 'pendiente' })], {}, 'usuario', 'deshacer un pago de otro mes');
    });

    test('si falla un cargo de varios no se guarda ninguno, ni los datos del recibo; el rechazo queda en el log', async () => {
        const s = await sembrar(['2099-03-10', 'pendiente'], ['2099-06-10', 'cargado', 42]);
        const cargo = [tal(s.c[0], { comentario: 'x' }), tal(s.c[1], { estado: 'pendiente' })];
        await rechaza(s.r, cargo, { concepto: 'http_f91 otro', importe: 99 }, 'usuario', 'segundo cargo');
        const { lineas } = await conCapturaDeConsola(() => guardar(s.r, cargo));
        assert.ok(lineas.some((l) => l.startsWith('ERR recibos - alta o edición: ' + REGLA('cambiar'))), lineas.join('\n'));
        // DC-91: antes del 409 van el rol, el campo, el registro, el catálogo y el año
        const cambio = (x) => [tal(s.c[1], { estado: 'pendiente', ...x })];
        const estados = [];
        for (const [c, extra, rol] of [[cambio(), {}, 'reader'], [cambio({ importe: 'abc' })], [cambio(), { id: 999999 }], [cambio(), { periodicidad: 'otra' }], [cambio({ fecha: '2098-06-10' })], [[{ ...cambio()[0], id: 999999 }]]]) estados.push((await guardar(s.r, c, extra, rol)).estado);
        assert.deepEqual(estados, [403, 400, 404, 400, 400, 400]);
    });

    test('el modo automático y «Generar fechas» no tocan un pagado, con o sin permiso', async () => {
        for (const extra of [{}, { permitirPagados: true }]) {
            const s = await sembrar(['2099-03-10', 'cargado', 42], ['2099-06-10', 'pendiente']);
            assert.equal((await guardar(s.r, [tal(s.c[0], { estado: 'pendiente', importe: 1, activo: null })], { modoFechas: 'auto', fecha_inicial: '2099-01-05', ...extra }, 'admin')).estado, 201);
            assert.deepEqual((await leer(s.r))[0], s.c[0]);
        }
        const g = await sembrar([mesActual.slice(0, 4) + '-01-10', 'cargado', 42]);
        assert.equal((await peticion('POST', `/api/recibos/${g.r}/generar-fechas`, { token: banco.tokens.usuario, cuerpo: {} })).estado, 200);
        assert.deepEqual((await leer(g.r))[0], g.c[0]);
    });

    test('borrar: el mismo mes, y el mensaje sirve para pasado y futuro y dice cómo seguir', async () => {
        const borrar = (s, rol, resto = '') => peticion('DELETE', `/api/recibos/${s.r}?fecha=${s.c[0].fecha}${resto}`, { token: banco.tokens[rol] });
        for (const fecha of ['2020-03-10', '2099-03-10']) {
            const s = await sembrar([fecha, 'cargado', 42], [fecha.slice(0, 5) + '06-10', 'pendiente']);
            for (const [rol, resto] of [['usuario', ''], ['usuario', '&permitirPagados=1'], ['admin', '']]) {
                const r = await borrar(s, rol, resto);
                assert.deepEqual([r.estado, r.cuerpo.message], [409, REGLA('borrar') + SIGUE[rol]], fecha + rol + resto);
            }
            assert.deepEqual(await leer(s.r), s.c);
            assert.equal((await borrar(s, 'admin', '&permitirPagados=1')).estado, 200);
        }
        assert.equal((await borrar(await sembrar([mesActual + '-10', 'cargado', 42]), 'usuario')).estado, 200);
    });

    test('el mes en curso es el de la zona horaria de los ajustes, al editar y al borrar', async (t) => {
        const { reiniciarCacheAjustes } = await import('../src/db/db_ajustes.mjs');
        const anterior = await q("SELECT valor FROM ajustes_sistema WHERE clave = 'zona_horaria'");
        const poner = (valor) => q("INSERT INTO ajustes_sistema (clave, valor) VALUES ('zona_horaria', ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)", [valor]);
        // Instante en que en Madrid ya es febrero y en México sigue siendo enero
        t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-01-31T23:30:00Z') });
        try {
            for (const [zona, esperado] of [['Europe/Madrid', [409, 201]], ['America/Mexico_City', [201, 409]]]) {
                await poner(zona);
                reiniciarCacheAjustes();
                const [editar, borrar] = [[], []];
                for (const fecha of ['2026-01-10', '2026-02-10']) {
                    const s = await sembrar([fecha, 'cargado', 42], ['2026-06-10', 'pendiente']);
                    editar.push((await guardar(s.r, [tal(s.c[0], { comentario: 'x' })])).estado);
                    borrar.push((await peticion('DELETE', `/api/recibos/${s.r}?fecha=${fecha}`, { token: banco.tokens.usuario })).estado);
                }
                assert.deepEqual([editar, borrar], [esperado, esperado.map((e) => (e === 201 ? 200 : e))], zona);
            }
        } finally {
            t.mock.timers.reset();
            if (anterior.length) await poner(anterior[0].valor);
            else await q("DELETE FROM ajustes_sistema WHERE clave = 'zona_horaria'");
            reiniciarCacheAjustes();
        }
    });

    test('si alguien paga mientras otro guarda, el pago no se pierde', async () => {
        const mysql = (await import('mysql2/promise')).default;
        const manual = (cambios) => (s) => guardar(s.r, [tal(s.c[0], cambios)]);
        const auto = (s) => guardar(s.r, [], { modoFechas: 'auto', fecha_inicial: '2099-01-05' });
        // `recibo`: paga otra edición, que bloquea antes el recibo. `cargo`: algo que solo bloquea la fila del cargo
        for (const bloqueo of ['recibo', 'cargo']) for (const [nombre, editar, estado] of [
            ['formulario antiguo', manual({ comentario: 'x' }), 409],
            ['solo el comentario', (s) => guardar(s.r, [{ id: s.c[0].id, comentario: 'x' }]), 409],
            ['automático', auto, 201]
        ]) {
            const s = await sembrar(['2099-03-10', 'pendiente'], ['2099-06-10', 'pendiente']);
            const c2 = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE });
            const etiqueta = bloqueo + ', ' + nombre;
            try {
                await c2.beginTransaction();
                const pagar = () => c2.query("UPDATE fechas_cargo SET estado = 'cargado', importe = 42 WHERE id = ?", [s.c[0].id]);
                if (bloqueo === 'recibo') await c2.query('SELECT id FROM recibos WHERE id = ? FOR UPDATE', [s.r]);
                else await pagar();
                const promesa = editar(s);
                let esperando = false;
                for (let intento = 0; intento < 200 && !esperando; intento++) {
                    const [[{ n }]] = await c2.query("SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST WHERE DB = DATABASE() AND ID <> CONNECTION_ID() AND COMMAND = 'Execute' AND TIME_MS > 100 AND INFO LIKE ?", [bloqueo === 'recibo' ? '%recibos%' : '%fechas_cargo%']);
                    esperando = Number(n) > 0;
                    if (!esperando) await new Promise((resolver) => setTimeout(resolver, 50));
                }
                if (bloqueo === 'recibo') await pagar();
                await c2.commit();
                const r = await promesa;
                assert.ok(esperando, etiqueta + ': el guardado debía esperar al pago');
                assert.equal(r.estado, estado, etiqueta + JSON.stringify(r));
                assert.deepEqual((await leer(s.r))[0], { ...s.c[0], ...PAGADO }, etiqueta);
            } finally {
                await c2.rollback().catch(() => {});
                await c2.end().catch(() => {});
            }
        }
    });
});

// F-89 (#376), DC-101. Medido antes del cambio (2026-12-27): no había forma de quitar lo no pagado y conservar lo pagado; el
// borrado entero respondía 409, y perdía un pago simultáneo que solo bloqueara la fila del cargo.
describe('F-89: limpiar los cargos sin pagar de un recibo inactivo', () => {
    const CAMBIADO = 'El recibo ha cambiado. Revisa los cargos y vuelve a intentarlo.';
    const ACTIVOS = 'El recibo tiene cargos activos. Desactívalo entero antes de limpiarlo.';
    const NADA = 'El recibo no tiene cargos sin pagar: no hay nada que limpiar.';
    const POSTERIOR = 'No se puede borrar un recibo que tiene recibos de años posteriores.';
    const P = ['2020-03-10', 'cargado'];
    const P2 = ['2020-06-10', 'cargado'];
    const N = ['2020-09-10', 'pendiente'];
    const R = ['2020-12-10', 'rechazado'];
    let cat;
    let cta;
    let anio;
    const q = async (sql, p) => (await banco.db.query(sql, p))[0];
    const foto = async () => JSON.stringify([await q('SELECT * FROM recibos ORDER BY id'), await q('SELECT * FROM fechas_cargo ORDER BY id')]);
    /** Todos los pagados de la base: ninguna limpieza, bien o mal hecha, puede quitar uno. */
    const pagados = async () => JSON.stringify(await q("SELECT * FROM fechas_cargo WHERE estado = 'cargado' ORDER BY id"));
    const leer = (r) => q("SELECT id, estado, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha FROM fechas_cargo WHERE recibo_id = ? ORDER BY id", [r]);
    const leerRecibo = async (r) => (await q('SELECT replicar, modificado_por FROM recibos WHERE id = ?', [r]))[0] ?? null;
    /** Recibo del `user` del banco, inactivo si no se dice otra cosa, con cargos `[fecha, estado]`. */
    const sembrar = async (cargos, { propietario = USUARIOS.usuario.id, privado = 0, origen = null, replicar = 1, activo = 0 } = {}) => {
        const r = (await q("INSERT INTO recibos (concepto, periodicidad, importe, categoria_id, cuenta_id, propietario_id, es_privado, fecha_inicial, recibo_origen_id, replicar, activo) VALUES ('http_f89', 'trimestral', 50, ?, ?, ?, ?, ?, ?, ?, ?)", [cat, cta, propietario, privado, cargos[0][0], origen, replicar, activo])).insertId;
        for (const [fecha, estado] of cargos) await q("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario, importe) VALUES (?, ?, ?, 'orig', ?)", [r, fecha, estado, estado === 'cargado' ? 42 : null]);
        return { r, c: await leer(r) };
    };
    const limpiar = (r, cargos, { rol = 'usuario', extra = {}, url = '' } = {}) => peticion('POST', `/api/recibos/${r}/limpiar-sin-pagar${url}`, { token: banco.tokens[rol], cuerpo: { cargos, ...extra } });
    const rechaza = async (r, cargos, esperado, opciones, etiqueta = '') => {
        const antes = await foto();
        const res = await limpiar(r, cargos, opciones);
        assert.deepEqual([res.estado, res.cuerpo?.error], esperado, etiqueta);
        assert.equal(await foto(), antes, etiqueta + ': nada escrito');
    };
    const conexion = async () => (await import('mysql2/promise')).default.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE });

    before(async () => {
        anio = (await (await import('../src/db/db_ajustes.mjs')).hoyEnZona()).getFullYear();
        cat = (await q("INSERT INTO categorias (nombre, propietario_id) VALUES ('http_f89_cat', 1)")).insertId;
        cta = (await q("INSERT INTO cuentas (nombre, tipo, propietario_id) VALUES ('http_f89_cta', 'corriente', 1)")).insertId;
    });

    after(async () => {
        await q('DELETE FROM fechas_cargo WHERE recibo_id IN (SELECT id FROM recibos WHERE categoria_id = ?)', [cat]);
        await q('UPDATE recibos SET recibo_origen_id = NULL WHERE categoria_id = ?', [cat]);
        await q('DELETE FROM recibos WHERE categoria_id = ?', [cat]);
        await q('DELETE FROM categorias WHERE id = ?', [cat]);
        await q('DELETE FROM cuentas WHERE id = ?', [cta]);
    });

    test('borra lo no pagado, conserva los pagados intactos y deja de replicarse, también con recibo posterior', async () => {
        for (const rol of ['usuario', 'admin']) for (const posterior of [false, true]) {
            const s = await sembrar([P, N, P2, R]);
            const hijo = posterior ? await sembrar([['2021-03-10', 'pendiente']], { origen: s.r }) : null;
            const antes = await pagados();
            const { resultado, lineas } = await conCapturaDeConsola(() => limpiar(s.r, s.c.toReversed(), { rol }));
            const { message, ...datos } = resultado.cuerpo;
            assert.deepEqual([resultado.estado, datos], [200, { borrados: 2, conservados: 2, fechasConservadas: ['2020-03-10', '2020-06-10'], reciboEliminado: false }]);
            assert.equal(message, 'Cargos sin pagar eliminados correctamente');
            assert.equal(await pagados(), antes);
            assert.deepEqual(await leer(s.r), [s.c[0], s.c[2]]);
            assert.deepEqual(await leerRecibo(s.r), { replicar: 0, modificado_por: USUARIOS[rol].id });
            if (hijo) assert.deepEqual([await leer(hijo.r), (await leerRecibo(hijo.r)).replicar], [hijo.c, 1]);
            assert.ok(lineas.includes(`L recibos - limpieza: recibo ${s.r}, borrados [${s.c[1].id} 2020-09-10 pendiente, ${s.c[3].id} 2020-12-10 rechazado], conservados 2, recibo eliminado no`), lineas.join('\n'));
        }
    });

    test('sin pagados borra el recibo y su origen deja de replicarse; con uno posterior, 409', async () => {
        const origen = await sembrar([P]);
        const s = await sembrar([N, R], { origen: origen.r });
        const r = await limpiar(s.r, s.c);
        assert.deepEqual([r.estado, r.cuerpo], [200, { message: 'Recibo eliminado correctamente', borrados: 2, conservados: 0, fechasConservadas: [], reciboEliminado: true }]);
        assert.deepEqual([await leer(s.r), await leerRecibo(s.r)], [[], null]);
        assert.deepEqual([await leer(origen.r), (await leerRecibo(origen.r)).replicar], [origen.c, 0]);

        const con = await sembrar([N]);
        await sembrar([['2021-03-10', 'pendiente']], { origen: con.r });
        await rechaza(con.r, con.c, [409, POSTERIOR]);
    });

    test('rechaza un recibo activo y uno sin nada que limpiar', async () => {
        for (const cargos of [[P, N], [N, R]]) {
            const s = await sembrar(cargos, { activo: 1 });
            for (const rol of ['usuario', 'admin']) await rechaza(s.r, s.c, [409, ACTIVOS], { rol });
        }
        const s = await sembrar([P, P2]);
        await rechaza(s.r, s.c, [409, NADA]);
    });

    test('solo limpia lo que anunció el aviso, y ninguna combinación quita un pagado', async () => {
        const s = await sembrar([P, N, R]);
        const ajeno = await sembrar([P, N]);
        const [p, n, r] = s.c;
        const casos = [
            ['falta un pagado', [n, r]],
            ['falta uno sin pagar', [p, n]],
            ['solo el pagado', [p]],
            ['uno de otro recibo de más', [p, n, r, ajeno.c[1]]],
            ['uno de otro recibo en su lugar', [p, n, ajeno.c[1]]],
            ['uno igual, pero de otro recibo', [p, ajeno.c[1], r]],
            ['el pagado de otro recibo', [ajeno.c[0], n, r]],
            ['los del otro recibo', ajeno.c],
            ['un id inexistente', [p, n, r, { ...n, id: 999999 }]],
            ['el pagado como pendiente', [{ ...p, estado: 'pendiente' }, n, r]],
            ['un pendiente como pagado', [p, { ...n, estado: 'cargado' }, r]],
            ['un rechazado como pendiente', [p, n, { ...r, estado: 'pendiente' }]],
            ['otra fecha', [p, { ...n, fecha: '2020-09-11' }, r]],
            ['otra fecha en el pagado', [{ ...p, fecha: '2020-03-11' }, n, r]]
        ];
        const permiso = { extra: { permitirPagados: true }, url: '?permitirPagados=1' };
        for (const [nombre, cargos] of casos) for (const opciones of [{}, { rol: 'admin', ...permiso }]) await rechaza(s.r, cargos, [409, CAMBIADO], opciones, nombre);
        // El permiso de DC-21 no sirve aquí: tampoco un administrador pierde un pagado
        const antes = await pagados();
        assert.equal((await limpiar(s.r, s.c, { rol: 'admin', ...permiso })).cuerpo.conservados, 1);
        assert.equal(await pagados(), antes);
        assert.deepEqual(await leer(ajeno.r), ajeno.c);
    });

    test('orden de peticiones: repetir, pagar, borrar los pagados, añadir o reactivar entre medias', async () => {
        const dos = await sembrar([P, N]);
        assert.equal((await limpiar(dos.r, dos.c)).estado, 200);
        await rechaza(dos.r, dos.c, [409, CAMBIADO]);
        await rechaza(dos.r, await leer(dos.r), [409, NADA]);

        const entero = await sembrar([N]);
        assert.equal((await limpiar(entero.r, entero.c)).estado, 200);
        await rechaza(entero.r, entero.c, [404, 'No se ha encontrado el registro.']);

        for (const [sql, error] of [
            ["UPDATE fechas_cargo SET estado = 'cargado', importe = 1 WHERE id = ?", CAMBIADO],
            ["UPDATE fechas_cargo SET estado = 'rechazado' WHERE id = ?", CAMBIADO],
            ['DELETE FROM fechas_cargo WHERE id = ?', CAMBIADO],
            ["INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario) SELECT recibo_id, '2020-10-10', 'pendiente', '' FROM fechas_cargo WHERE id = ?", CAMBIADO],
            ['UPDATE recibos SET activo = 1 WHERE id = (SELECT recibo_id FROM fechas_cargo WHERE id = ?)', ACTIVOS]
        ]) {
            const s = await sembrar([P, N, R]);
            await q(sql, [s.c[1].id]);
            await rechaza(s.r, s.c, [409, error], {}, sql);
        }
        // Si desaparecen los pagados, el aviso prometía conservarlos: no se borra el recibo entero
        const s = await sembrar([P, N]);
        await q('DELETE FROM fechas_cargo WHERE id = ?', [s.c[0].id]);
        await rechaza(s.r, s.c, [409, CAMBIADO]);
    });

    test('orden y formato de los errores: rol, 400 de campo, 404 y 403 del registro; cada rechazo queda en el log', async () => {
        const s = await sembrar([P, N], { propietario: USUARIOS.victima.id, privado: 1 });
        const ID = 'El parámetro id debe ser un número entero positivo';
        const LISTA = 'El campo cargos debe ser una lista no vacía.';
        for (const rol of ['limited', 'reader']) assert.equal((await limpiar(s.r, 'x', { rol })).estado, 403, rol);
        assert.equal((await peticion('POST', `/api/recibos/${s.r}/limpiar-sin-pagar`, { cuerpo: { cargos: s.c } })).estado, 401);
        for (const id of ['12x', '0', '-1', '1.0']) await rechaza(id, s.c, [400, ID]);
        for (const cargos of [undefined, null, [], {}, 'x', 5]) await rechaza(999999, cargos, [400, LISTA], {}, String(cargos));
        const [p, n] = s.c;
        for (const [cargos, error] of [
            [[null], 'Cada elemento de cargos debe ser un objeto.'],
            [[[1]], 'Cada elemento de cargos debe ser un objeto.'],
            [[{ ...p, id: 'x' }], 'El parámetro cargos.id debe ser un número entero positivo'],
            [[{ ...p, id: undefined }], 'El parámetro cargos.id debe ser un número entero positivo'],
            [[p, n, { ...p, id: String(p.id) }], 'El campo cargos no puede repetir un cargo.'],
            [[{ ...p, estado: 'CARGADO' }], 'El estado del cargo debe ser uno de los siguientes: pendiente, cargado, rechazado.'],
            [[{ ...p, estado: undefined }], 'El estado del cargo debe ser uno de los siguientes: pendiente, cargado, rechazado.'],
            [[{ ...p, fecha: '2020-02-31' }], 'La fecha del cargo debe ser una fecha válida con el formato AAAA-MM-DD.'],
            [[{ ...p, fecha: undefined }], 'La fecha del cargo debe ser una fecha válida con el formato AAAA-MM-DD.']
        ]) await rechaza(999999, cargos, [400, error], {}, JSON.stringify(cargos));
        await rechaza(999999, s.c, [404, 'No se ha encontrado el registro.']);
        await rechaza(s.r, s.c, [403, 'No tienes permisos para borrar este registro.']);

        const { lineas } = await conCapturaDeConsola(() => limpiar(s.r, [p], { rol: 'victima' }));
        assert.ok(lineas.includes('L recibos - limpieza rechazada: ' + CAMBIADO), lineas.join('\n'));
        // El propietario del privado sí; y el rol es el vigente, no el del token
        await q("UPDATE users SET rol = 'reader' WHERE id = ?", [USUARIOS.victima.id]);
        try {
            assert.equal((await limpiar(s.r, s.c, { rol: 'victima' })).estado, 403);
        } finally {
            await q("UPDATE users SET rol = 'user' WHERE id = ?", [USUARIOS.victima.id]);
        }
        assert.equal((await limpiar(s.r, s.c, { rol: 'victima' })).estado, 200);
        const [{ t }] = await q("SELECT COLUMN_TYPE AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'fechas_cargo' AND COLUMN_NAME = 'estado'");
        const { ESTADOS_CARGO } = await import('../src/utils/validacionRecibos.mjs');
        assert.deepEqual(t.match(/\w+(?=')/g).sort(), [...ESTADOS_CARGO].sort(), 'los estados son los del esquema');
    });

    test('si alguien paga mientras otro limpia o borra, el pago no se pierde', async () => {
        const borrar = (s) => peticion('DELETE', '/api/recibos/' + s.r, { token: banco.tokens.usuario });
        const porFecha = (s) => peticion('DELETE', `/api/recibos/${s.r}?fecha=${N[0]}`, { token: banco.tokens.usuario });
        // `recibo`: paga otra edición, que bloquea antes el recibo. `cargo`: algo que solo bloquea la fila del cargo
        for (const bloqueo of ['recibo', 'cargo']) for (const [nombre, cargos, pedir] of [
            ['limpiar con pagados', [N, P], (s) => limpiar(s.r, s.c)],
            ['limpiar sin pagados', [N, R], (s) => limpiar(s.r, s.c)],
            ['borrar entero', [N, R], borrar],
            ['borrar por fecha', [N, R], porFecha]
        ]) {
            const s = await sembrar(cargos);
            const etiqueta = bloqueo + ', ' + nombre;
            const c2 = await conexion();
            try {
                await c2.beginTransaction();
                const pagar = () => c2.query("UPDATE fechas_cargo SET estado = 'cargado', importe = 42 WHERE id = ?", [s.c[0].id]);
                if (bloqueo === 'recibo') await c2.query('SELECT id FROM recibos WHERE id = ? FOR UPDATE', [s.r]);
                else await pagar();
                const promesa = pedir(s);
                let esperando = false;
                for (let i = 0; i < 200 && !esperando; i++) {
                    const [[{ n }]] = await c2.query("SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST WHERE DB = DATABASE() AND ID <> CONNECTION_ID() AND COMMAND = 'Execute' AND TIME_MS > 100 AND INFO LIKE ?", [bloqueo === 'recibo' ? '%recibos%' : '%fechas_cargo%']);
                    esperando = Number(n) > 0;
                    if (!esperando) await new Promise((resolver) => setTimeout(resolver, 50));
                }
                if (bloqueo === 'recibo') await pagar();
                await c2.commit();
                const r = await promesa;
                assert.ok(esperando, etiqueta + ': debía esperar al pago');
                assert.equal(r.estado, 409, etiqueta + JSON.stringify(r));
                assert.deepEqual(await leer(s.r), [{ ...s.c[0], estado: 'cargado' }, s.c[1]], etiqueta);
            } finally {
                await c2.rollback().catch(() => {});
                await c2.end().catch(() => {});
            }
        }
    });

    test('entre comprobar y borrar nadie puede pagar: el borrado bloquea también los cargos sin pagar', async () => {
        const { getConnection } = await import('../src/db/db_connection.mjs');
        const prueba = await getConnection();
        const proto = Object.getPrototypeOf(prueba);
        prueba.release();
        const original = proto.execute;
        for (const [nombre, pedir] of [['limpiar', (s) => limpiar(s.r, s.c)], ['borrar', (s) => peticion('DELETE', '/api/recibos/' + s.r, { token: banco.tokens.usuario })]]) {
            const s = await sembrar([N, R]);
            const c2 = await conexion();
            let pago;
            // Justo antes del DELETE de los cargos, otra conexión intenta pagar uno sin pasar por el recibo
            proto.execute = async function (sql, p) {
                if (/^DELETE FROM fechas_cargo/.test(sql) && !pago) {
                    await c2.query('SET SESSION innodb_lock_wait_timeout = 1');
                    pago = await c2.query("UPDATE fechas_cargo SET estado = 'cargado' WHERE id = ?", [s.c[0].id]).then(() => 'pagado', (e) => e.code);
                }
                return original.call(this, sql, p);
            };
            try {
                assert.equal((await pedir(s)).estado, 200, nombre);
                assert.equal(pago, 'ER_LOCK_WAIT_TIMEOUT', nombre + ': el pago debía esperar');
            } finally {
                proto.execute = original;
                await c2.end();
            }
        }
    });

    test('borrar entero con pagados dice cómo seguir, según el rol y lo que tenga', async () => {
        const INICIO = 'No se puede borrar un recibo con cargos pagados.';
        const LIMPIA = ' Para quitar solo lo que quedó sin pagar, desactívalo y usa «Limpiar cargos sin pagar» en «Inactivos».';
        const FIN = { admin: ' Para borrarlo entero, activa «Permitir editar/borrar recibos pagados» en Ajustes › Administrar recibos.', usuario: ' Para borrarlo entero, pide a un administrador que lo haga.' };
        for (const [cargos, medio] of [[[P, N], LIMPIA], [[P], '']]) for (const rol of ['admin', 'usuario']) {
            const s = await sembrar(cargos);
            const r = await peticion('DELETE', '/api/recibos/' + s.r, { token: banco.tokens[rol] });
            assert.deepEqual([r.estado, r.cuerpo.message], [409, INICIO + medio + FIN[rol]]);
            assert.deepEqual(await leer(s.r), s.c);
        }
    });

    test('el listado da en cada fila el activo del recibo, y el filtro lo usa', async () => {
        for (const activo of [0, 1]) {
            const s = await sembrar([P, N], { activo });
            const filas = (await peticion('GET', '/api/recibos?activo=' + activo, { token: banco.tokens.usuario })).cuerpo.filter((x) => x.id === s.r);
            assert.ok(filas.length === 2 && filas.every((x) => x.recibo_activo === activo && x.activo === activo), JSON.stringify(filas));
        }
    });

    const generarFechas = (r, rol = 'usuario') => peticion('POST', `/api/recibos/${r}/generar-fechas`, { token: banco.tokens[rol], cuerpo: {} });

    test('generar-fechas: con el recibo inactivo, 409 sin escribir; activo, se añaden (F-93, DC-102)', async () => {
        const INACTIVO = 'El recibo está inactivo. Reactívalo para añadir fechas.';
        const [MAR, JUN, SEP, DIC] = ['03', '06', '09', '12'].map((mes) => `${anio}-${mes}-10`);
        for (const [nombre, cargos, error] of [
            ['inactivo con un pagado', [[MAR, 'cargado']], INACTIVO],
            ['inactivo sin pagar', [[MAR, 'pendiente']], INACTIVO],
            ['inactivo sin fechas que añadir', [MAR, JUN, SEP, DIC].map((f) => [f, 'pendiente']), INACTIVO],
            ['inactivo de un año cerrado', [[`${anio - 1}-03-10`, 'cargado']], 'El ejercicio de este recibo está cerrado.'],
            ['activo', [[MAR, 'cargado']], null],
            ['activo con dos cargos', [[MAR, 'cargado'], [JUN, 'pendiente']], null]
        ]) {
            const s = await sembrar(cargos, { activo: nombre.startsWith('activo') ? 1 : 0 });
            const antes = await foto();
            const { resultado: r, lineas } = await conCapturaDeConsola(() => generarFechas(s.r));
            assert.deepEqual([r.estado, r.cuerpo.error ?? null], [error ? 409 : 200, error], nombre);
            if (error) {
                assert.equal(await foto(), antes, nombre + ': nada escrito');
                assert.ok(lineas.some((l) => l.startsWith('L recibos - generar-fechas rechazada: ')), nombre);
            } else {
                const filas = await q("SELECT DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha FROM fechas_cargo WHERE recibo_id = ? ORDER BY fecha", [s.r]);
                assert.deepEqual(filas.map((c) => c.fecha), [MAR, JUN, SEP, DIC], nombre);
                assert.ok(lineas.includes(`L recibos - generar-fechas: recibo ${s.r}, ${4 - cargos.length} fecha(s) añadidas`), nombre + lineas.join('\n'));
            }
        }
    });

    test('generar-fechas espera a quien activa o desactiva el recibo y decide con lo confirmado (F-93)', async () => {
        for (const [antes, despues, estado, cargos] of [[0, 1, 200, 4], [1, 0, 409, 1]]) {
            const s = await sembrar([[`${anio}-03-10`, 'cargado']], { activo: antes });
            const c2 = await conexion();
            try {
                await c2.beginTransaction();
                await c2.query('SELECT id FROM recibos WHERE id = ? FOR UPDATE', [s.r]);
                const promesa = generarFechas(s.r);
                let esperando = false;
                for (let i = 0; i < 200 && !esperando; i++) {
                    const [[{ n }]] = await c2.query("SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST WHERE DB = DATABASE() AND ID <> CONNECTION_ID() AND COMMAND = 'Execute' AND TIME_MS > 100 AND INFO LIKE 'SELECT periodicidad%'");
                    esperando = Number(n) > 0;
                    if (!esperando) await new Promise((resolver) => setTimeout(resolver, 50));
                }
                await c2.query('UPDATE recibos SET activo = ? WHERE id = ?', [despues, s.r]);
                await c2.commit();
                assert.deepEqual([esperando, (await promesa).estado, (await leer(s.r)).length], [true, estado, cargos], `de ${antes} a ${despues}`);
            } finally {
                await c2.rollback().catch(() => {});
                await c2.end();
            }
        }
    });

    test('generar-fechas: un id mal formado da 400 y no actúa sobre el recibo que empieza por ese número (F-94)', async () => {
        const s = await sembrar([[`${anio}-03-10`, 'cargado']], { activo: 1 });
        const antes = await foto();
        for (const id of [s.r + 'abc', '0' + s.r, s.r + '.0', 'abc', '0', '-1', '1.5', '%20', '9'.repeat(30)]) {
            const r = await generarFechas(id);
            assert.deepEqual([r.estado, r.cuerpo.error], [400, 'El parámetro id debe ser un número entero positivo'], id);
        }
        assert.equal((await generarFechas('abc', 'reader')).estado, 403, 'el rol va antes');
        assert.equal((await generarFechas(99999999)).estado, 404);
        assert.equal(await foto(), antes);
        assert.equal((await generarFechas(s.r)).estado, 200);
    });

    test('reactivar con el interruptor un recibo inactivo decide si se copia: sí en su año o después, no si es anterior (DC-102, U-44)', async () => {
        const VACIO = { id: null, fecha: null, activo: null };
        const ACTIVAR = { ...VACIO, activo: 1 };
        const guardar = (r, cargo, extra) => peticion('POST', '/api/recibos', { token: banco.tokens.admin, cuerpo: { id: r, concepto: 'http_f89', periodicidad: 'trimestral', importe: 50, categoria: 'http_f89_cat', cuenta_id: cta, modoFechas: 'manual', cargo, ...extra } });
        const DOS = (a) => [[a + '-03-10', 'cargado'], [a + '-06-10', 'pendiente']];
        const tal = (c, x) => ({ id: c.id, fecha: c.fecha, estado: c.estado, comentario: 'orig', ...x });
        const AUTO = (a) => ({ modoFechas: 'auto', fecha_inicial: a + '-03-10' });
        const activo = async (r) => (await q('SELECT activo FROM recibos WHERE id = ?', [r]))[0].activo;

        // [nombre, activo, replicar, cargo que se envía, replicar después, `replica` de la respuesta, activo después, resto del cuerpo]
        const casos = (a) => [
            ['reactivar', 0, 0, () => [ACTIVAR], a >= anio ? 1 : 0, a >= anio, 1],
            ['reactivar con true', 0, 0, () => [{ ...VACIO, activo: true, fecha: '1970-01-01' }], a >= anio ? 1 : 0, a >= anio, 1],
            ['reactivar desde un cargo', 0, 0, (c) => [tal(c[1], { activo: 1 })], a >= anio ? 1 : 0, a >= anio, 1],
            ...(a >= anio ? [['reactivar en automático', 0, 0, () => [{ activo: 1 }], 1, true, 1, AUTO(a)]] : []), // DC-119
            ['reactivar uno que aún se replicaba (F-90)', 0, 1, () => [ACTIVAR], a >= anio ? 1 : 0, a >= anio, 1],
            // U-44: sin tocar el interruptor no hay reactivación
            ['editar sin tocarlo', 0, 0, () => [VACIO], 0, undefined, 0],
            ['editar un cargo sin tocarlo', 0, 0, (c) => [VACIO, tal(c[1], { activo: 0, comentario: 'x' })], 0, undefined, 0],
            ['editar un cargo sin activo', 0, 0, (c) => [tal(c[1], { comentario: 'x' })], 0, undefined, 0],
            ...(a >= anio
                ? [
                      ['editar en automático', 0, 0, () => [{ activo: null }], 0, undefined, 0, AUTO(a)],
                      ['añadir una fecha activa sin tocarlo', 0, 0, () => [VACIO, { fecha: a + '-09-10', estado: 'pendiente', comentario: '', activo: 1 }], 0, undefined, 0]
                  ]
                : []),
            ['desactivar otra vez', 0, 0, () => [{ ...VACIO, activo: 0 }], 0, undefined, 0],
            ['activar un cargo que no va el primero (F-97)', 0, 1, (c) => [VACIO, tal(c[1], { activo: 1 })], 1, undefined, 0],
            ['ya estaba activo', 1, 0, () => [ACTIVAR], 0, undefined, 1],
            ['desactivar', 1, 1, () => [{ ...VACIO, activo: 0 }], 1, undefined, 0]
        ];
        for (const a of [anio - 1, anio, anio + 1]) for (const [nombre, previo, replicar, cargo, despues, replica, act, extra] of casos(a)) {
            const s = await sembrar(DOS(a), { replicar, activo: previo });
            const { resultado: r, lineas } = await conCapturaDeConsola(() => guardar(s.r, cargo(s.c), extra));
            assert.equal(r.estado, 201, JSON.stringify(r));
            assert.deepEqual([(await leerRecibo(s.r)).replicar, r.cuerpo.replica, await activo(s.r)], [despues, replica, act], a + ' ' + nombre);
            assert.equal(lineas.some((l) => l.startsWith(`L recibos - reactivación: recibo ${s.r} de ${a}, `)), replica !== undefined, a + ' ' + nombre);
        }
        // Con un recibo posterior no cambia nada ni se avisa: la serie sigue por el otro (DC-102)
        for (const a of [anio - 1, anio]) for (const replicar of [0, 1]) {
            const s = await sembrar(DOS(a), { replicar });
            await sembrar([[`${a + 1}-03-10`, 'pendiente']], { origen: s.r });
            const { resultado: r, lineas } = await conCapturaDeConsola(() => guardar(s.r, [ACTIVAR]));
            assert.deepEqual([r.estado, r.cuerpo.replica, (await leerRecibo(s.r)).replicar, await activo(s.r)], [201, undefined, replicar, 1], `${a} con posterior, replicar ${replicar}`);
            assert.equal(lineas.some((l) => l.includes('recibos - reactivación')), false);
        }
        // Si el guardado falla, tampoco cambia
        const s = await sembrar(DOS(anio), { replicar: 0 });
        const antes = await foto();
        assert.equal((await guardar(s.r, [ACTIVAR, { id: 999999, estado: 'pendiente' }])).estado, 400);
        assert.equal(await foto(), antes);
    });

    test('la generación anual: limpiado no se copia; reactivado en su año, sí, aunque replicar fuera 0 por borrar el siguiente', async () => {
        const generar = async (r) => {
            await q('UPDATE recibos SET replicar = 0 WHERE id <> ?', [r]);
            await q('CALL generar_recibos_anio(0, 1, ?)', [anio + '-12-15 12:00:00']);
            return (await q('SELECT id, YEAR(fecha_inicial) AS anio FROM recibos WHERE recibo_origen_id = ? ORDER BY id', [r])).map((x) => x.anio);
        };
        const reactivar = (r) => peticion('POST', '/api/recibos', { token: banco.tokens.admin, cuerpo: { id: r, concepto: 'http_f89', periodicidad: 'trimestral', importe: 50, categoria: 'http_f89_cat', cuenta_id: cta, modoFechas: 'manual', cargo: [{ id: null, fecha: null, activo: 1 }] } });
        const s = await sembrar([[anio + '-03-10', 'cargado'], [anio + '-06-10', 'pendiente']]);
        assert.equal((await limpiar(s.r, s.c)).estado, 200);
        assert.deepEqual(await generar(s.r), []);
        assert.equal((await reactivar(s.r)).cuerpo.replica, true);
        assert.deepEqual(await generar(s.r), [anio + 1]);

        const [hijo] = await q('SELECT id FROM recibos WHERE recibo_origen_id = ?', [s.r]);
        assert.equal((await peticion('DELETE', '/api/recibos/' + hijo.id, { token: banco.tokens.admin })).estado, 200);
        assert.deepEqual(await generar(s.r), [], 'borrar el siguiente lo deja sin replicar (DC-18)');
        await q('UPDATE recibos SET activo = 0 WHERE id = ?', [s.r]);
        assert.equal((await reactivar(s.r)).cuerpo.replica, true);
        assert.deepEqual(await generar(s.r), [anio + 1]);
    });

    describe('F-96: añadir un cargo no cambia el activo del recibo (DC-104, DC-118)', () => {
        const VACIO = { id: null, fecha: null, activo: null }; // Lo que la pantalla pone delante si no se toca el interruptor (U-44)
        const nuevo = (a, extra) => ({ fecha: a + '-09-10', estado: 'pendiente', comentario: '', ...extra });
        const guardado = (c, extra) => ({ id: c.id, fecha: c.fecha, estado: c.estado, comentario: 'orig', ...extra });
        const guardar = (r, cargo) => peticion('POST', '/api/recibos', { token: banco.tokens.usuario, cuerpo: { id: r, concepto: 'http_f89', periodicidad: 'trimestral', importe: 50, categoria: 'http_f89_cat', cuenta_id: cta, modoFechas: 'manual', cargo } });
        const dos = (a) => [[a + '-03-10', 'cargado'], [a + '-06-10', 'pendiente']];
        /** `activo` del recibo y número de cargos. */
        const como = async (r) => Object.values((await q('SELECT activo, (SELECT COUNT(*) FROM fechas_cargo WHERE recibo_id = r.id) AS cargos FROM recibos r WHERE id = ?', [r]))[0]).join(' con ');

        test('lleve el activo que lleve, si no va el primero', async () => {
            for (const activo of [0, 1]) for (const a of [anio, anio + 1]) {
                for (const [envia, estado = 'pendiente'] of [[{}], [{}, 'cargado'], [{}, 'rechazado'], [{ activo: null }], [{ activo: 0 }], [{ activo: false }], [{ activo: 1 }], [{ activo: true }, 'cargado']]) {
                    const s = await sembrar(dos(a), { activo });
                    const r = await guardar(s.r, [VACIO, nuevo(a, { estado, ...envia })]);
                    assert.deepEqual([r.estado, r.cuerpo.replica, await como(s.r), (await leerRecibo(s.r)).replicar], [201, undefined, activo + ' con 3', 1], [activo, a, JSON.stringify(envia), estado].join(' '));
                }
            }
        });

        test('con otras ediciones a la vez solo cuenta el primer elemento (U-37, U-44)', async () => {
            for (const [nombre, activo, cargo, esperado, replica] of [
                ['va solo, sin el vacío delante', 0, () => [nuevo(anio)], 0],
                ['reactivar con el interruptor y añadir', 0, () => [{ ...VACIO, activo: 1 }, nuevo(anio)], 1, true],
                ['activar uno guardado que no va el primero', 0, (c) => [VACIO, guardado(c[1], { activo: 1 }), nuevo(anio)], 0],
                ['desactivar uno a uno', 1, (c) => [VACIO, ...c.map((x) => guardado(x, { activo: 0 })), nuevo(anio)], 1],
                ['U-37: otra periodicidad con el interruptor inactivo', 0, (c) => [VACIO, ...c.map((x) => guardado(x, { activo: 0 })), nuevo(anio, { activo: 0 })], 0],
                ['U-44: todos sin activo', 0, (c) => [VACIO, ...c.map((x) => guardado(x)), nuevo(anio)], 0]
            ]) {
                const s = await sembrar(dos(anio), { activo });
                const r = await guardar(s.r, cargo(s.c));
                assert.deepEqual([r.estado, r.cuerpo.replica, await como(s.r)], [201, replica, esperado + ' con 3'], nombre);
            }
        });

        test('uno antiguo no admite cargos nuevos ni se copia, y reactivarlo aplica DC-102', async () => {
            const a = anio - 2;
            const copias = async (r) => {
                await q('UPDATE recibos SET replicar = 0 WHERE id <> ?', [r]);
                await q('CALL generar_recibos_anio(0, 1, ?)', [anio + '-12-15 12:00:00']);
                return (await q('SELECT YEAR(fecha_inicial) AS anio FROM recibos WHERE recibo_origen_id = ?', [r])).map((x) => x.anio);
            };
            for (const reactivar of [false, true]) {
                const s = await sembrar(dos(a));
                assert.equal((await guardar(s.r, [VACIO, nuevo(a)])).estado, 409);
                if (reactivar) assert.equal((await guardar(s.r, [{ ...VACIO, activo: 1 }])).cuerpo.replica, false);
                assert.deepEqual([await como(s.r), (await leerRecibo(s.r)).replicar, await copias(s.r)], reactivar ? ['1 con 2', 0, []] : ['0 con 2', 1, []], 'reactivar: ' + reactivar);
            }
        });
    });
});

// F-97 (#397), DC-118. Medido antes del cambio (2026-12-30): guardar un formulario abierto antes de que otro desactivara el
// recibo lo reactivaba entero, o a medias desde el diálogo de una fecha, y uno de 2024 se copiaba con cargos atrasados.
// Siembran por la API; uno de un año cerrado se crea en el actual y se pasa al suyo en la base (DC-119).
describe('F-97: «activo» es del recibo, no de cada cargo', () => {
    const VACIO = { id: null, fecha: null, activo: null }; // Lo que la pantalla pone delante si no se toca el interruptor (U-44)
    const q = async (sql, p) => (await banco.db.query(sql, p))[0];
    let cta;
    let anio;
    let n = 0;
    const guardar = (concepto, extra, rol = 'usuario') => peticion('POST', '/api/recibos', { token: banco.tokens[rol], cuerpo: { concepto, periodicidad: 'trimestral', importe: 50, categoria: 'http_f97_cat', cuenta_id: cta, modoFechas: 'manual', ...extra } });
    const filas = async (r, filtro = '') => (await peticion('GET', '/api/recibos' + filtro, { token: banco.tokens.admin })).cuerpo.filter((f) => f.id === r);
    /** Crea un recibo con un cargo por cada `activo`, en marzo (pagado), junio, septiembre y diciembre. */
    const crear = async (activos, a = anio, rol = 'usuario') => {
        const concepto = 'http_f97_' + ++n;
        const cargo = activos.map((activo, i) => ({ fecha: `${Math.max(a, anio)}-${['03', '06', '09', '12'][i]}-10`, estado: i ? 'pendiente' : 'cargado', comentario: 'orig', activo }));
        assert.equal((await guardar(concepto, { cargo }, rol)).estado, 201);
        const [{ id: r }] = await q('SELECT id FROM recibos WHERE concepto = ?', [concepto]);
        if (a < anio) await q('UPDATE recibos r JOIN fechas_cargo f ON f.recibo_id = r.id SET r.fecha_inicial = r.fecha_inicial - INTERVAL ? YEAR, f.fecha = f.fecha - INTERVAL ? YEAR WHERE r.id = ?', [anio - a, anio - a, r]);
        const c = (await filas(r)).map((f) => ({ id: f.fc_id, fecha: f.fecha, estado: f.estado, comentario: 'orig' })).sort((x, y) => x.id - y.id);
        return { r, c, concepto };
    };
    const editar = (s, cargo, extra, rol) => guardar(s.concepto, { id: s.r, cargo, ...extra }, rol);
    /** El `activo` que da el listado en cada fila, que tiene que ser el mismo en todas y en `recibo_activo`. */
    const activo = async (r) => {
        const valores = (await filas(r)).flatMap((f) => [f.activo, f.recibo_activo]);
        return [...new Set(valores)].join(' y ');
    };
    const copias = async (r) => {
        await q('UPDATE recibos SET replicar = 0 WHERE id <> ?', [r]);
        await q('CALL generar_recibos_anio(0, 1, ?)', [anio + '-12-15 12:00:00']);
        return (await q('SELECT YEAR(fecha_inicial) AS anio FROM recibos WHERE recibo_origen_id = ?', [r])).map((x) => x.anio);
    };

    before(async () => {
        anio = (await (await import('../src/db/db_ajustes.mjs')).hoyEnZona()).getFullYear();
        await q("INSERT INTO categorias (nombre, propietario_id) VALUES ('http_f97_cat', 1)");
        cta = (await q("INSERT INTO cuentas (nombre, tipo, propietario_id) VALUES ('http_f97_cta', 'corriente', 1)")).insertId;
    });

    after(async () => {
        await q("UPDATE recibos SET recibo_origen_id = NULL WHERE concepto LIKE 'http\\_f97\\_%'");
        await q("DELETE FROM fechas_cargo WHERE recibo_id IN (SELECT id FROM recibos WHERE concepto LIKE 'http\\_f97\\_%')");
        await q("DELETE FROM recibos WHERE concepto LIKE 'http\\_f97\\_%'");
        await q("DELETE FROM categorias WHERE nombre = 'http_f97_cat'");
        await q('DELETE FROM cuentas WHERE id = ?', [cta]);
    });

    test('un formulario desfasado guarda lo demás y no reactiva el recibo, que sigue sin copiarse', async () => {
        for (const a of [anio, anio - 2]) for (const [nombre, cargo] of [
            ['formulario entero', (c) => [VACIO, ...c.map((x, i) => ({ ...x, activo: 1, ...(i === 1 ? { comentario: 'nuevo' } : {}) }))]],
            ['una sola fecha', (c) => [VACIO, { ...c[1], activo: 1, comentario: 'nuevo' }]],
            ['una sola fecha, sin fecha', (c) => [VACIO, { id: c[1].id, estado: 'pendiente', activo: 1, comentario: 'nuevo' }]],
            ...(a < anio ? [] : [['una fecha añadida', (c) => [VACIO, { ...c[1], comentario: 'nuevo' }, { fecha: `${a}-12-10`, estado: 'pendiente', comentario: '', activo: 1 }]]])
        ]) {
            const s = await crear([1, 1, 1], a);
            assert.equal((await editar(s, [{ ...VACIO, activo: 0 }])).estado, 201);
            const r = await editar(s, cargo(s.c));
            const guardado = (await filas(s.r)).find((f) => f.fc_id === s.c[1].id).comentario;
            assert.deepEqual([r.estado, r.cuerpo.replica, await activo(s.r), guardado, await copias(s.r)], [201, undefined, '0', 'nuevo', []], `${a} ${nombre}`);
        }
    });

    test('tampoco desactiva uno activo: solo manda el primer elemento', async () => {
        const s = await crear([1, 1]);
        for (const [cargo, esperado] of [
            [[VACIO, ...s.c.map((x) => ({ ...x, activo: 0 }))], '1'],
            [[VACIO, { fecha: `${anio}-09-10`, estado: 'pendiente', comentario: '', activo: 0 }], '1'],
            [[{ ...VACIO, activo: 0 }, { ...s.c[1], activo: 1 }], '0'],
            [[{ ...s.c[0], activo: true }, { ...s.c[1], activo: false }], '1']
        ]) {
            assert.equal((await editar(s, cargo)).estado, 201);
            assert.equal(await activo(s.r), esperado, JSON.stringify(cargo));
        }
    });

    test('en el alta manda el primer elemento, y el recibo sale en un solo listado', async () => {
        for (const [activos, esperado] of [[[1, 0, 1], 1], [[0, 1, 1], 0], [[undefined, 0], 1], [[null, 0], 1], [[false, true], 0], [[true, false], 1]]) {
            const s = await crear(activos);
            assert.equal(await activo(s.r), String(esperado), JSON.stringify(activos));
            assert.deepEqual([(await filas(s.r, '?activo=' + esperado)).length, (await filas(s.r, '?activo=' + (1 - esperado))).length], [activos.length, 0], JSON.stringify(activos));
        }
        // También si el primero no lleva fecha y no se guarda
        const fecha = { fecha: `${anio}-03-10`, estado: 'pendiente', comentario: '', activo: 1 };
        assert.equal((await guardar('http_f97_vacio', { cargo: [{ ...VACIO, activo: 0 }, fecha] })).estado, 201);
        const [{ id }] = await q("SELECT id FROM recibos WHERE concepto = 'http_f97_vacio'");
        assert.equal(await activo(id), '0');
        const r = await guardar('http_f97_malo', { cargo: [{ ...VACIO, activo: '0' }, fecha] });
        assert.deepEqual([r.estado, r.cuerpo.error], [400, 'El campo activo del cargo debe ser 0 o 1.']);
    });

    test('activar o desactivar no cambia el autor de los cargos, solo el del recibo', async () => {
        const s = await crear([1, 1], anio, 'admin');
        for (const pedido of [0, 1]) {
            assert.equal((await editar(s, [{ ...VACIO, activo: pedido }])).estado, 201);
            assert.deepEqual((await filas(s.r)).map((f) => [f.activo, f.cargo_modificado_por, f.modificado_por]), [1, 1].map(() => [pedido, USUARIOS.admin.id, USUARIOS.usuario.id]));
        }
    });

    test('desactivar y guardar un formulario desfasado a la vez deja el recibo inactivo, en los dos órdenes', async () => {
        const mysql = (await import('mysql2/promise')).default;
        const c2 = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE });
        const esperan = async (cuantas) => {
            for (let i = 0; i < 200; i++) {
                const [[{ total }]] = await c2.query("SELECT COUNT(*) AS total FROM information_schema.PROCESSLIST WHERE DB = DATABASE() AND ID <> CONNECTION_ID() AND COMMAND = 'Execute' AND TIME_MS > 100 AND INFO LIKE 'SELECT es_privado%'");
                if (Number(total) === cuantas) return true;
                await new Promise((resolver) => setTimeout(resolver, 50));
            }
            return false;
        };
        try {
            for (const primero of ['desactivar', 'guardar']) {
                const s = await crear([1, 1]);
                const envios = { desactivar: () => editar(s, [{ ...VACIO, activo: 0 }]), guardar: () => editar(s, [VACIO, ...s.c.map((x) => ({ ...x, activo: 1 }))]) };
                await c2.beginTransaction();
                await c2.query('SELECT id FROM recibos WHERE id = ? FOR UPDATE', [s.r]);
                const a = envios[primero]();
                const espera1 = await esperan(1);
                const b = envios[primero === 'guardar' ? 'desactivar' : 'guardar']();
                const espera2 = await esperan(2);
                await c2.commit();
                assert.deepEqual([espera1, espera2, (await a).estado, (await b).estado, await activo(s.r)], [true, true, 201, 201, '0'], 'primero ' + primero);
            }
        } finally {
            await c2.rollback().catch(() => {});
            await c2.end();
        }
    });
});

// S-38: la gestión de usuarios y las preferencias de estilo usan `query`, que compone el SQL en el cliente. Estos casos
// pasaban igual con mysql2 3.24.6, salvo el de NO_BACKSLASH_ESCAPES (GHSA-f763-mv98-7rv9).
describe('S-38: consultas con query y marcadores', () => {
    const HOSTILES = ["o'brien", "x' OR '1'='1", "\\", "\\'", "\\\\' -- ", 'comillas "dobles"', 'a\u0000b\nc\td\u001a', 'ñ€😀', '?', '%_', ''];
    const q = async (sql, p) => (await banco.db.query(sql, p))[0];

    after(async () => {
        await q('DELETE FROM users_style_preferences WHERE user_id IN (?, ?)', [USUARIOS.usuario.id, USUARIOS.victima.id]);
        await q("DELETE FROM users WHERE email LIKE '%@s38.invalid'");
    });

    test('las preferencias de estilo se guardan, se actualizan y se leen íntegras, y solo cambian las propias', async () => {
        const ruta = '/api/users/style-preferences';
        const ajenas = { colorScheme: 'dark', nota: 'ajena' };
        assert.equal((await peticion('PUT', ruta, { token: banco.tokens.victima, cuerpo: ajenas })).estado, 200);
        // La primera vuelta inserta y las demás actualizan
        for (const valor of HOSTILES) {
            const cuerpo = { colorScheme: 'light', nota: valor, ['clave ' + valor]: [valor, null, 1.5, true, { otra: valor }] };
            assert.equal((await peticion('PUT', ruta, { token: banco.tokens.usuario, cuerpo })).estado, 200, JSON.stringify(valor));
            assert.deepEqual((await peticion('GET', ruta, { token: banco.tokens.usuario })).cuerpo, cuerpo, JSON.stringify(valor));
        }
        assert.deepEqual((await peticion('GET', ruta, { token: banco.tokens.victima })).cuerpo, ajenas);
    });

    test('alta, edición y borrado de usuarios con texto hostil afectan solo a esas filas', async () => {
        const { createUser, deleteUsers, updateUser } = await import('../src/db/db_utilsUsers.mjs');
        const otros = async () => JSON.stringify(await q("SELECT * FROM users WHERE email NOT LIKE '%@s38.invalid' ORDER BY id"));
        const antes = await otros();
        const ids = [];
        for (const [i, valor] of HOSTILES.filter(Boolean).entries()) {
            const creado = await createUser({ username: 's38 ' + valor, email: i + '@s38.invalid', password: 'x', rol: 'reader' });
            await updateUser(creado.id, { username: 's38 b' + valor, email: i + '@s38.invalid', rol: 'reader' });
            assert.equal((await q('SELECT HEX(username) AS h FROM users WHERE id = ?', [creado.id]))[0].h, Buffer.from('s38 b' + valor).toString('hex').toUpperCase(), JSON.stringify(valor));
            ids.push(creado.id);
        }
        await deleteUsers(ids);
        assert.equal((await q("SELECT COUNT(*) AS n FROM users WHERE email LIKE '%@s38.invalid'"))[0].n, 0);
        assert.equal(await otros(), antes);
    });

    test('con NO_BACKSLASH_ESCAPES en la sesión, un texto no se convierte en SQL', async () => {
        const [{ modo }] = await q('SELECT @@SESSION.sql_mode AS modo');
        try {
            await q("SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, ',NO_BACKSLASH_ESCAPES')");
            for (const valor of ["x' OR '1'='1", "' UNION SELECT 'inyectado' -- ", "o'brien", '\\', "\\'"]) {
                const filas = await q('SELECT ? AS v', [valor]);
                assert.deepEqual(filas.map((f) => f.v), [valor], JSON.stringify(valor));
            }
        } finally {
            await q('SET SESSION sql_mode = ?', [modo]);
        }
    });
});

// F-92 (#389), DC-119. Medido antes del cambio (2026-12-29): por la API se podía crear, editar y ampliar un recibo de un año
// anterior; la generación anual copiaba el alta con cargos atrasados. Se siembra en la base: la API ya no lo permite.
describe('F-92: un ejercicio cerrado solo admite cambios en los cargos sin pagar, el activo y la privacidad', () => {
    const CERRADO = (a) => `El ejercicio ${a} está cerrado: solo se pueden cambiar los cargos sin pagar y activar o desactivar el recibo.`;
    const NO_CREA = (a) => `No se puede crear un recibo de ${a}: ese ejercicio está cerrado.`;
    const VACIO = { id: null, fecha: null, activo: null };
    const PERMISOS = { permitirPagados: true, permitirFueraDeAnio: true };
    let anio;
    let ANTES;
    let cta;
    let cta2;
    const q = async (sql, p) => (await banco.db.query(sql, p))[0];
    const foto = async () => JSON.stringify([await q('SELECT * FROM recibos ORDER BY id'), await q('SELECT * FROM fechas_cargo ORDER BY id')]);
    const leer = (r) => q("SELECT id, DATE_FORMAT(fecha, '%Y-%m-%d') AS fecha, estado, importe, comentario FROM fechas_cargo WHERE recibo_id = ? ORDER BY id", [r]);
    const recibo = async (r) => (await q('SELECT * FROM recibos WHERE id = ?', [r]))[0];
    /** Recibo del `user` del banco del año `a`: marzo pagado, junio pendiente y septiembre rechazado. */
    const sembrar = async (a = ANTES, extra = {}) => {
        const campos = { concepto: 'http_f92', periodicidad: 'trimestral', importe: 50, cuenta_id: cta, propietario_id: USUARIOS.usuario.id, fecha_inicial: `${a}-03-10`, ...extra };
        const r = (await q("INSERT INTO recibos SET categoria_id = (SELECT id FROM categorias WHERE nombre = 'http_f92_cat'), ?", [campos])).insertId;
        for (const [mes, estado, importe] of [['03', 'cargado', 42], ['06', 'pendiente', null], ['09', 'rechazado', null]]) await q("INSERT INTO fechas_cargo (recibo_id, fecha, estado, comentario, importe) VALUES (?, ?, ?, 'orig', ?)", [r, `${a}-${mes}-10`, estado, importe]);
        return { r, a, c: await leer(r) };
    };
    const datos = (extra) => ({ concepto: 'http_f92', periodicidad: 'trimestral', importe: 50, categoria: 'http_f92_cat', cuenta_id: cta, modoFechas: 'manual', ...extra });
    const guardar = (cuerpo, rol = 'usuario') => peticion('POST', '/api/recibos', { token: banco.tokens[rol], cuerpo: datos(cuerpo) });
    const tal = ({ id, fecha, estado, comentario }, cambios) => ({ id, fecha, estado, comentario, ...cambios });
    const rechaza = async (cuerpo, rol, esperado, etiqueta) => {
        const antes = await foto();
        const { resultado, lineas } = await conCapturaDeConsola(() => guardar(cuerpo, rol));
        assert.deepEqual([resultado.estado, resultado.cuerpo?.error], esperado, etiqueta);
        assert.equal(await foto(), antes, etiqueta + ': nada escrito');
        assert.ok(lineas.some((l) => l.startsWith('ERR recibos - alta o edición: ' + esperado[1])), etiqueta + ': queda en el log');
    };

    before(async () => {
        anio = (await (await import('../src/db/db_ajustes.mjs')).hoyEnZona()).getFullYear();
        ANTES = anio - 1;
        for (const nombre of ['http_f92_cat', 'http_f92_cat2']) await q('INSERT INTO categorias (nombre, propietario_id) VALUES (?, 1)', [nombre]);
        [cta, cta2] = await Promise.all(['http_f92_cta', 'http_f92_cta2'].map(async (n) => (await q("INSERT INTO cuentas (nombre, tipo, propietario_id) VALUES (?, 'corriente', 1)", [n])).insertId));
    });

    after(async () => {
        await q("DELETE FROM fechas_cargo WHERE recibo_id IN (SELECT id FROM recibos WHERE concepto LIKE 'http\\_f92%')");
        await q("DELETE FROM recibos WHERE concepto LIKE 'http\\_f92%'");
        await q("DELETE FROM categorias WHERE nombre LIKE 'http\\_f92\\_cat%'");
        await q('DELETE FROM cuentas WHERE id IN (?, ?)', [cta, cta2]);
    });

    test('se cambian los cargos sin pagar, y nada más del recibo', async () => {
        for (const rol of ['usuario', 'admin']) for (const [nombre, i, cambios, queda] of [
            ['pagar un pendiente', 1, { estado: 'cargado' }, { estado: 'cargado', importe: '50.00' }],
            ['pagarlo con otro importe', 1, { estado: 'cargado', importe: 45 }, { estado: 'cargado', importe: '45.00' }],
            ['pagar un rechazado', 2, { estado: 'cargado' }, { estado: 'cargado', importe: '50.00' }],
            ['rechazado a pendiente', 2, { estado: 'pendiente' }, { estado: 'pendiente' }],
            ['importe propio', 1, { importe: 12 }, { importe: '12.00' }],
            ['comentario', 1, { comentario: 'x' }, { comentario: 'x' }],
            ['fecha dentro de su año', 1, { fecha: `${ANTES}-07-01` }, { fecha: `${ANTES}-07-01` }]
        ]) {
            const s = await sembrar();
            const antes = await recibo(s.r);
            assert.equal((await guardar({ id: s.r, cargo: [VACIO, tal(s.c[i], cambios)] }, rol)).estado, 201, nombre);
            assert.deepEqual(await leer(s.r), s.c.map((c, j) => (j === i ? { ...c, ...queda } : c)), nombre);
            const despues = await recibo(s.r);
            assert.deepEqual({ ...despues, updated_at: antes.updated_at, modificado_por: antes.modificado_por }, antes, nombre);
        }
    });

    test('se activa, se desactiva y se cambia la privacidad; borrar y limpiar siguen como estaban', async () => {
        for (const activo of [0, 1]) {
            const s = await sembrar(ANTES, { activo: 1 - activo });
            assert.equal((await guardar({ id: s.r, cargo: [{ ...VACIO, activo }] })).estado, 201);
            assert.equal((await recibo(s.r)).activo, activo);
        }
        const p = await sembrar();
        assert.equal((await guardar({ id: p.r, cargo: [VACIO], es_privado: 1 })).estado, 201);
        assert.equal((await recibo(p.r)).es_privado, 1);

        const s = await sembrar(ANTES, { activo: 0 });
        assert.equal((await peticion('DELETE', `/api/recibos/${s.r}?fecha=${s.c[1].fecha}`, { token: banco.tokens.usuario })).estado, 200);
        const cargos = (await leer(s.r)).map(({ id, fecha, estado }) => ({ id, fecha, estado }));
        assert.equal((await peticion('POST', `/api/recibos/${s.r}/limpiar-sin-pagar`, { token: banco.tokens.usuario, cuerpo: { cargos } })).estado, 200);
        assert.deepEqual((await leer(s.r)).map((c) => c.id), [s.c[0].id]);
    });

    test('cambiar los datos, añadir cargos o el modo automático da 409 sin escribir nada, también a un administrador con todos los permisos', async () => {
        const nuevo = { fecha: `${ANTES}-12-10`, estado: 'pendiente', comentario: '', activo: 1 };
        for (const [rol, permisos] of [['usuario', {}], ['usuario', PERMISOS], ['admin', {}], ['admin', PERMISOS]]) {
            const s = await sembrar();
            const pagar = tal(s.c[1], { estado: 'cargado' });
            for (const [nombre, cuerpo] of [
                ['concepto', { concepto: 'http_f92 otro' }],
                ['importe', { importe: 50.01 }],
                ['periodicidad', { periodicidad: 'mensual' }],
                ['categoría', { categoria: 'http_f92_cat2' }],
                ['cuenta', { cuenta_id: cta2 }],
                ['fecha inicial', { fecha_inicial: `${ANTES}-03-11` }],
                ['añadir un cargo', { cargo: [VACIO, nuevo] }],
                ['pagar y añadir otro', { cargo: [VACIO, pagar, nuevo] }],
                ['modo automático', { modoFechas: 'auto', fecha_inicial: `${ANTES}-03-10` }]
            ]) await rechaza({ id: s.r, cargo: [VACIO, pagar], ...cuerpo, ...permisos }, rol, [409, CERRADO(ANTES)], [rol, Object.keys(permisos).length, nombre].join(' '));
        }
        // Sacarlo a un año abierto tampoco: solo un administrador con el permiso de DC-29 pasa la comprobación anterior
        const s = await sembrar();
        await rechaza({ id: s.r, cargo: [VACIO], fecha_inicial: `${anio}-03-10`, ...PERMISOS }, 'admin', [409, CERRADO(ANTES)], 'pasarlo al año en curso');
    });

    test('ningún permiso saca un cargo del año de su recibo; el que ya estaba fuera se paga o vuelve a él', async () => {
        const OTRO_ANIO = `El ejercicio ${ANTES} está cerrado: sus cargos no pueden pasar a otro año.`;
        for (const [nombre, i] of [['pagado', 0], ['pendiente', 1], ['rechazado', 2]]) for (const fecha of [`${anio}-01-10`, `${ANTES - 1}-12-10`]) {
            const s = await sembrar();
            await rechaza({ id: s.r, cargo: [VACIO, tal(s.c[i], { fecha })], ...PERMISOS }, 'admin', [409, OTRO_ANIO], nombre + ' a ' + fecha);
        }
        // Un recibo cerrado con un cargo fechado en este año, de antes de DC-14
        for (const [cambios, permisos, rol] of [[{ estado: 'cargado' }, PERMISOS, 'admin'], [{ estado: 'cargado', fecha: `${ANTES}-06-10` }, {}, 'usuario']]) {
            const s = await sembrar();
            await q('UPDATE fechas_cargo SET fecha = ? WHERE id = ?', [`${anio}-06-10`, s.c[1].id]);
            const fuera = (await leer(s.r))[1];
            assert.equal((await guardar({ id: s.r, cargo: [VACIO, tal(fuera, cambios)], ...permisos }, rol)).estado, 201);
            assert.deepEqual((await leer(s.r))[1], { ...fuera, ...cambios, importe: '50.00' });
        }
    });

    test('un pagado sigue con su propia regla (DC-100)', async () => {
        const s = await sembrar();
        const cambio = { id: s.r, cargo: [VACIO, tal(s.c[0], { comentario: 'x' })] };
        const r = await guardar(cambio);
        assert.deepEqual([r.estado, r.cuerpo.error.startsWith('Un cargo pagado solo se puede cambiar')], [409, true]);
        assert.equal((await guardar({ ...cambio, permitirPagados: true }, 'admin')).estado, 201);
    });

    test('reenviar los datos sin cambios se admite, como hace la pantalla al pagar', async () => {
        for (const [nombre, guardado, enviado] of [
            ['todo igual', {}, { fecha_inicial: `${ANTES}-03-10` }],
            ['importe como texto', {}, { importe: '50.00' }],
            ['cuenta como texto', {}, { cuenta_id: String(cta) }],
            ['guardado con mayúsculas, de antes de DC-31', { concepto: 'HTTP_F92' }, {}],
            ['enviado con mayúsculas y espacios', {}, { concepto: ' HTTP_f92 ' }],
            ['sin concepto guardado', { concepto: null }, {}],
            ['sin importe guardado', { importe: null }, {}]
        ]) {
            const s = await sembrar(ANTES, guardado);
            assert.equal((await guardar({ id: s.r, cargo: [VACIO, tal(s.c[1], { estado: 'cargado' })], ...enviado })).estado, 201, nombre);
            assert.equal((await leer(s.r))[1].estado, 'cargado', nombre);
        }
        const s = await sembrar();
        await q('UPDATE recibos SET categoria_id = NULL WHERE id = ?', [s.r]);
        assert.equal((await guardar({ id: s.r, cargo: [VACIO, tal(s.c[1], { estado: 'cargado' })] })).estado, 201, 'sin categoría guardada');
    });

    test('no se crea un recibo de un año anterior, a mano ni en automático, tampoco un administrador', async () => {
        const cargo = (a) => [{ fecha: `${a}-12-31`, estado: 'pendiente', comentario: '', activo: 1 }];
        for (const [rol, permisos] of [['usuario', {}], ['admin', {}], ['admin', PERMISOS]]) for (const a of [ANTES, anio - 5]) {
            await rechaza({ cargo: cargo(a), ...permisos }, rol, [400, NO_CREA(a)], rol + ' a mano');
            await rechaza({ cargo: cargo(a), fecha_inicial: `${a}-01-10`, ...permisos }, rol, [400, NO_CREA(a)], rol + ' con fecha inicial');
            await rechaza({ cargo: [], modoFechas: 'auto', fecha_inicial: `${a}-01-10`, ...permisos }, rol, [400, NO_CREA(a)], rol + ' automático');
        }
        // El año es el de la fecha inicial, no el de los cargos que admite DC-29
        await rechaza({ cargo: cargo(anio), fecha_inicial: `${ANTES}-12-31`, ...PERMISOS }, 'admin', [400, NO_CREA(ANTES)], 'cargo de este año');
        for (const a of [anio, anio + 1]) assert.equal((await guardar({ cargo: cargo(a) })).estado, 201, String(a));
    });

    test('un recibo abierto se edita y se amplía como siempre, pero no pasa a un año cerrado', async () => {
        for (const a of [anio, anio + 1]) {
            const s = await sembrar(a);
            assert.equal((await guardar({ id: s.r, importe: 60, categoria: 'http_f92_cat2', cuenta_id: cta2, periodicidad: 'mensual', fecha_inicial: `${a}-03-09`, cargo: [VACIO, { fecha: `${a}-12-10`, estado: 'pendiente', comentario: '' }] })).estado, 201);
            assert.equal((await leer(s.r)).length, 4);
        }
        const s = await sembrar(anio);
        await rechaza({ id: s.r, cargo: [VACIO], fecha_inicial: `${ANTES}-03-10`, ...PERMISOS }, 'admin', [400, `No se puede pasar el recibo a ${ANTES}: ese ejercicio está cerrado.`], 'con el permiso de DC-29');
    });

    test('«Generar fechas» mira el año del recibo, aunque un cargo suyo sea de este', async () => {
        const s = await sembrar();
        await q('UPDATE fechas_cargo SET fecha = ? WHERE id = ?', [`${anio}-01-10`, s.c[1].id]);
        const antes = await foto();
        const r = await peticion('POST', `/api/recibos/${s.r}/generar-fechas`, { token: banco.tokens.usuario, cuerpo: {} });
        assert.deepEqual([r.estado, r.cuerpo.error], [409, 'El ejercicio de este recibo está cerrado.']);
        assert.equal(await foto(), antes);
    });

    test('el año cambia a medianoche en la zona horaria de los ajustes', async (t) => {
        const { reiniciarCacheAjustes } = await import('../src/db/db_ajustes.mjs');
        const [previa] = await q("SELECT valor FROM ajustes_sistema WHERE clave = 'zona_horaria'");
        const poner = (valor) => q("INSERT INTO ajustes_sistema (clave, valor) VALUES ('zona_horaria', ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)", [valor]);
        try {
            for (const [zona, ahora, alta, edicion] of [
                ['Europe/Madrid', '2020-12-31T22:59:59Z', 201, 201],
                ['Europe/Madrid', '2020-12-31T23:00:00Z', 400, 409],
                ['America/Mexico_City', '2020-12-31T23:00:00Z', 201, 201]
            ]) {
                await poner(zona);
                const s = await sembrar(2020);
                t.mock.timers.enable({ apis: ['Date'], now: new Date(ahora) });
                reiniciarCacheAjustes();
                const estados = [(await guardar({ cargo: [{ fecha: '2020-12-31', estado: 'pendiente', comentario: '' }] })).estado, (await guardar({ id: s.r, importe: 60, cargo: [VACIO] })).estado];
                t.mock.timers.reset();
                assert.deepEqual(estados, [alta, edicion], zona + ' ' + ahora);
            }
        } finally {
            t.mock.timers.reset();
            if (previa) await poner(previa.valor);
            else await q("DELETE FROM ajustes_sistema WHERE clave = 'zona_horaria'");
            reiniciarCacheAjustes();
        }
    });

    test('compara con lo último guardado: quien espera a otra edición no deshace su cambio', async () => {
        const mysql = (await import('mysql2/promise')).default;
        const s = await sembrar();
        const c2 = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_DATABASE });
        try {
            await c2.beginTransaction();
            await c2.query('UPDATE recibos SET importe = 75 WHERE id = ?', [s.r]);
            const promesa = guardar({ id: s.r, cargo: [VACIO, tal(s.c[1], { estado: 'cargado' })] });
            let esperando = false;
            for (let i = 0; i < 200 && !esperando; i++) {
                const [[{ n }]] = await c2.query("SELECT COUNT(*) AS n FROM information_schema.PROCESSLIST WHERE DB = DATABASE() AND ID <> CONNECTION_ID() AND COMMAND = 'Execute' AND TIME_MS > 100 AND INFO LIKE 'SELECT es_privado%'");
                esperando = Number(n) > 0;
                if (!esperando) await new Promise((resolver) => setTimeout(resolver, 50));
            }
            await c2.commit();
            assert.deepEqual([esperando, (await promesa).estado], [true, 409]);
        } finally {
            await c2.rollback().catch(() => {});
            await c2.end().catch(() => {});
        }
        assert.deepEqual([(await recibo(s.r)).importe, await leer(s.r)], ['75.00', s.c]);
    });
});
