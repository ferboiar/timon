/**
 * Sembrador idempotente del plantel E2E (F4, DC-80).
 * ===================================================
 *
 * Deja las seis cuentas de `PLANTEL` con su rol y sus siete `perm_*`, confirma la base permitida
 * con `asegurarServidores()` y solo inicia sesión con el administrador `E2E_USER` (el login de los
 * seis perfiles lo cubre la fixture `sesiones`). Si una cuenta existe pero se desvía del plan,
 * falla con instrucciones: no se corrige en silencio.
 *
 * Uso: `E2E_BASES_PERMITIDAS=<base> DB_CONFIG_PATH=<fichero> node e2e/scripts/sembrar-usuarios.mjs`
 */
import { PERMISOS, PLANTEL, cargarEnv, credenciales, credencialesDeRol } from './entorno.mjs';
import { asegurarServidores, pararServidores } from './servidores.mjs';
import { conTiempo } from './tiempo.mjs';

const API = process.env.E2E_API_URL || 'http://localhost:3000';

/** Petición a la API con el token de administrador (nunca se imprime). */
async function peticion(token, metodo, ruta, cuerpo = null) {
    const respuesta = await fetch(`${API}${ruta}`, {
        method: metodo,
        headers: { Authorization: `Bearer ${token}`, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined
    });
    const texto = await respuesta.text();
    // Un cuerpo no JSON (por ejemplo, HTML de un proxy) no debe ocultar el código HTTP.
    const datos = /^[[{]/.test(texto) ? JSON.parse(texto) : null;

    return { status: respuesta.status, datos, texto };
}

/** Token del administrador `E2E_USER`. */
async function tokenDeAdministrador() {
    const { usuario, password } = credenciales();
    const respuesta = await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: usuario, password }) });

    if (!respuesta.ok) throw new Error(`login de administrador: ${respuesta.status}`);

    return (await respuesta.json()).token;
}

/**
 * Arranca los servidores si hacen falta, siembra y **para solo los que arrancó**: así el
 * lanzador los encuentra parados y publica `E2E_LOG_SERVIDOR`, que `g2` necesita. Si ya
 * estaban vivos, no se tocan.
 */
async function sembrar() {
    const servidores = await asegurarServidores();

    try {
        await sembrarPlantel();
    } finally {
        if (servidores.arrancados) await pararServidores();
    }
}

/** Crea las cuentas que falten y verifica el plantel completo. */
async function sembrarPlantel() {
    const token = await tokenDeAdministrador();
    const listado = await peticion(token, 'GET', '/api/users');

    if (listado.status !== 200) throw new Error(`GET /api/users: ${listado.status} ${listado.texto}`);

    const porNombre = new Map(listado.datos.map((u) => [u.username, u]));
    let creados = 0;

    for (const perfil of PLANTEL) {
        if (porNombre.has(perfil.usuario)) continue;

        // El alta devuelve la fila completa, con los siete `perm_*`: se verifica sin otro GET.
        const alta = await peticion(token, 'POST', '/api/users', { username: perfil.usuario, email: `${perfil.usuario}@e2e.invalid`, password: credencialesDeRol(perfil.clave).password, rol: perfil.rol, ...perfil.permisos });

        if (alta.status !== 201) throw new Error(`alta de ${perfil.usuario}: ${alta.status} ${alta.texto}`);

        porNombre.set(perfil.usuario, alta.datos);
        creados += 1;
    }

    const problemas = [];

    for (const perfil of PLANTEL) {
        const real = porNombre.get(perfil.usuario);

        if (!real) {
            problemas.push(`${perfil.usuario}: no existe`);
            continue;
        }

        if (real.rol !== perfil.rol) problemas.push(`${perfil.usuario}: rol «${real.rol}» (esperado «${perfil.rol}»)`);
        for (const permiso of PERMISOS) if (real[permiso] !== perfil.permisos[permiso]) problemas.push(`${perfil.usuario}: ${permiso} «${real[permiso]}» (esperado «${perfil.permisos[permiso]}»)`);
    }

    if (problemas.length > 0) {
        throw new Error(`[deriva] El plantel no coincide con el plan (C.1):\n  - ${problemas.join('\n  - ')}\nCorrige esa cuenta en la base de pruebas (UPDATE de la columna indicada, o bórrala y vuelve a sembrar) y repite el sembrador.`);
    }

    console.log(`[sembrar] plantel: ${creados} creados, ${PLANTEL.length - creados} ya estaban y verificados`);
}

cargarEnv();

await conTiempo('sembrar', sembrar).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
