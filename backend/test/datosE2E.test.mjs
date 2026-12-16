// F6 (#230): pruebas puras de marcas, lista cerrada, protección por entorno, barrido y desaparición.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { PLANTEL } from '../../e2e/scripts/entorno.mjs';
import {
    LIMITES,
    barrerHuerfanos,
    clasificarNombre,
    crearRegistro,
    marcaCorta,
    marcaLarga,
    nombre,
    ordenarRecibosParaBorrado,
    usuariosProtegidos
} from '../../e2e/tests/helpers/datos.mjs';

function envBase(extra = {}) {
    const env = { E2E_USER: 'e2e_admin_prueba' };

    for (const p of PLANTEL) env[`E2E_ROL_${p.clave}_USER`] = p.usuario;

    return { ...env, ...extra };
}

function crearApiSimulada(inicial = {}, { baseApi = 'conta_hogar_e2e_test', fallarDelete = false } = {}) {
    const tablas = {
        recibos: structuredClone(inicial.recibos ?? []),
        anticipos: structuredClone(inicial.anticipos ?? []),
        ahorros: structuredClone(inicial.ahorros ?? []),
        cuentas: structuredClone(inicial.cuentas ?? []),
        categorias: structuredClone(inicial.categorias ?? []),
        users: structuredClone(inicial.users ?? [])
    };
    const llamadas = [];

    const pedir = async (metodo, ruta, cuerpo = null) => {
        llamadas.push({ metodo, ruta, cuerpo });

        if (metodo === 'GET' && ruta === '/api/db-config') {
            return baseApi === null ? { status: 500, datos: null, texto: 'error' } : { status: 200, datos: { config: { DB_DATABASE: baseApi }, backupExists: false }, texto: '' };
        }

        if (metodo === 'GET' && ruta.startsWith('/api/')) {
            const clave = ruta.slice(5).split('?')[0];

            return { status: 200, datos: structuredClone(tablas[clave] ?? []), texto: '' };
        }

        if (metodo === 'DELETE') {
            if (fallarDelete) return { status: 200, datos: { ok: true }, texto: '' };

            if (ruta.startsWith('/api/recibos/')) {
                const id = Number(ruta.slice('/api/recibos/'.length).split('?')[0]);

                tablas.recibos = tablas.recibos.filter((r) => r.id !== id);
                return { status: 200, datos: {}, texto: '' };
            }

            if (ruta === '/api/anticipos') {
                const ids = new Set(cuerpo.advances);

                tablas.anticipos = tablas.anticipos.filter((r) => !ids.has(r.id));
                return { status: 200, datos: {}, texto: '' };
            }

            if (ruta === '/api/ahorros') {
                const ids = new Set(cuerpo.savings);

                tablas.ahorros = tablas.ahorros.filter((r) => !ids.has(r.id));
                return { status: 200, datos: {}, texto: '' };
            }

            if (ruta === '/api/cuentas') {
                const ids = new Set(cuerpo.accounts);

                tablas.cuentas = tablas.cuentas.filter((r) => !ids.has(r.id));
                return { status: 200, datos: {}, texto: '' };
            }

            if (ruta === '/api/categorias') {
                const ids = new Set(cuerpo.categoriaIds);

                tablas.categorias = tablas.categorias.filter((r) => !ids.has(r.id));
                return { status: 200, datos: {}, texto: '' };
            }

            if (ruta === '/api/users') {
                const ids = new Set(cuerpo.userIds);

                tablas.users = tablas.users.filter((r) => !ids.has(r.id));
                return { status: 200, datos: {}, texto: '' };
            }
        }

        return { status: 404, datos: null, texto: 'not found' };
    };

    return { pedir, llamadas, tablas };
}

describe('datos.mjs: marcas, prefijos y límites (F6)', () => {
    test('marcaLarga tiene 15 caracteres y marcaCorta 6', () => {
        const fecha = new Date(2026, 11, 16, 9, 5, 3);

        assert.equal(marcaLarga(fecha), '20261216_090503');
        assert.equal(marcaLarga(fecha).length, 15);
        assert.equal(marcaCorta(fecha), '090503');
        assert.equal(marcaCorta(fecha).length, 6);
    });

    test('nombre valida lista cerrada y límite de longitud', async () => {
        const corto = await nombre('e2e_sub_ant_admin', LIMITES.anticipos, { marca: 'corta' });
        const largo = await nombre('e2e_trimestral', LIMITES.recibos);

        assert.match(corto, /^e2e_sub_ant_admin_\d{6}$/);
        assert.match(largo, /^e2e_trimestral_\d{8}_\d{6}$/);
        assert.equal(largo.length, 30);

        await assert.rejects(() => nombre('e2e_no_existe', LIMITES.recibos), /no listado/i);
        await assert.rejects(() => nombre('e2e_trimestral', 20), /supera el límite/i);
    });
});

describe('datos.mjs: protección por entorno y clasificación (F6)', () => {
    test('usuariosProtegidos falla cerrado si falta E2E_USER o un E2E_ROL_*_USER', () => {
        assert.throws(() => usuariosProtegidos({}), /E2E_USER/);

        const incompleto = envBase();
        delete incompleto.E2E_ROL_MIXTO_USER;
        assert.throws(() => usuariosProtegidos(incompleto), /E2E_ROL_MIXTO_USER/);

        const completo = usuariosProtegidos(envBase({ E2E_USER: '  E2E_Piloto ', E2E_ROL_EXTRA_USER: 'e2e_extra' }));
        assert.equal(completo.has('e2e_piloto'), true);
        assert.equal(completo.has('e2e_extra'), true);
        assert.equal(completo.has('e2e_usuario_sesion'), true);
    });

    test('clasificarNombre prioriza protegido > conocido > desconocido > ajeno', () => {
        const prot = usuariosProtegidos(envBase({ E2E_USER: 'e2e_usuario_20261216_000001' }));

        assert.equal(clasificarNombre('usuarios', 'E2E_USUARIO_20261216_000001', prot), 'protegido');
        assert.equal(clasificarNombre('usuarios', 'e2e_user_a', prot), 'protegido');
        assert.equal(clasificarNombre('usuarios', 'e2e_usuario_20261216_000002', prot), 'conocido');
        assert.equal(clasificarNombre('usuarios', 'e2e_sub_limited_20261127_075935', prot), 'conocido');
        assert.equal(clasificarNombre('usuarios', 'e2e_sub_mixto_20261127_075935', prot), 'conocido');
        assert.equal(clasificarNombre('usuarios', 'e2e_rol_usera_20261127_075935', prot), 'desconocido');
        assert.equal(clasificarNombre('usuarios', 'e2e_priv_prop_20261127_075935', prot), 'desconocido');
        assert.equal(clasificarNombre('usuarios', 'e2e_inventado', prot), 'desconocido');
        assert.equal(clasificarNombre('usuarios', 'fulano', prot, 'fulano@e2e.invalid'), 'desconocido');
        assert.equal(clasificarNombre('usuarios', 'pepe', prot, 'pepe@ejemplo.com'), 'ajeno');

        assert.equal(clasificarNombre('anticipos', 'e2e_sub_ant_admin_123456'), 'conocido');
        assert.equal(clasificarNombre('anticipos', 'e2e_sub_ant_limited_123456'), 'conocido');
        assert.equal(clasificarNombre('ahorros', 'e2e_sub_aho_admin_123456'), 'conocido');
        assert.equal(clasificarNombre('ahorros', 'e2e_sub_aho_limited_123456'), 'conocido');
        assert.equal(clasificarNombre('categorias', 'e2e_desconocida'), 'desconocido');
        assert.equal(clasificarNombre('categorias', 'Alimentación'), 'ajeno');
    });

    test('ordenarRecibosParaBorrado deduplica y ordena hojas antes que padres', () => {
        const filas = [
            { id: 10, recibo_origen_id: null },
            { id: 10, recibo_origen_id: null },
            { id: 20, recibo_origen_id: 10 },
            { id: 30, recibo_origen_id: 20 }
        ];

        assert.deepEqual(
            ordenarRecibosParaBorrado(filas).map((r) => r.id),
            [30, 20, 10]
        );
    });
});

describe('datos.mjs: barrido y registro con invariante por desaparición (F6)', () => {
    test('barrerHuerfanos degrada a informar si la base no termina en _test o discrepa', async () => {
        const datos = { categorias: [{ id: 1, nombre: 'e2e_categoria_20260101_000001' }] };

        for (const [baseApi, base] of [
            ['conta_hogar', 'conta_hogar'],
            [null, 'conta_hogar_e2e_test'],
            ['conta_hogar_e2e_test', 'conta_hogar']
        ]) {
            const { pedir, llamadas, tablas } = crearApiSimulada(datos, { baseApi });
            const res = await barrerHuerfanos(pedir, { limpiar: true, base, env: envBase() });

            assert.equal(res.modo, 'informar');
            assert.equal(tablas.categorias.length, 1);
            assert.equal(llamadas.filter((c) => c.metodo === 'DELETE').length, 0);
        }
    });

    test('barrerHuerfanos con limpiar=false no borra y con limpiar=true respeta orden, protegidos y desconocidos', async () => {
        const inicial = {
            recibos: [{ id: 1, concepto: 'e2e_anual_20260101_000001', periodicidad: 'anual', recibo_origen_id: null }],
            anticipos: [{ id: 2, concepto: 'e2e_f39_ant_20260101_000001' }],
            ahorros: [{ id: 3, concepto: 'e2e_f16_aho_20260101_000001' }],
            cuentas: [{ id: 4, nombre: 'e2e_cuenta_20260101_000001' }],
            categorias: [
                { id: 5, nombre: 'e2e_categoria_20260101_000001' },
                { id: 6, nombre: 'e2e_no_listado' }
            ],
            users: [
                { id: 7, username: 'e2e_user_a', email: 'e2e_user_a@e2e.invalid' },
                { id: 8, username: 'e2e_usuario_20260101_000001', email: 'x@e2e.invalid' }
            ]
        };

        const sim0 = crearApiSimulada(inicial);
        const r0 = await barrerHuerfanos(sim0.pedir, { limpiar: false, base: 'conta_hogar_e2e_test', env: envBase() });

        assert.equal(r0.modo, 'informar');
        assert.equal(sim0.llamadas.filter((c) => c.metodo === 'DELETE').length, 0);
        assert.equal(r0.restantes.length, 6);
        assert.equal(r0.desconocidos.length, 1);

        const sim1 = crearApiSimulada(inicial);
        const r1 = await barrerHuerfanos(sim1.pedir, { limpiar: true, base: 'conta_hogar_e2e_test', env: envBase() });
        const ordenDeletes = sim1.llamadas.filter((c) => c.metodo === 'DELETE').map((c) => c.ruta);

        assert.equal(r1.modo, 'borrar');
        assert.equal(r1.restantes.length, 0);
        assert.deepEqual(ordenDeletes, ['/api/recibos/1?periodicidad=anual&permitirPagados=1', '/api/anticipos', '/api/ahorros', '/api/cuentas', '/api/categorias', '/api/users']);
        assert.deepEqual(
            sim1.tablas.categorias.map((c) => c.nombre),
            ['e2e_no_listado']
        );
        assert.deepEqual(
            sim1.tablas.users.map((u) => u.username),
            ['e2e_user_a']
        );
    });

    test('crearRegistro().limpiar falla si un resto no desaparece tras DELETE', async () => {
        const reg = crearRegistro();
        const { pedir } = crearApiSimulada({ anticipos: [{ id: 9, concepto: 'e2e_f40_ant_20260101_000001' }] }, { fallarDelete: true });

        reg.anticipo('e2e_f40_ant_20260101_000001');

        await assert.rejects(() => reg.limpiar(pedir, { env: envBase() }), /Quedan 1 resto\(s\) tras la limpieza/);
    });

    test('crearRegistro().limpiar falla de forma explícita si GET devuelve 200 con datos null (HTML)', async () => {
        const reg = crearRegistro();
        reg.usuario('e2e_usr_test_20260101_000001');
        const pedir = async () => ({ status: 200, datos: null });

        await assert.rejects(() => reg.limpiar(pedir, { env: envBase() }), /GET \/api\/users respondió 200/);
    });
});
