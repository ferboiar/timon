/**
 * Si un cargo se ve en Recibos y cuenta en el calendario (U-40, DC-99). Lo pagado se ve siempre, aunque el recibo
 * se haya desactivado después: es historia. Un inactivo pendiente o rechazado solo se ve si se piden los inactivos.
 */
export function cargoVisible({ activo, estado }, mostrarInactivos = false) {
    return mostrarInactivos || Boolean(activo) || estado === 'cargado';
}

/**
 * El interruptor de activo del diálogo vive en el primer cargo: los que aún no están guardados toman su valor (U-37).
 * Los guardados conservan el suyo (U-44).
 */
export function conActivoDelInterruptor(cargos) {
    return cargos.map((c) => (c.id ? c : { ...c, activo: cargos[0].activo }));
}

/** Recibos distintos con algún cargo inactivo, aunque esté pagado o el recibo tenga otros activos (U-43). */
export function recibosConInactivos(cargos) {
    return new Set(cargos.filter((c) => !c.activo).map((c) => c.id)).size;
}

/** Si «Mostrar inactivos» enseñaría algo más (U-45). Un inactivo pagado ya se ve. */
export function hayOcultos(cargos) {
    return cargos.some((c) => !cargoVisible(c));
}
