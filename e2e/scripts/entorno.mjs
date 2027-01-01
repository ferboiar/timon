/**
 * Entorno compartido de la suite E2E de Timón.
 * ============================================
 *
 * Responsabilidades:
 * - Derivar la raíz del repositorio desde la ubicación de `e2e/` (sin rutas
 *   absolutas), para que la suite funcione igual en el contenedor y en el portátil.
 * - Cargar `e2e/.env` con una ruta relativa a este fichero (no al cwd).
 * - Resolver el directorio de ejecución (`/tmp/timon-e2e` por defecto) y sus
 *   subcarpetas: artifacts, logs, estado, diagnostico, tmp y cache.
 *
 * Nota sobre dotenv: `dotenv.config()` NO sobrescribe variables ya definidas en el
 * entorno (dotenv 18), así que las variables exportadas en el portátil tienen
 * prioridad sobre el fichero. Es lo deseado para E2E_CDP_URL y E2E_BASE_URL.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';

/** Directorio `e2e/`. */
export const DIR_E2E = fileURLToPath(new URL('..', import.meta.url));

/** Raíz del repositorio de Timón (padre de `e2e/`). */
export const RAIZ_REPO = path.resolve(DIR_E2E, '..');

/** Ruta absoluta de `e2e/.env`. */
export const RUTA_ENV = path.join(DIR_E2E, '.env');

/** Carga `e2e/.env` sin sobrescribir el entorno y sin ruido en la salida. */
export function cargarEnv() {
    const resultado = dotenv.config({ path: RUTA_ENV, quiet: true });

    if (resultado.error) {
        const motivo = resultado.error.code === 'ENOENT' ? 'no existe' : resultado.error.message;
        throw new Error(`No se pudo cargar ${RUTA_ENV}: ${motivo}. Copia .env.example a .env y rellénalo.`);
    }
}

/** Directorio de ejecución (desechable). Configurable con E2E_RUNTIME_DIR. */
export function dirRuntime() {
    return process.env.E2E_RUNTIME_DIR || '/tmp/timon-e2e';
}

/** Subcarpetas del directorio de ejecución. */
export const SUBDIRECTORIOS = ['artifacts', 'logs', 'estado', 'diagnostico', 'tmp', 'cache'];

/** Ruta dentro del directorio de ejecución. */
export function rutaRuntime(...partes) {
    return path.join(dirRuntime(), ...partes);
}

/**
 * URL de la aplicación vista desde el navegador que conduce la suite.
 *
 * Es obligatoria: no hay valor por defecto para no dejar una dirección de red
 * concreta en el repositorio. Se define en `e2e/.env` o se exporta en el entorno.
 */
export function baseUrl() {
    const valor = process.env.E2E_BASE_URL;

    if (!valor) {
        throw new Error('Falta E2E_BASE_URL: define la URL de la aplicación (por ejemplo http://localhost:5173) ' + 'en e2e/.env o expórtala antes de ejecutar. Consulta e2e/.env.example.');
    }

    return valor;
}

/** URL absoluta de una ruta de la aplicación. */
export function urlDe(ruta) {
    const raiz = baseUrl();
    return new URL(ruta, raiz.endsWith('/') ? raiz : `${raiz}/`).toString();
}

/** URL de respaldo del front (O-33), opcional: solo se usa si `E2E_BASE_URL` no responde desde el navegador. */
export function baseUrlRespaldo() {
    return process.env.E2E_BASE_URL_BACKUP || null;
}

/**
 * Elige la URL del front que alcanza el navegador (O-33): la principal si responde; si no, la de
 * respaldo (si está definida, es distinta y responde). `sonda(url)` resuelve `true` si el navegador
 * llega a esa URL. Devuelve `{ url, conmutada }`; `url` es `null` si ninguna responde.
 */
export async function elegirBaseUrl(sonda, principal = baseUrl(), respaldo = baseUrlRespaldo()) {
    if (await sonda(principal)) return { url: principal, conmutada: false };
    if (respaldo && respaldo !== principal && (await sonda(respaldo))) return { url: respaldo, conmutada: true };

    return { url: null, conmutada: false };
}

/** Credenciales del usuario E2E (nunca se registran). */
export function credenciales() {
    const usuario = process.env.E2E_USER;
    const password = process.env.E2E_PASSWORD;

    if (!usuario) throw new Error('Falta E2E_USER en e2e/.env');
    if (!password) throw new Error('Falta E2E_PASSWORD en e2e/.env');

    return { usuario, password };
}

/** Réplica de pruebas y su fichero de conexión: los crea y los borra `replica.mjs`. */
export const BASE_REPLICA = 'conta_hogar_e2e_test';
export const CONEXION_REPLICA = '/tmp/timon-e2e-db-connection';

/**
 * Fija la réplica si el entorno no elige base (O-54, DC-59) y dice si lo ha hecho. Va antes de `cargarEnv()`: `e2e/.env` no la cambia.
 */
export function usarReplicaPorDefecto(env = process.env) {
    if (env.E2E_BASES_PERMITIDAS || env.DB_CONFIG_PATH) return false;

    env.E2E_BASES_PERMITIDAS = BASE_REPLICA;
    env.DB_CONFIG_PATH = CONEXION_REPLICA;
    env.E2E_DB_CONFIG ||= CONEXION_REPLICA;

    return true;
}

/** Bases de datos sobre las que se permite ejecutar la suite. */
export function basesPermitidas() {
    const lista = process.env.E2E_BASES_PERMITIDAS || BASE_REPLICA;
    return lista
        .split(',')
        .map((base) => base.trim())
        .filter(Boolean);
}

/** ¿Debe la suite arrancar front y back si no están vivos? */
export function debeArrancarServidores() {
    return (process.env.E2E_ARRANCAR_SERVIDORES ?? '1') !== '0';
}

/** ¿Debe maximizarse la ventana de Edge usada por la suite? */
export function debeMaximizarVentana() {
    return (process.env.E2E_MAXIMIZAR_VENTANA ?? '1') !== '0';
}

/**
 * ¿Debe borrarse un resto huérfano E2E de una ejecución anterior?
 *
 * Por defecto **sí** cuando la base termina en `_test` (guarda de base), afectando solo a los
 * prefijos de la lista cerrada de `tests/helpers/datos.mjs` (nunca a cuentas protegidas ni a
 * `e2e_` no listados). Con `E2E_LIMPIAR_HUERFANAS=0` solo se informa.
 */
export function debeLimpiarHuerfanas() {
    return (process.env.E2E_LIMPIAR_HUERFANAS ?? '1') !== '0';
}

/**
 * Los siete módulos con permiso, en el orden que usa `perms(...)`: cuentas, recibos,
 * presupuestos, ahorros, anticipos, transacciones y categorías.
 */
export const PERMISOS = ['perm_cuentas', 'perm_recibos', 'perm_presupuestos', 'perm_ahorros', 'perm_anticipos', 'perm_transacciones', 'perm_categorias'];

/** `E` = escritura, `L` = lectura, `N` = no. */
const VALOR_PERMISO = { E: 'escritura', L: 'lectura', N: 'no' };

/** Traduce las siete letras a `{ perm_* }` en el orden de `PERMISOS`. */
const perms = (...letras) => Object.fromEntries(PERMISOS.map((clave, i) => [clave, VALOR_PERMISO[letras[i]]]));

/**
 * Plantel fijo de la suite (F4, DC-80), con los permisos de la tabla de C.1: `E` solo donde un
 * spec escribe con ese perfil, y `N` solo en cuentas y categorías de `mixto` (U-18: los catálogos
 * son compartidos y el GET sigue dando 200 por DC-49). El sembrador los verifica contra la API.
 */
export const PLANTEL = [
    { clave: 'USER_A', usuario: 'e2e_user_a', rol: 'user', permisos: perms('E', 'E', 'L', 'E', 'E', 'L', 'L') },
    { clave: 'USER_B', usuario: 'e2e_user_b', rol: 'user', permisos: perms('L', 'L', 'L', 'L', 'L', 'L', 'L') },
    { clave: 'LIMITED', usuario: 'e2e_limited', rol: 'limited_user', permisos: perms('E', 'E', 'L', 'E', 'E', 'L', 'L') },
    { clave: 'MIXTO', usuario: 'e2e_mixto', rol: 'user', permisos: perms('N', 'E', 'L', 'L', 'L', 'L', 'N') },
    { clave: 'READER', usuario: 'e2e_reader', rol: 'reader', permisos: perms('L', 'L', 'L', 'L', 'L', 'L', 'L') },
    { clave: 'SESION', usuario: 'e2e_usuario_sesion', rol: 'user', permisos: perms('L', 'L', 'L', 'L', 'L', 'L', 'L') }
];

/** Credenciales de un perfil del plantel (`E2E_ROL_<clave>_USER`/`_PASSWORD`; nunca se registran). */
export function credencialesDeRol(clave) {
    const usuario = process.env[`E2E_ROL_${clave}_USER`];
    const password = process.env[`E2E_ROL_${clave}_PASSWORD`];

    if (!usuario) throw new Error(`Falta E2E_ROL_${clave}_USER en e2e/.env`);
    if (!password) throw new Error(`Falta E2E_ROL_${clave}_PASSWORD en e2e/.env`);

    return { usuario, password };
}
