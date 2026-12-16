/**
 * Datos E2E, lista cerrada de prefijos, protección por entorno y barrido (F6, #230).
 * ====================================================================================
 *
 * Sin dependencia de `@playwright/test`: lo comparten los specs, `setup.mjs`, `teardown.mjs`,
 * `replica.mjs` y las pruebas unitarias (`backend/test/datosE2E.test.mjs`).
 */
import { PLANTEL, credenciales, debeLimpiarHuerfanas } from '../../scripts/entorno.mjs';
import { baseDeConfiguracion, baseEsDePrueba } from './bases.mjs';

/** Límites de longitud de las columnas en la base de datos. */
export const LIMITES = Object.freeze({
    recibos: 30,
    anticipos: 30,
    ahorros: 30,
    categorias: 30,
    cuentas: 50,
    usuarios: 50
});

/** Orden único de barrido y limpieza (§C.4): respeta todas las claves foráneas. */
export const ORDEN_BARRIDO = Object.freeze(['recibos', 'anticipos', 'ahorros', 'cuentas', 'categorias', 'usuarios']);

/** Lista cerrada de prefijos E2E por entidad y tipo de marca (sin comodines). */
export const PREFIJOS = Object.freeze({
    recibos: Object.freeze({
        larga: Object.freeze(['e2e_anual', 'e2e_mensual', 'e2e_trimestral', 'e2e_bimestral', 'e2e_rechazado', 'e2e_f45_rec', 'e2e_f44_rec', 'e2e_pag_rec', 'e2e_gen_rec', 'e2e_u27_rec', 'e2e_recibo']),
        corta: Object.freeze([
            'e2e_sub_rec_mixto',
            'e2e_priv_rec_marca',
            'e2e_priv_rec_oculto',
            'e2e_priv_rec_ajeno',
            'e2e_priv_rec_dc30',
            'e2e_priv_rec_vw',
            'e2e_priv_rec_tri',
            'e2e_priv_rec_bi',
            'e2e_priv_rec_men',
            'e2e_priv_rec_ayuda',
            'e2e_priv_ina_ina'
        ])
    }),
    anticipos: Object.freeze({
        larga: Object.freeze(['e2e_f39_ant', 'e2e_f40_ant', 'e2e_f16_ant']),
        corta: Object.freeze(['e2e_sub_ant_admin', 'e2e_sub_ant_limited', 'e2e_sub_ant_ajeno', 'e2e_priv_ant_marca', 'e2e_priv_ant_publico', 'e2e_priv_ant_vw'])
    }),
    ahorros: Object.freeze({
        larga: Object.freeze(['e2e_dc30_aho', 'e2e_f44_aho', 'e2e_f16_aho']),
        corta: Object.freeze(['e2e_sub_aho_admin', 'e2e_sub_aho_limited', 'e2e_sub_aho_ajeno', 'e2e_priv_aho_marca', 'e2e_priv_aho_publico', 'e2e_priv_aho_vw'])
    }),
    cuentas: Object.freeze({
        larga: Object.freeze(['e2e_u27_cta', 'e2e_cuenta']),
        corta: Object.freeze([])
    }),
    categorias: Object.freeze({
        larga: Object.freeze(['e2e_categoria']),
        corta: Object.freeze([])
    }),
    usuarios: Object.freeze({
        larga: Object.freeze(['e2e_usuario', 'e2e_usuario_pwd']),
        corta: Object.freeze([])
    })
});

const PATRONES_ENTIDAD = Object.freeze(Object.fromEntries(Object.entries(PREFIJOS).map(([entidad, grupos]) => [entidad, [...grupos.larga.map((p) => new RegExp(`^${p}_\\d{8}_\\d{6}$`)), ...grupos.corta.map((p) => new RegExp(`^${p}_\\d{6}$`))]])));

const ENTIDADES_POR_PREFIJO = (() => {
    const mapa = new Map();

    for (const grupos of Object.values(PREFIJOS)) {
        for (const p of grupos.larga) {
            if (!mapa.has(p)) mapa.set(p, new Set());
            mapa.get(p).add('larga');
        }
        for (const p of grupos.corta) {
            if (!mapa.has(p)) mapa.set(p, new Set());
            mapa.get(p).add('corta');
        }
    }

    return mapa;
})();

const dos = (n) => String(n).padStart(2, '0');
const nombresUsados = new Set();

/** Marca larga de 15 caracteres (`AAAAMMDD_HHMMSS`). */
export function marcaLarga(fecha = new Date()) {
    return `${fecha.getFullYear()}${dos(fecha.getMonth() + 1)}${dos(fecha.getDate())}_${dos(fecha.getHours())}${dos(fecha.getMinutes())}${dos(fecha.getSeconds())}`;
}

/** Marca corta de 6 caracteres (`HHMMSS`). */
export function marcaCorta(fecha = new Date()) {
    return `${dos(fecha.getHours())}${dos(fecha.getMinutes())}${dos(fecha.getSeconds())}`;
}

/**
 * Nombre único `<prefijo>_<marca>` validado contra la lista cerrada y `limite`.
 * Espera 1 s solo si colisiona el nombre completo en el mismo segundo.
 */
export async function nombre(prefijo, limite, { marca = 'larga' } = {}) {
    const marcasPermitidas = ENTIDADES_POR_PREFIJO.get(prefijo);

    if (!marcasPermitidas || !marcasPermitidas.has(marca)) {
        throw new Error(`Prefijo E2E no listado en la lista cerrada para marca «${marca}»: ${prefijo}`);
    }

    for (;;) {
        const sufijo = marca === 'corta' ? marcaCorta() : marcaLarga();
        const resultado = `${prefijo}_${sufijo}`;

        if (resultado.length > limite) {
            throw new Error(`El nombre E2E «${resultado}» (${resultado.length}) supera el límite de ${limite} caracteres`);
        }

        if (!nombresUsados.has(resultado)) {
            nombresUsados.add(resultado);
            return resultado;
        }

        await new Promise((resolver) => setTimeout(resolver, 1000));
    }
}

/** Correo del usuario de prueba, con el dominio reservado `.invalid`. */
export function emailDeUsuario(username) {
    return `${username}@e2e.invalid`;
}

/** Contraseña de un solo uso para un usuario de prueba desechable. */
export function contrasenaDeUsuario(username) {
    return `E2e_${username.slice(-6)}!aB3`;
}

/**
 * Conjunto normalizado de usuarios protegidos por valor de entorno (`E2E_USER` y los 6
 * `E2E_ROL_*_USER` del plantel). Falla cerrado si falta cualquiera: nunca se borra sin ellos.
 */
export function usuariosProtegidos(env = process.env) {
    const protegidos = new Set();
    const admin = String(env.E2E_USER ?? '')
        .trim()
        .toLowerCase();

    if (!admin) throw new Error('Falta E2E_USER en el entorno: no se puede proteger la cuenta administradora.');
    protegidos.add(admin);

    for (const perfil of PLANTEL) {
        const clave = `E2E_ROL_${perfil.clave}_USER`;
        const valor = String(env[clave] ?? '')
            .trim()
            .toLowerCase();

        if (!valor) throw new Error(`Falta ${clave} en el entorno: no se puede proteger el plantel E2E.`);
        protegidos.add(valor);
    }

    for (const [clave, valor] of Object.entries(env)) {
        if (/^E2E_ROL_[A-Z0-9_]+_USER$/.test(clave) && valor) {
            protegidos.add(String(valor).trim().toLowerCase());
        }
    }

    return protegidos;
}

/**
 * Clasificación única para `datos.mjs`, `replica.mjs`, `timon.mjs` y specs:
 * `'protegido' | 'conocido' | 'desconocido' | 'ajeno'`.
 */
export function clasificarNombre(entidad, valor, protegidos = null, email = '') {
    const norm = String(valor ?? '')
        .trim()
        .toLowerCase();

    if (entidad === 'usuarios') {
        const conjunto = protegidos ?? usuariosProtegidos();

        if (conjunto.has(norm)) return 'protegido';
    }

    const patrones = PATRONES_ENTIDAD[entidad] ?? [];

    if (patrones.some((patron) => patron.test(norm))) return 'conocido';

    const emailNorm = String(email ?? '')
        .trim()
        .toLowerCase();

    if (norm.startsWith('e2e_') || (entidad === 'usuarios' && emailNorm.endsWith('@e2e.invalid'))) {
        return 'desconocido';
    }

    return 'ajeno';
}

/** Deduplica filas de `GET /api/recibos` por `id` y ordena hojas antes que `recibo_origen_id`. */
export function ordenarRecibosParaBorrado(filas) {
    const porId = new Map();

    for (const fila of filas ?? []) {
        if (fila?.id != null && !porId.has(fila.id)) porId.set(fila.id, fila);
    }

    const unicos = [...porId.values()];
    const hijosPorOrigen = new Map();

    for (const r of unicos) {
        if (r.recibo_origen_id != null) {
            if (!hijosPorOrigen.has(r.recibo_origen_id)) hijosPorOrigen.set(r.recibo_origen_id, []);
            hijosPorOrigen.get(r.recibo_origen_id).push(r);
        }
    }

    const visitados = new Set();
    const ordenados = [];

    const visitar = (recibo) => {
        if (visitados.has(recibo.id)) return;
        visitados.add(recibo.id);

        for (const hijo of hijosPorOrigen.get(recibo.id) ?? []) visitar(hijo);

        ordenados.push(recibo);
    };

    for (const r of unicos.sort((a, b) => b.id - a.id)) visitar(r);

    return ordenados;
}

/** Borrado en lote usado **solo** para limpieza y barrido. */
export async function borrarLote(pedir, ruta, claveCuerpo, ids) {
    const unicos = [...new Set(ids)].filter((id) => id != null);

    if (unicos.length === 0) return;

    const respuesta = await pedir('DELETE', ruta, { [claveCuerpo]: unicos });

    if (respuesta.status < 200 || respuesta.status >= 300) {
        throw new Error(`DELETE ${ruta} respondió ${respuesta.status}: ${respuesta.texto}`);
    }
}

/** Cliente HTTP directo con el token de administrador (`E2E_USER`, nunca se imprime). */
export async function clienteAdmin({ api = process.env.E2E_API_URL || 'http://localhost:3000' } = {}) {
    const { usuario, password } = credenciales();
    const login = await fetch(`${api}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: usuario, password })
    });

    if (!login.ok) throw new Error(`Login de administrador fallido (${login.status})`);

    const { token } = await login.json();

    return async (metodo, ruta, cuerpo = null) => {
        const cabeceras = { Authorization: `Bearer ${token}` };

        if (cuerpo !== null) cabeceras['Content-Type'] = 'application/json';

        const respuesta = await fetch(`${api}${ruta}`, {
            method: metodo,
            headers: cabeceras,
            body: cuerpo === null ? undefined : JSON.stringify(cuerpo)
        });
        const texto = await respuesta.text();
        let datos = null;

        try {
            datos = texto ? JSON.parse(texto) : null;
        } catch {
            datos = null;
        }

        return { status: respuesta.status, datos, texto };
    };
}

/** Cliente HTTP desde la página de Playwright usando el token guardado en la sesión. */
export function clienteDePagina(page, api) {
    return (metodo, ruta, cuerpo = null) =>
        page.evaluate(
            async ({ api, metodo, ruta, cuerpo }) => {
                const token = localStorage.getItem('token') || sessionStorage.getItem('token');
                const cabeceras = { Authorization: `Bearer ${token}` };

                if (cuerpo !== null) cabeceras['Content-Type'] = 'application/json';

                const respuesta = await fetch(`${api}${ruta}`, {
                    method: metodo,
                    headers: cabeceras,
                    body: cuerpo === null ? undefined : JSON.stringify(cuerpo)
                });
                const texto = await respuesta.text();
                let datos = null;

                try {
                    datos = texto ? JSON.parse(texto) : null;
                } catch {
                    datos = null;
                }

                return { status: respuesta.status, datos, texto };
            },
            { api, metodo, ruta, cuerpo }
        );
}

const ESPEC_ENTIDAD = Object.freeze({
    recibos: { rutaGet: '/api/recibos', campo: 'concepto', rutaDelete: '/api/recibos', claveCuerpo: null },
    anticipos: { rutaGet: '/api/anticipos', campo: 'concepto', rutaDelete: '/api/anticipos', claveCuerpo: 'advances' },
    ahorros: { rutaGet: '/api/ahorros', campo: 'concepto', rutaDelete: '/api/ahorros', claveCuerpo: 'savings' },
    cuentas: { rutaGet: '/api/cuentas', campo: 'nombre', rutaDelete: '/api/cuentas', claveCuerpo: 'accounts' },
    categorias: { rutaGet: '/api/categorias', campo: 'nombre', rutaDelete: '/api/categorias', claveCuerpo: 'categoriaIds' },
    usuarios: { rutaGet: '/api/users', campo: 'username', rutaDelete: '/api/users', claveCuerpo: 'userIds' }
});

async function listarEntidad(pedir, entidad) {
    const { rutaGet } = ESPEC_ENTIDAD[entidad];
    const resp = await pedir('GET', rutaGet);

    if (resp.status !== 200 || !Array.isArray(resp.datos)) {
        throw new Error(`GET ${rutaGet} respondió ${resp.status}: ${resp.texto}`);
    }

    return resp.datos;
}

async function borrarEntidad(pedir, entidad, filas, protegidos) {
    const { rutaDelete, claveCuerpo, campo } = ESPEC_ENTIDAD[entidad];

    if (entidad === 'recibos') {
        for (const r of ordenarRecibosParaBorrado(filas)) {
            const resp = await pedir('DELETE', `/api/recibos/${r.id}?periodicidad=${encodeURIComponent(r.periodicidad || 'anual')}&permitirPagados=1`);

            if ((resp.status < 200 || resp.status >= 300) && resp.status !== 404) {
                throw new Error(`DELETE /api/recibos/${r.id} respondió ${resp.status}: ${resp.texto}`);
            }
        }
        return;
    }

    const ids = filas
        .filter(
            (f) =>
                entidad !== 'usuarios' ||
                !protegidos.has(
                    String(f[campo] ?? '')
                        .trim()
                        .toLowerCase()
                )
        )
        .map((f) => f.id);

    await borrarLote(pedir, rutaDelete, claveCuerpo, ids);
}

/**
 * Registro por test/bloque para limpieza en orden §C.4 y verificación por desaparición.
 * Si queda cualquier resto propio tras limpiar, lanza `Error` (nunca se silencia).
 */
export function crearRegistro() {
    const marcas = Object.fromEntries(ORDEN_BARRIDO.map((e) => [e, { nombres: new Set(), ids: new Set() }]));
    const anotar = (entidad, valor) => {
        if (valor == null || valor === '') return;

        if (typeof valor === 'number') {
            marcas[entidad].ids.add(valor);
            return;
        }

        if (typeof valor === 'string') {
            marcas[entidad].nombres.add(valor.trim().toLowerCase());
            return;
        }

        if (valor.id != null) marcas[entidad].ids.add(valor.id);

        const texto = valor.concepto ?? valor.nombre ?? valor.username;

        if (texto) marcas[entidad].nombres.add(String(texto).trim().toLowerCase());
    };
    const coincide = (entidad, fila) => {
        const { nombres, ids } = marcas[entidad];
        const campo = ESPEC_ENTIDAD[entidad].campo;

        return (
            ids.has(fila.id) ||
            nombres.has(
                String(fila[campo] ?? '')
                    .trim()
                    .toLowerCase()
            )
        );
    };
    const vaciar = () => {
        for (const e of ORDEN_BARRIDO) {
            marcas[e].nombres.clear();
            marcas[e].ids.clear();
        }
    };

    return {
        recibo: (v) => anotar('recibos', v),
        anticipo: (v) => anotar('anticipos', v),
        ahorro: (v) => anotar('ahorros', v),
        cuenta: (v) => anotar('cuentas', v),
        categoria: (v) => anotar('categorias', v),
        usuario: (v) => anotar('usuarios', v),
        async limpiar(pedir, { env = process.env } = {}) {
            const activas = ORDEN_BARRIDO.filter((e) => marcas[e].nombres.size > 0 || marcas[e].ids.size > 0);

            if (activas.length === 0) return;

            const protegidos = activas.includes('usuarios') ? usuariosProtegidos(env) : null;

            try {
                for (const entidad of activas) {
                    const filas = (await listarEntidad(pedir, entidad)).filter((f) => coincide(entidad, f));

                    if (filas.length > 0) await borrarEntidad(pedir, entidad, filas, protegidos);
                }

                // Invariante solo por desaparición: se relee cada entidad tocada.
                const restos = [];

                for (const entidad of activas) {
                    const campo = ESPEC_ENTIDAD[entidad].campo;
                    const vistas = new Set();

                    for (const fila of await listarEntidad(pedir, entidad)) {
                        if (!coincide(entidad, fila) || vistas.has(fila.id)) continue;
                        vistas.add(fila.id);
                        restos.push(`${entidad}#${fila.id}(${fila[campo]})`);
                    }
                }

                if (restos.length > 0) {
                    throw new Error(`Quedan ${restos.length} resto(s) tras la limpieza: ${restos.join(', ')}`);
                }
            } finally {
                vaciar();
            }
        }
    };
}

/** Detecta restos `e2e_` en las 6 entidades clasificados con `clasificarNombre`. */
export async function detectarRestos(pedir, { env = process.env } = {}) {
    const protegidos = usuariosProtegidos(env);
    const listados = await Promise.all(ORDEN_BARRIDO.map((entidad) => listarEntidad(pedir, entidad)));
    const conocidos = [];
    const desconocidos = [];
    const encontradosProtegidos = [];
    const claves = [];

    ORDEN_BARRIDO.forEach((entidad, indice) => {
        const { campo } = ESPEC_ENTIDAD[entidad];
        const vistos = new Set();

        for (const fila of listados[indice]) {
            if (vistos.has(fila.id)) continue;
            vistos.add(fila.id);

            const nombreFila = fila[campo];
            const clase = clasificarNombre(entidad, nombreFila, protegidos, fila.email);

            if (clase === 'protegido') {
                encontradosProtegidos.push({ entidad, id: fila.id, nombre: nombreFila });
            } else if (clase === 'conocido') {
                conocidos.push({ entidad, id: fila.id, nombre: nombreFila, fila });
                claves.push(`${entidad}:${fila.id}`);
            } else if (clase === 'desconocido') {
                desconocidos.push({ entidad, id: fila.id, nombre: nombreFila });
                claves.push(`${entidad}:${fila.id}`);
            }
        }
    });

    return { conocidos, desconocidos, protegidos: encontradosProtegidos, claves, totalRestos: conocidos.length + desconocidos.length };
}

/**
 * Barrido único de huérfanos para `setup.mjs`.
 * Aplica la guarda de base `_test`: si la base no termina en `_test` o discrepa, solo informa.
 */
export async function barrerHuerfanos(pedir, { limpiar = debeLimpiarHuerfanas(), base = null, env = process.env } = {}) {
    let baseApi = '';

    try {
        const cfg = await pedir('GET', '/api/db-config');

        if (cfg.status === 200) baseApi = baseDeConfiguracion(cfg.datos);
    } catch {
        baseApi = '';
    }

    const baseSegura = baseEsDePrueba(baseApi) && (!base || (baseEsDePrueba(base) && base === baseApi));
    let modo = limpiar ? 'borrar' : 'informar';

    if (limpiar && !baseSegura) {
        console.warn(`[barrido] guarda de base activa (API=«${baseApi || 'sin respuesta'}», conf=«${base || 'sin base'}»): no termina en _test o discrepa → solo se informa.`);
        modo = 'informar';
    }

    const inicial = await detectarRestos(pedir, { env });

    for (const d of inicial.desconocidos) {
        console.warn(`[barrido] e2e_ no listado (NO borrado): ${d.entidad}#${d.id} «${d.nombre}»`);
    }

    if (modo === 'informar') {
        if (inicial.conocidos.length > 0) {
            console.log(`[barrido] ${inicial.conocidos.length} resto(s) E2E conocidos (solo informe): ${inicial.conocidos.map((c) => `${c.entidad}#${c.id}(${c.nombre})`).join(', ')}`);
        } else {
            console.log('[barrido] 0 restos E2E conocidos.');
        }

        return { modo, base: baseApi, borrados: [], restantes: inicial.conocidos, desconocidos: inicial.desconocidos, protegidos: inicial.protegidos, claves: inicial.claves };
    }

    if (inicial.conocidos.length > 0) {
        const protegidos = usuariosProtegidos(env);

        for (const entidad of ORDEN_BARRIDO) {
            const filas = inicial.conocidos.filter((c) => c.entidad === entidad).map((c) => c.fila);

            if (filas.length > 0) await borrarEntidad(pedir, entidad, filas, protegidos);
        }
    }

    const final = await detectarRestos(pedir, { env });

    if (final.conocidos.length > 0) {
        console.warn(`[barrido] quedan ${final.conocidos.length} resto(s) conocidos tras barrer: ${final.conocidos.map((c) => `${c.entidad}#${c.id}(${c.nombre})`).join(', ')}`);
    } else if (inicial.conocidos.length > 0) {
        console.log(`[barrido] eliminados ${inicial.conocidos.length} resto(s) E2E en orden §C.4.`);
    } else {
        console.log('[barrido] 0 restos E2E conocidos.');
    }

    return {
        modo,
        base: baseApi,
        borrados: inicial.conocidos.filter((c) => !final.conocidos.some((r) => r.entidad === c.entidad && r.id === c.id)),
        restantes: final.conocidos,
        desconocidos: final.desconocidos,
        protegidos: final.protegidos,
        claves: final.claves
    };
}
