// F3: banco HTTP sobre la aplicación real (`crearApp()`) con usuarios propios, en su base
// `conta_hogar_http_test`. Un solo fichero: `node --test` ejecuta los ficheros en paralelo solo si
// `--test-concurrency` (por defecto `os.availableParallelism() - 1`) es mayor que 1; con 1 van en
// serie, y dos bancos con la misma base chocarían en el primer caso. Arnés: `scripts/bancoHttp.mjs`.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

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
