/**
 * `globalTeardown` de Playwright: verificación de restos 0 y parada ordenada.
 * ============================================================================
 *
 * Comprueba que no quedan restos nuevos respecto a la línea base de `setup.mjs`
 * (`restos-base.json`) y para solo el grupo de servidores arrancado por esta ejecución.
 */
import fs from 'node:fs';

import { clienteAdmin, detectarRestos } from '../tests/helpers/datos.mjs';
import { rutaRuntime } from './entorno.mjs';
import { estadoServidores, pararServidores } from './servidores.mjs';

function leerRestosBase() {
    try {
        const datos = JSON.parse(fs.readFileSync(rutaRuntime('estado', 'restos-base.json'), 'utf8'));

        return new Set(datos.claves ?? []);
    } catch {
        return new Set();
    }
}

export default async function teardown() {
    let errorRestos = null;

    try {
        const estado = await estadoServidores();

        if (estado.backend) {
            const base = leerRestosBase();
            const actual = await detectarRestos(await clienteAdmin());
            const todos = [...actual.conocidos.map((c) => ({ ...c, clave: `${c.entidad}:${c.id}`, tipo: 'conocido' })), ...actual.desconocidos.map((d) => ({ ...d, clave: `${d.entidad}:${d.id}`, tipo: 'desconocido' }))];
            const previos = todos.filter((r) => base.has(r.clave));
            const nuevos = todos.filter((r) => !base.has(r.clave));

            if (previos.length > 0) {
                console.log(`[teardown] ${previos.length} resto(s) previos al inicio (informados): ${previos.map((r) => `${r.entidad}#${r.id}(${r.nombre})`).join(', ')}`);
            }

            if (nuevos.length > 0) {
                const detalle = nuevos.map((r) => `${r.entidad}#${r.id}(${r.nombre})[${r.tipo}]`).join(', ');
                errorRestos = new Error(`[teardown] Quedan ${nuevos.length} resto(s) E2E nuevos tras la suite: ${detalle}`);
            } else {
                console.log('[teardown] restos nuevos: 0');
            }
        }
    } finally {
        await pararServidores();
    }

    if (errorRestos) throw errorRestos;
}
