/**
 * Mapa spec → ficheros fuente de Timón.
 * ====================================
 *
 * Para el triage: si un spec falla, estos son los ficheros cuya versión explica las
 * aserciones (selectores, textos, rutas, respuestas). Se comparan con el último verde
 * (`ultimo-verde.mjs`) antes de tocar nada.
 *
 * Las rutas son relativas a la raíz del repositorio.
 */

/** @type {Record<string, string[]>} */
export const MAPA_FUENTES = {
    'tests/auth.spec.mjs': [
        'src/views/pages/auth/Login.vue',
        'src/composables/useAuth.js',
        'src/utils/apiError.js',
        'src/router/index.js',
        'src/layout/AppTopbar.vue',
        'src/layout/AppFooter.vue',
        'src/config/api.js',
        'backend/src/routes/auth.mjs',
        'backend/src/middleware/auth.mjs'
    ],
    'tests/loginLimite.spec.mjs': ['src/views/pages/auth/Login.vue', 'src/utils/apiError.js', 'backend/src/routes/auth.mjs', 'backend/src/middleware/limitadorIp.mjs'],
    'tests/categorias.spec.mjs': [
        'src/views/pages/Categories.vue',
        'src/service/CatsService.js',
        'src/utils/apiError.js',
        'src/router/index.js',
        'backend/src/routes/categorias.mjs',
        'backend/src/db/db_utilsCats.mjs',
        'backend/src/utils/errorDeNegocio.mjs',
        'backend/src/db/migrations/0001_baseline.sql'
    ],
    'tests/erroresConexion.spec.mjs': [
        'src/views/pages/ProfileSettings.vue',
        'src/service/DbConfigService.js',
        'src/utils/apiError.js',
        'src/router/index.js',
        'backend/src/routes/conexionDB.mjs',
        'backend/src/db/db_utilsConn.mjs',
        'backend/src/utils/catalogoErrores.mjs',
        'backend/src/utils/errorDeNegocio.mjs'
    ],
    'tests/cambioPasswordPropia.spec.mjs': [
        'src/views/pages/ProfileSettings.vue',
        'src/composables/useAuth.js',
        'src/service/UsersService.js',
        'src/router/index.js',
        'backend/src/routes/users.mjs',
        'backend/src/db/db_utilsUsers.mjs',
        'backend/src/middleware/auth.mjs',
        'backend/src/utils/sesion.mjs'
    ],
    'tests/usuarios.spec.mjs': [
        'src/views/pages/ProfileSettings.vue',
        'src/service/UsersService.js',
        'src/utils/apiError.js',
        'src/router/index.js',
        'backend/src/routes/users.mjs',
        'backend/src/db/db_utilsUsers.mjs',
        'backend/src/utils/catalogoErrores.mjs',
        'backend/src/utils/errorDeNegocio.mjs',
        'backend/src/db/migrations/0001_baseline.sql'
    ],
    'tests/usuariosValidacion.spec.mjs': [
        'src/views/pages/ProfileSettings.vue',
        'src/utils/validacionUsuarios.js',
        'src/service/UsersService.js',
        'backend/src/routes/users.mjs',
        'backend/src/utils/validacionUsuarios.mjs',
        'backend/src/db/db_utilsUsers.mjs'
    ],
    'tests/borradosEnUso.spec.mjs': [
        'src/views/pages/Categories.vue',
        'src/views/pages/Accounts.vue',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/service/CatsService.js',
        'src/service/AccService.js',
        'backend/src/routes/categorias.mjs',
        'backend/src/routes/cuentas.mjs',
        'backend/src/routes/ahorros.mjs',
        'backend/src/db/db_utilsCats.mjs',
        'backend/src/db/db_utilsAcc.mjs',
        'backend/src/db/db_utilsSav.mjs',
        'backend/src/utils/catalogoErrores.mjs'
    ],
    'tests/recibosBorrado.spec.mjs': [
        'src/views/pages/ListBills.vue',
        'src/views/pages/borradoRecibos.js',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/service/BillService.js',
        'src/router/index.js',
        'backend/src/routes/recibos.mjs',
        'backend/src/db/db_utils.mjs'
    ],
    'tests/recibosHistoricoPagado.spec.mjs': [
        'src/views/pages/ListBills.vue',
        'src/views/pages/Calendar.vue',
        'src/views/pages/visibilidadRecibos.js',
        'src/service/BillService.js',
        'src/router/index.js',
        'backend/src/routes/recibos.mjs',
        'backend/src/db/db_utils.mjs'
    ],
    'tests/anticiposBorradoMultiple.spec.mjs': [
        'src/views/pages/Advances.vue',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/service/AdvService.js',
        'src/utils/apiError.js',
        'src/router/index.js',
        'backend/src/routes/anticipos.mjs',
        'backend/src/db/db_utilsAdv.mjs',
        'backend/src/utils/validacionAnticipos.mjs'
    ],
    'tests/anticiposFechaPropuesta.spec.mjs': [
        'src/views/pages/Advances.vue',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/utils/fechasAnticipos.js',
        'src/service/AdvService.js',
        'backend/src/routes/anticipos.mjs',
        'backend/src/db/db_utilsAdv.mjs',
        'backend/src/utils/validacionAnticipos.mjs'
    ],
    'tests/anticiposConciliacion.spec.mjs': [
        'src/views/pages/Advances.vue',
        'src/views/pages/resumenPlanPago.js',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/service/AdvService.js',
        'backend/src/routes/anticipos.mjs',
        'backend/src/db/db_utilsAdv.mjs',
        'backend/src/utils/repartoAnticipos.mjs',
        'backend/src/utils/validacionAnticipos.mjs'
    ],
    'tests/recibosTrimestrales.spec.mjs': [
        'src/views/pages/ListBills.vue',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/service/BillService.js',
        'src/router/index.js',
        'backend/src/routes/recibos.mjs',
        'backend/src/db/db_utils.mjs'
    ],
    'tests/importesEntrada.spec.mjs': [
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/views/pages/Accounts.vue',
        'src/views/pages/Savings.vue',
        'src/views/pages/Advances.vue',
        'src/views/pages/ListBills.vue',
        'src/service/AccService.js',
        'src/service/SavService.js',
        'src/service/AdvService.js',
        'src/service/BillService.js',
        'backend/src/routes/cuentas.mjs',
        'backend/src/routes/recibos.mjs',
        'backend/src/utils/validacionCuentas.mjs',
        'backend/src/utils/validacionAhorros.mjs',
        'backend/src/utils/validacionFechaDecimal.mjs',
        'backend/src/utils/validacionAnticipos.mjs',
        'backend/src/utils/validacionRecibos.mjs'
    ],
    'tests/guardadoYNormalizacion.spec.mjs': [
        'src/views/pages/ListBills.vue',
        'src/views/pages/Savings.vue',
        'src/views/pages/Advances.vue',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/service/BillService.js',
        'src/service/SavService.js',
        'src/service/AdvService.js',
        'backend/src/routes/recibos.mjs',
        'backend/src/routes/ahorros.mjs',
        'backend/src/routes/anticipos.mjs',
        'backend/src/db/db_utils.mjs',
        'backend/src/db/db_utilsSav.mjs',
        'backend/src/db/db_utilsAdv.mjs',
        'backend/src/utils/validacionAhorros.mjs',
        'backend/src/utils/validacionAnticipos.mjs',
        'backend/src/utils/validacionFechaDecimal.mjs'
    ],
    'tests/formularios.spec.mjs': [
        'src/views/pages/Accounts.vue',
        'src/views/pages/Categories.vue',
        'src/views/pages/Savings.vue',
        'src/views/pages/Advances.vue',
        'src/views/pages/ListBills.vue',
        'src/views/pages/ProfileSettings.vue',
        'src/composables/useEnvioUnico.js',
        'src/utils/texto.js',
        'src/utils/csv.js'
    ],
    'tests/recibosCargaYCapitalizacion.spec.mjs': [
        'src/views/pages/ListBills.vue',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/service/BillService.js',
        'src/service/AccService.js',
        'src/utils/apiError.js',
        'src/router/index.js',
        'backend/src/routes/recibos.mjs',
        'backend/src/routes/cuentas.mjs',
        'backend/src/db/db_utils.mjs',
        'backend/src/db/db_utilsAcc.mjs'
    ],
    'tests/verificacionesPendientesO10.spec.mjs': [
        'src/views/pages/ListBills.vue',
        'src/views/pages/Savings.vue',
        'src/views/pages/Advances.vue',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/views/pages/ProfileSettings.vue',
        'src/service/BillService.js',
        'src/service/SavService.js',
        'src/service/AdvService.js',
        'src/service/AjustesService.js',
        'backend/src/routes/recibos.mjs',
        'backend/src/routes/ahorros.mjs',
        'backend/src/routes/anticipos.mjs',
        'backend/src/routes/ajustes.mjs',
        'backend/src/routes/conexionDB.mjs',
        'backend/src/db/db_utils.mjs',
        'backend/src/db/db_utilsSav.mjs',
        'backend/src/db/db_utilsAdv.mjs',
        'backend/src/db/db_utilsConn.mjs',
        'backend/src/utils/generacionAnual.mjs',
        'backend/src/utils/validacionAhorros.mjs',
        'backend/src/utils/validacionFechaDecimal.mjs',
        'backend/src/utils/validacionAnticipos.mjs'
    ],
    'tests/autorizacion.spec.mjs': [
        'src/views/pages/ListBills.vue',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/router/index.js',
        'backend/src/middleware/auth.mjs',
        'backend/src/utils/autorizacion.mjs',
        'backend/src/utils/propiedad.mjs',
        'backend/src/routes/recibos.mjs',
        'backend/src/routes/cuentas.mjs',
        'backend/src/routes/users.mjs'
    ],
    'tests/privacidad.spec.mjs': [
        'src/composables/usePrivacidad.js',
        'src/components/PrivacidadToggle.vue',
        'src/views/pages/ListBills.vue',
        'src/views/pages/Advances.vue',
        'src/views/pages/Savings.vue',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/composables/useAuth.js',
        'src/router/index.js',
        'backend/src/utils/autorizacion.mjs',
        'backend/src/utils/propiedad.mjs',
        'backend/src/utils/parametros.mjs',
        'backend/src/routes/recibos.mjs',
        'backend/src/routes/anticipos.mjs',
        'backend/src/routes/ahorros.mjs',
        'backend/src/db/db_utils.mjs',
        'backend/src/utils/validacionAhorros.mjs',
        'backend/src/utils/validacionFechaDecimal.mjs',
        'backend/src/utils/validacionAnticipos.mjs'
    ],
    'tests/autorizacionSubrecursos.spec.mjs': [
        'src/views/pages/ListBills.vue',
        'src/views/pages/Advances.vue',
        'src/views/pages/Savings.vue',
        'src/components/ImporteInput.vue',
        'src/utils/importeFormato.js',
        'src/router/index.js',
        'backend/src/middleware/auth.mjs',
        'backend/src/utils/autorizacion.mjs',
        'backend/src/utils/propiedad.mjs',
        'backend/src/routes/anticipos.mjs',
        'backend/src/routes/ahorros.mjs',
        'backend/src/utils/validacionAhorros.mjs',
        'backend/src/utils/validacionFechaDecimal.mjs',
        'backend/src/routes/cuentas.mjs',
        'backend/src/routes/categorias.mjs',
        'backend/src/routes/recibos.mjs',
        'backend/src/routes/users.mjs',
        'backend/src/db/db_utilsUsers.mjs',
        'backend/src/utils/validacionAnticipos.mjs'
    ],
    'tests/sesionCaducada.spec.mjs': [
        'src/service/MaintenanceDBService.js',
        'src/router/index.js',
        'src/config/api.js',
        'src/composables/useAuth.js',
        'src/layout/AppLayout.vue',
        'src/utils/sesion.js',
        'src/views/pages/auth/Login.vue',
        'backend/src/routes/auth.mjs',
        'backend/src/middleware/auth.mjs'
    ],
    'tests/documentacionVisor.spec.mjs': ['src/views/pages/Tech-documentation.vue', 'src/router/index.js', 'doc/db/schema/presupuestos.md'],
    'tests/configuracionBd.spec.mjs': [
        'src/views/pages/ProfileSettings.vue',
        'src/service/DbConfigService.js',
        'src/service/MaintenanceDBService.js',
        'src/utils/configuracionBd.js',
        'src/utils/apiError.js',
        'src/router/index.js',
        'backend/src/routes/conexionDB.mjs',
        'backend/src/routes/mantenimientoDB.mjs',
        'backend/src/db/db_utilsConn.mjs',
        'backend/src/db/db_connection.mjs',
        'backend/src/db/db_maintenance.mjs'
    ],
    'tests/smoke.spec.mjs': ['src/main.js', 'src/App.vue', 'src/router/index.js', 'vite.config.mjs']
};

/** Lista única y ordenada de ficheros mapeados por cualquier spec. */
export function ficherosMapeados() {
    return [...new Set(Object.values(MAPA_FUENTES).flat())].sort();
}

/** Ficheros que explican un spec concreto (o lista vacía si no está mapeado). */
export function fuentesDeSpec(spec) {
    const clave = Object.keys(MAPA_FUENTES).find((ruta) => ruta.endsWith(spec) || spec.endsWith(ruta));
    return clave ? MAPA_FUENTES[clave] : [];
}
