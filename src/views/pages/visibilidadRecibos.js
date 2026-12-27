/**
 * Si un cargo se ve en Recibos y cuenta en el calendario (U-40, DC-99). Lo pagado se ve siempre, aunque el recibo
 * se haya desactivado después: es historia. Un inactivo pendiente o rechazado solo se ve si se piden los inactivos.
 */
export function cargoVisible({ activo, estado }, mostrarInactivos = false) {
    return mostrarInactivos || Boolean(activo) || estado === 'cargado';
}
